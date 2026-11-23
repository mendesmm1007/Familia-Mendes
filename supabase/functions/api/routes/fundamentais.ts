// Tabela de Analise, historico, comparador e DCF invertido das empresas do Radar.
// Os anos ficam gravados (fundamentais_anuais) para o historico crescer alem dos 4 anos do Yahoo;
// os ultimos 12 meses (fundamentais_ttm) refrescam-se quando tem mais de 6 dias.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterFechosMensais, obterPrecos } from '../../_shared/market_data.ts';
import { calcularNiveis, regrasDe, volatilidade } from '../../_shared/niveis.ts';
import { lerYahoo, calcular, type Ano, type Ttm } from '../../_shared/fundamentais.ts';
import { lerParametros } from '../../_shared/parametros.ts';
import { grupoDe } from '../../_shared/grupos_sector.ts';
import { ciclica, fcfPorInvestimento, categoriaPreco, medianasSector, peg, scoreQualidade, sinalJf, sinalMultiplos, type Multiplos } from '../../_shared/avaliacao.ts';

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

interface Empresa { ticker: string; yahoo?: string; moeda?: string; sector?: string }
const FINANCEIRA = /banc|bank|segur|insur|financial services/i;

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

  const P = await lerParametros();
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
    out[e.ticker] = { ...calcular(anos, d, precos[e.ticker]?.preco ?? null, taxa, retorno, P.dcf_g_terminal, FINANCEIRA.test(e.sector ?? '')), actualizado_em: t.actualizado_em, aviso: t.erro };
  }
  await avaliar(empresas, out as Record<string, Calculado>, precos, P);
  return json({ retorno_alvo: retorno, fonte: 'Yahoo Finance', empresas: out });
}

// ── Fase 2: score de qualidade, categoria de preco, PEG, consenso e registo de mudancas ──
type Calculado = ReturnType<typeof calcular> & { erro?: string; [k: string]: unknown };

// Valor justo com a regra do plano: JF (ou a ficha); se as fontes divergirem mais do limite e o Workolic for mais baixo, conta o Workolic.
async function valoresJustos(): Promise<(t: string) => number | null> {
  const [vi, pl] = await Promise.all([
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'valores_intrinsecos'`,
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`,
  ]);
  const fichas = new Map((await sql<{ ticker: string; ficha: { valor_justo?: number } }[]>`SELECT ticker, ficha FROM acoes_observacao`.catch(() => []))
    .map((r) => [r.ticker, r.ficha?.valor_justo ?? null]));
  // deno-lint-ignore no-explicit-any
  let f: any = {}, plano: any = {};
  try { f = JSON.parse(vi[0]?.payload_json ?? '{}'); } catch (_) { /* sem valores */ }
  try { plano = JSON.parse(pl[0]?.payload_json ?? '{}'); } catch (_) { /* sem plano */ }
  const limite = plano?.valor_intrinseco?.divergencia_prudente_pct ?? null;
  // deno-lint-ignore no-explicit-any
  const de = (fonte: string, t: string) => (f[fonte]?.empresas ?? []).find((x: any) => x.ticker === t && x.valor_intrinseco != null)?.valor_intrinseco ?? null;
  return (t: string) => {
    const jf = de('jf', t) ?? fichas.get(t) ?? null, wk = de('workolic', t);
    if (jf && wk && limite != null && (Math.max(jf, wk) / Math.min(jf, wk) - 1) * 100 >= limite && wk < jf) return wk;
    return jf ?? wk;
  };
}

async function avaliar(empresas: Empresa[], out: Record<string, Calculado>, precos: Record<string, { preco: number }>, P: Record<string, number>): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS pesquisa_historico (
    ticker text NOT NULL, data date NOT NULL, score integer, preco_valor double precision, categoria text,
    PRIMARY KEY (ticker, data))`;
  await sql`ALTER TABLE pesquisa_historico ENABLE ROW LEVEL SECURITY`;
  const vj = await valoresJustos();
  const [vols, ajustes] = await Promise.all([volatilidades(empresas), lerAjustes()]);
  const R = regrasDe(P);
  const analistas = new Map((await sql<{ ticker: string; dados: { calendario?: { analistas?: Record<string, number | string | null> } } }[]>`SELECT ticker, dados FROM resultados_estado`.catch(() => []))
    .map((r) => [r.ticker, r.dados?.calendario?.analistas ?? null]));
  const ok = empresas.filter((e) => out[e.ticker] && !out[e.ticker].erro);
  const mult = (c: Calculado): Multiplos => ({ pl: c.actual.pl, p_fcf: c.actual.p_fcf, ev_ebitda: c.actual.ev_ebitda });
  const porGrupo = new Map<string, { ticker: string; m: Multiplos }[]>();
  for (const e of ok) { const g = grupoDe(e.ticker); porGrupo.set(g, [...(porGrupo.get(g) ?? []), { ticker: e.ticker, m: mult(out[e.ticker]) }]); }
  const hoje = new Date().toISOString().slice(0, 10), semana = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10);
  const antes = new Map((await sql<{ ticker: string; data: Date; score: number | null; categoria: string | null }[]>`
    SELECT DISTINCT ON (ticker) ticker, data, score, categoria FROM pesquisa_historico WHERE data <= ${semana} ORDER BY ticker, data DESC`).map((r) => [r.ticker, r]));

  for (const e of ok) {
    const c = out[e.ticker], A = c.actual, grupo = grupoDe(e.ticker);
    const q = scoreQualidade(A, c.historico, { crescimento: P.score_peso_crescimento, rentabilidade: P.score_peso_rentabilidade, solidez: P.score_peso_solidez, accionista: P.score_peso_accionista });
    const valorJusto = vj(e.ticker), preco = precos[e.ticker]?.preco ?? A.preco;
    const desc = valorJusto && preco ? 1 - preco / valorJusto : null;
    const sector = medianasSector(e.ticker, porGrupo.get(grupo) ?? []);
    const cic = ciclica(e.sector ?? '', grupo, A.margem_op, c.historico);
    // Ciclica em pico: os multiplos de hoje parecem baratos porque a margem esta no maximo; normaliza pela margem media.
    const k = cic?.pico && cic.razao ? cic.razao : 1;
    const mNorm = (m: Multiplos): Multiplos => ({ pl: m.pl != null ? m.pl * k : null, p_fcf: m.p_fcf != null ? m.p_fcf * k : null, ev_ebitda: m.ev_ebitda != null ? m.ev_ebitda * k : null });
    const sp = sinalMultiplos(mNorm(mult(c)), c.medias), ss = sinalMultiplos(mNorm(mult(c)), sector);
    const sinais = { jf: sinalJf(desc), proprio: sp.sinal, sector: ss.sinal };
    const cat = categoriaPreco(sinais, { jf: P.preco_peso_jf, proprio: P.preco_peso_proprio, sector: P.preco_peso_sector });
    const an = analistas.get(e.ticker) ?? null;
    const pg = peg(A.pl_futuro, (an?.crescimento_eps_ano as number) ?? null, (an?.crescimento_eps_seguinte as number) ?? null);
    const ant = antes.get(e.ticker);
    c.avaliacao = {
      grupo, qualidade: q, valor_justo: valorJusto, desconto: desc,
      preco: { ...cat, sinais, razao_propria: sp.razao, razao_sector: ss.razao, sector, pesos: { jf: P.preco_peso_jf, proprio: P.preco_peso_proprio, sector: P.preco_peso_sector } },
      peg: pg.peg, crescimento_eps_esperado: pg.crescimento,
      risco: vols.get(e.ticker) ?? null,
      ciclica: cic ? { ...cic, pl_normalizado: A.pl != null && cic.razao ? A.pl * cic.razao : null } : null,
      fcf_investimento: fcfPorInvestimento(c.historico),
      niveis: calcularNiveis(q, vols.get(e.ticker)?.vol ?? null, valorJusto, preco, R, ajustes[e.ticker] ?? null),
      analistas: an ? { ...an, potencial: an.alvo_medio != null && preco ? (an.alvo_medio as number) / preco - 1 : null } : null,
      mudanca: ant && (ant.categoria !== cat.categoria || (ant.score != null && q.score != null && ant.score !== q.score))
        ? { desde: new Date(ant.data).toISOString().slice(0, 10), categoria_antes: ant.categoria, score_antes: ant.score } : null,
    };
    await sql`INSERT INTO pesquisa_historico (ticker, data, score, preco_valor, categoria) VALUES (${e.ticker}, ${hoje}, ${q.score}, ${cat.valor}, ${cat.categoria})
      ON CONFLICT (ticker, data) DO UPDATE SET score = EXCLUDED.score, preco_valor = EXCLUDED.preco_valor, categoria = EXCLUDED.categoria`;
  }

}

// Volatilidade a 36 meses e maior queda a 5 anos, guardadas uma semana (tabela volatilidade_activos).
async function volatilidades(empresas: Empresa[]): Promise<Map<string, { vol: number | null; queda_max: number | null; meses: number }>> {
  await sql`CREATE TABLE IF NOT EXISTS volatilidade_activos (
    ticker text PRIMARY KEY, vol double precision, queda_max double precision, meses integer, actualizado_em timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE volatilidade_activos ENABLE ROW LEVEL SECURITY`;
  const guardadas = new Map((await sql<{ ticker: string; vol: number | null; queda_max: number | null; meses: number; actualizado_em: Date }[]>`
    SELECT ticker, vol, queda_max, meses, actualizado_em FROM volatilidade_activos`).map((r) => [r.ticker, r]));
  const velhas = empresas.filter((e) => { const g = guardadas.get(e.ticker); return !g || Date.now() - new Date(g.actualizado_em).getTime() > 7 * 86400e3; });
  await emLotes(velhas, EM_PARALELO, async (e) => {
    try {
      const v = volatilidade(await obterFechosMensais(e.yahoo ?? e.ticker, '5y'));
      await sql`INSERT INTO volatilidade_activos (ticker, vol, queda_max, meses) VALUES (${e.ticker}, ${v.vol}, ${v.queda_max}, ${v.meses})
        ON CONFLICT (ticker) DO UPDATE SET vol = EXCLUDED.vol, queda_max = EXCLUDED.queda_max, meses = EXCLUDED.meses, actualizado_em = now()`;
      guardadas.set(e.ticker, { ticker: e.ticker, ...v, actualizado_em: new Date() });
    } catch (err) { console.error('volatilidade', e.ticker, err); }
  });
  return new Map([...guardadas].map(([t, g]) => [t, { vol: g.vol, queda_max: g.queda_max, meses: g.meses }]));
}

type Ajuste = { descontos: number[]; pesos?: number[]; razao: string; em: string };
async function lerAjustes(): Promise<Record<string, Ajuste>> {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'niveis_ajustes'`;
  try { return JSON.parse(r?.payload_json ?? '{}') ?? {}; } catch (_) { return {}; }
}

// Ajuste manual dos niveis de uma ficha (descontos em fraccao; nunca acima do minimo do plano). Sem descontos, repoe a regra.
export async function gravarAjusteNiveis(ticker: string, b: Record<string, unknown>): Promise<Response> {
  const a = await lerAjustes();
  const descontos = Array.isArray(b.descontos) ? (b.descontos as unknown[]).map(Number).filter((x) => Number.isFinite(x) && x > 0 && x < 1) : [];
  if (!descontos.length) delete a[ticker];
  else {
    const razao = String(b.razao ?? '').trim();
    if (!razao) return json({ erro: 'Indica a razão do ajuste' }, 400);
    const P = await lerParametros();
    if (Math.min(...descontos) < P.niveis_minimo_plano - 1e-9) return json({ erro: `O primeiro nível não pode ficar acima de ${Math.round(P.niveis_minimo_plano * 100)}% abaixo do valor justo (regra do plano)` }, 400);
    a[ticker] = { descontos: descontos.sort((x, y) => x - y), razao, em: new Date().toISOString().slice(0, 10) };
  }
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES ('niveis_ajustes', ${JSON.stringify(a)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
  return json({ ok: true, ajuste: a[ticker] ?? null });
}
