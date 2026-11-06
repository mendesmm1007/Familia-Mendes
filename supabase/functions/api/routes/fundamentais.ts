// Tabela de Analise, historico, comparador e DCF invertido das empresas do Radar.
// Os anos ficam gravados (fundamentais_anuais) para o historico crescer alem dos 4 anos do Yahoo;
// os ultimos 12 meses (fundamentais_ttm) refrescam-se quando tem mais de 6 dias.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterPrecos } from '../../_shared/market_data.ts';
import { lerYahoo, calcular, type Ano, type Ttm } from '../../_shared/fundamentais.ts';

const VALIDADE_MS = 6 * 86400e3;
const EM_PARALELO = 6;

let _pronta: Promise<void> | null = null;
function garantirTabelas(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS fundamentais_anuais (
      ticker text NOT NULL, fim date NOT NULL, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (ticker, fim))`;
    await sql`CREATE TABLE IF NOT EXISTS fundamentais_ttm (
      ticker text PRIMARY KEY, dados jsonb NOT NULL, erro text, actualizado_em timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE fundamentais_anuais ENABLE ROW LEVEL SECURITY`;
    await sql`ALTER TABLE fundamentais_ttm ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

interface Empresa { ticker: string; yahoo?: string; moeda?: string }

async function refrescar(e: Empresa): Promise<void> {
  try {
    const l = await lerYahoo(e.yahoo ?? e.ticker);
    for (const a of l.anos) {
      await sql`INSERT INTO fundamentais_anuais (ticker, fim, dados) VALUES (${e.ticker}, ${a.fim}, ${JSON.stringify(a)}::text::jsonb)
        ON CONFLICT (ticker, fim) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
    }
    await sql`INSERT INTO fundamentais_ttm (ticker, dados, erro) VALUES (${e.ticker}, ${JSON.stringify(l.ttm)}::text::jsonb, null)
      ON CONFLICT (ticker) DO UPDATE SET dados = EXCLUDED.dados, erro = null, actualizado_em = now()`;
  } catch (err) {
    console.error('fundamentais', e.ticker, err);
    await sql`INSERT INTO fundamentais_ttm (ticker, dados, erro) VALUES (${e.ticker}, '{}'::jsonb, ${String(err).slice(0, 300)})
      ON CONFLICT (ticker) DO UPDATE SET erro = EXCLUDED.erro, actualizado_em = now()`;
  }
}

async function emLotes<T>(itens: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => { while (i < itens.length) await f(itens[i++]); }));
}

export async function retornoAlvo(): Promise<number> {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`;
  try { return Number(JSON.parse(r?.payload_json ?? '{}')?.objectivo?.retorno_alvo) || 0.14; } catch (_) { return 0.14; }
}

export async function fundamentais(url: URL): Promise<Response> {
  await garantirTabelas();
  const forcar = url.searchParams.get('forcar') === '1';
  const empresas = (await sql<{ ficha: Empresa }[]>`SELECT ficha FROM radar_empresas`).map((r) => r.ficha);
  const estado = new Map((await sql<{ ticker: string; actualizado_em: Date }[]>`SELECT ticker, actualizado_em FROM fundamentais_ttm`)
    .map((r) => [r.ticker, new Date(r.actualizado_em).getTime()]));
  const velhas = empresas.filter((e) => forcar || !estado.has(e.ticker) || Date.now() - estado.get(e.ticker)! > VALIDADE_MS);
  await emLotes(velhas, EM_PARALELO, refrescar);

  const [anosR, ttmR, precos, retorno] = await Promise.all([
    sql<{ ticker: string; dados: Ano }[]>`SELECT ticker, dados FROM fundamentais_anuais ORDER BY ticker, fim`,
    sql<{ ticker: string; dados: Ttm; erro: string | null; actualizado_em: Date }[]>`SELECT ticker, dados, erro, actualizado_em FROM fundamentais_ttm`,
    obterPrecos(empresas.map((e) => ({ ticker: e.ticker, yahoo_ticker: e.yahoo ?? e.ticker }))).catch(() => ({} as Record<string, { preco: number }>)),
    retornoAlvo(),
  ]);
  const anosPor = new Map<string, Ano[]>();
  for (const r of anosR) anosPor.set(r.ticker, [...(anosPor.get(r.ticker) ?? []), r.dados]);
  const ttmPor = new Map(ttmR.map((r) => [r.ticker, r]));

  // Cambio actual moeda das contas -> moeda da cotacao (so quando diferem).
  const pares = [...new Set(ttmR.filter((r) => r.dados.moeda && r.dados.moeda_preco && r.dados.moeda !== r.dados.moeda_preco)
    .map((r) => `${r.dados.moeda}${r.dados.moeda_preco}=X`))];
  const fx = await obterPrecos(pares.map((p) => ({ ticker: p, yahoo_ticker: p }))).catch(() => ({} as Record<string, { preco: number }>));

  const out: Record<string, unknown> = {};
  for (const e of empresas) {
    const t = ttmPor.get(e.ticker), anos = anosPor.get(e.ticker) ?? [];
    if (!t || (!anos.length && !t.dados.receita)) { out[e.ticker] = { erro: t?.erro ?? 'sem dados' }; continue; }
    const d = t.dados, par = `${d.moeda}${d.moeda_preco}=X`;
    const taxa = d.moeda === d.moeda_preco ? 1 : fx[par]?.preco ?? null;
    if (taxa == null) { out[e.ticker] = { erro: 'sem câmbio ' + par }; continue; }
    out[e.ticker] = { ...calcular(anos, d, precos[e.ticker]?.preco ?? null, taxa, retorno), actualizado_em: t.actualizado_em, aviso: t.erro };
  }
  return json({ retorno_alvo: retorno, fonte: 'Yahoo Finance', empresas: out });
}
