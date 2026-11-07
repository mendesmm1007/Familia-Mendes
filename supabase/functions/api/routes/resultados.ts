// Resultados trimestrais e calendario das empresas do Radar.
// Trimestres acumulados em fundamentais_trimestrais (o Yahoo so da 5); a estimativa de cada trimestre fica em
// resultados_estimativas antes da divulgacao (depois o Yahoo apaga-a). O texto (guidance, segmentos, SWOT)
// vem da rotina semanal (contexto_dados.resultados).
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterFechosDiarios, yahooSymbol } from '../../_shared/market_data.ts';
import { calcular, crescimentoImplicito, type Ano, type Ttm } from '../../_shared/fundamentais.ts';
import { lerCalendario, lerTrimestres, resumoTrimestre, soma4t, type Calendario, type Trimestre } from '../../_shared/resultados.ts';
import { grupoDe, GRUPOS_SECTOR } from '../../_shared/grupos_sector.ts';
import { retornoAlvo } from './fundamentais.ts';

const VALIDADE_MS = 6 * 86400e3;
const EM_PARALELO = 5;
const hoje = () => new Date().toISOString().slice(0, 10);
const somaDias = (d: string, n: number) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);

let _pronta: Promise<void> | null = null;
function garantirTabelas(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS fundamentais_trimestrais (
      ticker text NOT NULL, fim date NOT NULL, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (ticker, fim))`;
    await sql`CREATE TABLE IF NOT EXISTS resultados_estimativas (
      ticker text NOT NULL, fim date NOT NULL, eps_est double precision, receita_est double precision,
      gravado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (ticker, fim))`;
    await sql`CREATE TABLE IF NOT EXISTS resultados_estado (
      ticker text PRIMARY KEY, dados jsonb NOT NULL, erro text, actualizado_em timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE fundamentais_trimestrais ENABLE ROW LEVEL SECURITY`;
    await sql`ALTER TABLE resultados_estimativas ENABLE ROW LEVEL SECURITY`;
    await sql`ALTER TABLE resultados_estado ENABLE ROW LEVEL SECURITY`;
    await sql`CREATE TABLE IF NOT EXISTS resultados_eps (
      ticker text NOT NULL, fim date NOT NULL, eps_real double precision, eps_est double precision, PRIMARY KEY (ticker, fim))`;
    await sql`ALTER TABLE resultados_eps ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

interface Empresa { ticker: string; nome: string; yahoo?: string; moeda?: string }
interface Estado { calendario: Calendario | null; valuation: Record<string, unknown> | null }

// Fecho do primeiro dia de negociacao a partir de data (a divulgacao e muitas vezes depois do fecho).
function fechoDesde(f: { d: string; c: number }[], data: string): { d: string; c: number } | null {
  return f.find((x) => x.d > data) ?? f.find((x) => x.d >= data) ?? null;
}

// O Yahoo publica o lucro do trimestre antes do EPS e das accoes: completa com as accoes do trimestre anterior.
export function completar(trims: Trimestre[]): Trimestre[] {
  let acoes: number | undefined;
  return trims.map((t) => {
    const a = t.acoes ?? acoes;
    acoes = a;
    return { ...t, acoes: a, eps: t.eps ?? (t.res_liquido != null && a ? t.res_liquido / a : undefined) };
  });
}

async function valuationNaData(e: Empresa, brutos: Trimestre[], data: string, retorno: number): Promise<Record<string, unknown> | null> {
  const trims = completar(brutos), ult = trims[trims.length - 1];
  const [ttm] = await sql<{ dados: Ttm }[]>`SELECT dados FROM fundamentais_ttm WHERE ticker = ${e.ticker}`;
  const precos = await obterFechosDiarios(yahooSymbol(e.ticker, e.yahoo ?? e.ticker), '2y');
  const p = fechoDesde(precos, data);
  if (!p) return null;
  const moedaPx = ttm?.dados?.moeda_preco ?? ult.moeda;
  let fx = 1;
  if (ult.moeda !== moedaPx) {
    const c = fechoDesde(await obterFechosDiarios(`${ult.moeda}${moedaPx}=X`, '2y'), data);
    if (!c) return null;
    fx = c.c;
  }
  const fcf4 = soma4t(trims, ult.fim, 'fcf'), ni4 = soma4t(trims, ult.fim, 'res_liquido');
  const acoes = ult.acoes ?? null, mcap = acoes ? p.c * acoes : null;
  const eps4 = soma4t(trims, ult.fim, 'eps') ?? (ni4 != null && acoes ? ni4 / acoes : null);
  const liq = ttm?.dados ? ((ttm.dados.divida ?? 0) - (ttm.dados.caixa ?? 0)) * fx : 0;
  const pl = eps4 != null && eps4 > 0 ? p.c / (eps4 * fx) : null;
  const pfcf = mcap != null && fcf4 != null && fcf4 > 0 ? mcap / (fcf4 * fx) : null;
  const imp = mcap != null && fcf4 != null ? crescimentoImplicito(fcf4 * fx, mcap + liq, retorno) : { g: null };
  return { data: p.d, preco: p.c, moeda_preco: moedaPx, pl, p_fcf: pfcf, g_exigido: imp.g, limite: (imp as { limite?: string }).limite ?? null };
}

async function refrescar(e: Empresa, retorno: number): Promise<void> {
  const sym = e.yahoo ?? e.ticker;
  const erros: string[] = [];
  let trims: Trimestre[] = [];
  try {
    trims = await lerTrimestres(sym);
    for (const t of trims) {
      await sql`INSERT INTO fundamentais_trimestrais (ticker, fim, dados) VALUES (${e.ticker}, ${t.fim}, ${JSON.stringify(t)}::text::jsonb)
        ON CONFLICT (ticker, fim) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
    }
  } catch (err) { erros.push(String(err)); }
  const [antes] = await sql<{ dados: Estado }[]>`SELECT dados FROM resultados_estado WHERE ticker = ${e.ticker}`;
  let cal: Calendario | null = antes?.dados?.calendario ?? null;
  try {
    cal = await lerCalendario(sym);
    // Historico de EPS real face ao estimado: o Yahoo so guarda 4 trimestres; aqui acumula.
    for (const h of cal.historico_eps) {
      if (h.eps_real == null || h.eps_est == null) continue;
      await sql`INSERT INTO resultados_eps (ticker, fim, eps_real, eps_est) VALUES (${e.ticker}, ${h.fim}, ${h.eps_real}, ${h.eps_est})
        ON CONFLICT (ticker, fim) DO UPDATE SET eps_real = EXCLUDED.eps_real, eps_est = EXCLUDED.eps_est`;
    }
    const est = cal.estimativa_trimestre, ultFim = trims.length ? trims[trims.length - 1].fim : '';
    // So se grava a estimativa de um trimestre ainda por divulgar: e a que fica para comparar depois.
    if (est && est.fim > ultFim) {
      await sql`INSERT INTO resultados_estimativas (ticker, fim, eps_est, receita_est) VALUES (${e.ticker}, ${est.fim}, ${est.eps_est}, ${est.receita_est})
        ON CONFLICT (ticker, fim) DO UPDATE SET eps_est = EXCLUDED.eps_est, receita_est = EXCLUDED.receita_est, gravado_em = now()`;
    }
  } catch (err) { erros.push(String(err)); }
  let valuation = antes?.dados?.valuation ?? null;
  const todos = (await sql<{ dados: Trimestre }[]>`SELECT dados FROM fundamentais_trimestrais WHERE ticker = ${e.ticker} ORDER BY fim`).map((r) => r.dados);
  const ult = todos[todos.length - 1], data = cal?.ultima_divulgacao;
  if (ult && data && data >= ult.fim && !emAtraso(ult.fim, cal)) {
    try { const v = await valuationNaData(e, todos, data, retorno); if (v) valuation = { ...v, fim: ult.fim }; } catch (err) { erros.push(String(err)); }
  }
  const estado: Estado = { calendario: cal, valuation };
  await sql`INSERT INTO resultados_estado (ticker, dados, erro) VALUES (${e.ticker}, ${JSON.stringify(estado)}::text::jsonb, ${erros.join(' | ').slice(0, 400) || null})
    ON CONFLICT (ticker) DO UPDATE SET dados = EXCLUDED.dados, erro = EXCLUDED.erro, actualizado_em = now()`;
}

// O Yahoo ja tem o EPS de um trimestre mais recente do que as series trimestrais (acontece no 4.o trimestre fiscal).
function emAtraso(fim: string, cal: Calendario | null): string | null {
  const h = (cal?.historico_eps ?? []).filter((x) => x.eps_real != null).map((x) => x.fim).sort().pop();
  return h && Date.parse(h) - Date.parse(fim) > 20 * 86400e3 ? h : null;
}

async function emLotes<T>(itens: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => { while (i < itens.length) await f(itens[i++]); }));
}

function precisa(estado: { dados: Estado; actualizado_em: Date } | undefined): boolean {
  if (!estado) return true;
  const at = new Date(estado.actualizado_em).getTime();
  if (Date.now() - at > VALIDADE_MS) return true;
  const prox = estado.dados?.calendario?.proxima?.data;
  // Passou uma data de resultados desde a ultima leitura: ler no dia seguinte.
  return !!prox && prox < hoje() && at < Date.parse(somaDias(prox, 1));
}

// deno-lint-ignore no-explicit-any
type Texto = Record<string, any>;

export async function resultados(url: URL): Promise<Response> {
  await garantirTabelas();
  const forcar = url.searchParams.get('forcar') === '1';
  const retorno = await retornoAlvo();
  const empresas = (await sql<{ ficha: Empresa }[]>`SELECT ficha FROM radar_empresas`).map((r) => r.ficha);
  const estados = new Map((await sql<{ ticker: string; dados: Estado; actualizado_em: Date }[]>`SELECT ticker, dados, actualizado_em FROM resultados_estado`)
    .map((r) => [r.ticker, r]));
  await emLotes(empresas.filter((e) => forcar || precisa(estados.get(e.ticker))), EM_PARALELO, (e) => refrescar(e, retorno));

  const epsR = await sql<{ ticker: string; fim: Date; eps_real: number; eps_est: number }[]>`SELECT ticker, fim, eps_real, eps_est FROM resultados_eps ORDER BY ticker, fim`;
  const [trR, estR, stR, anR, ttR, ctx] = await Promise.all([
    sql<{ ticker: string; dados: Trimestre }[]>`SELECT ticker, dados FROM fundamentais_trimestrais ORDER BY ticker, fim`,
    sql<{ ticker: string; fim: Date; eps_est: number | null; receita_est: number | null }[]>`SELECT ticker, fim, eps_est, receita_est FROM resultados_estimativas`,
    sql<{ ticker: string; dados: Estado; erro: string | null; actualizado_em: Date }[]>`SELECT ticker, dados, erro, actualizado_em FROM resultados_estado`,
    sql<{ ticker: string; dados: Ano }[]>`SELECT ticker, dados FROM fundamentais_anuais ORDER BY ticker, fim`.catch(() => []),
    sql<{ ticker: string; dados: Ttm }[]>`SELECT ticker, dados FROM fundamentais_ttm`.catch(() => []),
    sql<{ chave: string; dados: Texto }[]>`SELECT chave, dados FROM contexto_dados WHERE chave IN ('resultados', 'empresas')`.catch(() => []),
  ]);
  const agrupa = <T extends { ticker: string }>(rows: T[]) => { const m = new Map<string, T[]>(); rows.forEach((r) => m.set(r.ticker, [...(m.get(r.ticker) ?? []), r])); return m; };
  const trPor = agrupa(trR), estPor = agrupa(estR), anPor = agrupa(anR), ttPor = new Map(ttR.map((r) => [r.ticker, r.dados]));
  const stPor = new Map(stR.map((r) => [r.ticker, r]));
  const textos: Texto = ctx.find((r) => r.chave === 'resultados')?.dados?.empresas ?? {};
  const ctxEmp: Texto = ctx.find((r) => r.chave === 'empresas')?.dados?.empresas ?? {};
  const iso = (d: Date | string) => typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const perto = (a: string, b: string, n: number) => Math.abs(Date.parse(a) - Date.parse(b)) <= n * 86400e3;

  const out: Record<string, unknown> = {};
  const calendario: Record<string, unknown>[] = [];
  const limite = somaDias(hoje(), 28);
  for (const e of empresas) {
    const trims = (trPor.get(e.ticker) ?? []).map((r) => r.dados), st = stPor.get(e.ticker), cal = st?.dados?.calendario ?? null;
    // Data confirmada pela empresa (rotina) prevalece sobre a estimada do Yahoo.
    const conf = ((ctxEmp[e.ticker]?.eventos ?? []) as Texto[]).filter((v) => v.tipo === 'resultados' && !v.estimada && v.data >= hoje()).sort((a, b) => a.data < b.data ? -1 : 1)[0];
    let proxima = cal?.proxima ? { ...cal.proxima, fonte: 'Yahoo' } : null;
    if (conf && (!proxima || proxima.estimada || !perto(conf.data, proxima.data, 20))) proxima = { data: conf.data, estimada: false, eps_est: proxima?.eps_est ?? null, receita_est: proxima?.receita_est ?? null, fonte: conf.fonte || 'empresa' };
    else if (!proxima) {
      const est = ((ctxEmp[e.ticker]?.eventos ?? []) as Texto[]).filter((v) => v.tipo === 'resultados' && v.data >= hoje()).sort((a, b) => a.data < b.data ? -1 : 1)[0];
      if (est) proxima = { data: est.data, estimada: true, eps_est: null, receita_est: null, fonte: est.fonte || 'rotina' };
    }
    if (!proxima && cal?.ultima_divulgacao) {
      let d = somaDias(cal.ultima_divulgacao, 91);
      while (d < hoje()) d = somaDias(d, 91);
      proxima = { data: d, estimada: true, eps_est: null, receita_est: null, fonte: 'estimativa: última divulgação + 3 meses' };
    }
    if (proxima && proxima.data <= limite) calendario.push({ ticker: e.ticker, nome: e.nome, grupo: grupoDe(e.ticker), ...proxima });

    const ult = trims[trims.length - 1];
    let ultimo = null;
    if (ult) {
      const h = (cal?.historico_eps ?? []).find((x) => perto(x.fim, ult.fim, 10));
      const es = (estPor.get(e.ticker) ?? []).find((x) => perto(iso(x.fim), ult.fim, 10));
      ultimo = resumoTrimestre(trims, ult.fim, h ? { real: h.eps_real, est: h.eps_est } : null, es?.receita_est ?? null);
    }
    const anos = (anPor.get(e.ticker) ?? []).map((r) => r.dados), tt = ttPor.get(e.ticker);
    const medias = anos.length && tt ? calcular(anos, tt, null, 1, retorno).medias : null;
    const lista = (textos[e.ticker] ?? []) as Texto[];
    const texto = ult ? lista.find((x) => x.trimestre_fim && perto(x.trimestre_fim, ult.fim, 15)) ?? null : null;
    const val = st?.dados?.valuation as { fim?: string } | null;
    out[e.ticker] = {
      grupo: grupoDe(e.ticker), moeda: ult?.moeda ?? null, trimestres: trims.slice(-8), ultimo,
      atraso: ult ? (() => { const f = emAtraso(ult.fim, cal); const h = f ? cal!.historico_eps.find((x) => x.fim === f) : null; return h ? { fim: f, eps_real: h.eps_real, eps_est: h.eps_est } : null; })() : null,
      sem_trimestres: !trims.length,
      divulgado_em: cal?.ultima_divulgacao ?? null, proxima,
      historico_eps: (cal?.historico_eps ?? []).slice(-8),
      valuation: val && ult && val.fim === ult.fim ? { ...val, mediana_pl: medias?.pl ?? null, mediana_p_fcf: medias?.p_fcf ?? null } : null,
      texto, actualizado_em: st?.actualizado_em ?? null, aviso: st?.erro ?? null,
      promessa: promessa(epsR.filter((r) => r.ticker === e.ticker), lista),
    };
  }
  calendario.sort((a, b) => (a.data as string) < (b.data as string) ? -1 : 1);
  return json({ retorno_alvo: retorno, grupos: GRUPOS_SECTOR, calendario, empresas: out });
}

// Promessa vs entrega: quantas vezes o EPS bateu a estimativa e como evoluiu o guidance (texto da rotina).
export function promessa(eps: { fim: Date | string; eps_real: number; eps_est: number }[], textos: Texto[]) {
  const iso = (d: Date | string) => typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const L = eps.map((r) => ({ fim: iso(r.fim), bateu: r.eps_real >= r.eps_est, surpresa: r.eps_est ? (r.eps_real - r.eps_est) / Math.abs(r.eps_est) : null }));
  const guidance = textos.filter((t) => t.guidance?.estado).map((t) => ({ trimestre_fim: t.trimestre_fim, estado: t.guidance.estado })).sort((a, b) => a.trimestre_fim < b.trimestre_fim ? -1 : 1);
  return { n: L.length, batidas: L.filter((x) => x.bateu).length, trimestres: L, guidance };
}

// Empresas que divulgaram nos ultimos 7 dias (para a rotina escrever o texto).
export async function pendentesRotina(): Promise<{ ticker: string; trimestre_fim: string | null; divulgado_em: string }[]> {
  await garantirTabelas();
  const desde = somaDias(hoje(), -7);
  const rows = await sql<{ ticker: string; dados: Estado }[]>`SELECT ticker, dados FROM resultados_estado`;
  const out: { ticker: string; trimestre_fim: string | null; divulgado_em: string }[] = [];
  for (const r of rows) {
    const d = r.dados?.calendario?.ultima_divulgacao;
    if (!d || d < desde) continue;
    const [t] = await sql<{ fim: Date }[]>`SELECT fim FROM fundamentais_trimestrais WHERE ticker = ${r.ticker} ORDER BY fim DESC LIMIT 1`;
    out.push({ ticker: r.ticker, trimestre_fim: t ? new Date(t.fim).toISOString().slice(0, 10) : null, divulgado_em: d });
  }
  return out;
}
