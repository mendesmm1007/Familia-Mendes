// Resultados trimestrais: series trimestrais (fundamentals-timeseries) e datas/estimativas
// (quoteSummary, que exige cookie + crumb). Nada vem da SEC.
import { serie, type Ponto } from './fundamentais.ts';

export interface Trimestre {
  fim: string; moeda: string;
  receita?: number; lucro_bruto?: number; res_operacional?: number; res_liquido?: number; eps?: number; fcf?: number; acoes?: number;
}

const CAMPOS: [keyof Trimestre & string, string][] = [
  ['receita', 'TotalRevenue'], ['lucro_bruto', 'GrossProfit'], ['res_operacional', 'OperatingIncome'], ['res_liquido', 'NetIncome'],
  ['eps', 'DilutedEPS'], ['fcf', 'FreeCashFlow'], ['acoes', 'DilutedAverageShares'],
];

export async function lerTrimestres(symbol: string): Promise<Trimestre[]> {
  const s = await serie(symbol, CAMPOS.map(([, y]) => 'quarterly' + y));
  const moeda = s.quarterlyTotalRevenue?.[0]?.currencyCode ?? 'USD';
  const por = new Map<string, Trimestre>();
  for (const [k, y] of CAMPOS) {
    for (const p of (s['quarterly' + y] ?? []) as Ponto[]) {
      const t = por.get(p.asOfDate) ?? { fim: p.asOfDate, moeda };
      (t as unknown as Record<string, number>)[k] = p.reportedValue.raw;
      por.set(p.asOfDate, t);
    }
  }
  return [...por.values()].filter((t) => t.receita != null).sort((a, b) => a.fim < b.fim ? -1 : 1);
}

// ── quoteSummary (cookie + crumb, guardados no isolate) ──
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
let sessao: { cookie: string; crumb: string; at: number } | null = null;

async function abrirSessao(): Promise<{ cookie: string; crumb: string }> {
  if (sessao && Date.now() - sessao.at < 6 * 3600e3) return sessao;
  const r1 = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
  const cookie = (r1.headers.get('set-cookie') ?? '').split(';')[0];
  await r1.body?.cancel();
  const r2 = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, cookie } });
  const crumb = (await r2.text()).trim();
  if (!cookie || !r2.ok || !crumb || crumb.includes('<')) throw new Error('Yahoo: sem crumb');
  sessao = { cookie, crumb, at: Date.now() };
  return sessao;
}

export interface Calendario {
  proxima: { data: string; estimada: boolean; eps_est: number | null; receita_est: number | null } | null;
  ultima_divulgacao: string | null;
  historico_eps: { fim: string; eps_real: number | null; eps_est: number | null }[];
  estimativa_trimestre: { fim: string; eps_est: number | null; receita_est: number | null } | null;
  analistas?: {
    alvo_medio: number | null; alvo_alto: number | null; alvo_baixo: number | null; n: number | null; recomendacao: string | null;
    compra_forte: number; compra: number; manter: number; vender: number; vender_forte: number;
    crescimento_eps_ano: number | null; crescimento_eps_seguinte: number | null;
  } | null;
}

const dia = (unix?: number) => unix ? new Date(unix * 1000).toISOString().slice(0, 10) : null;

// deno-lint-ignore no-explicit-any
export async function quoteSummary(symbol: string, modulos: string[]): Promise<any> {
  const pedir = async () => {
    const s = await abrirSessao();
    return fetch(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}` +
      `?modules=${modulos.join(',')}&crumb=${encodeURIComponent(s.crumb)}`, { headers: { 'User-Agent': UA, cookie: s.cookie } });
  };
  let r = await pedir();
  if (r.status === 401 || r.status === 403) { await r.body?.cancel(); sessao = null; r = await pedir(); }
  if (!r.ok) throw new Error(`Yahoo quoteSummary ${symbol}: HTTP ${r.status}`);
  const res = (await r.json())?.quoteSummary?.result?.[0];
  if (!res) throw new Error(`Yahoo quoteSummary ${symbol}: vazio`);
  return res;
}

export async function lerCalendario(symbol: string): Promise<Calendario> {
  const res = await quoteSummary(symbol, ['calendarEvents', 'earningsHistory', 'earningsTrend', 'financialData', 'recommendationTrend']);
  const hoje = new Date().toISOString().slice(0, 10);
  const e = res.calendarEvents?.earnings ?? {};
  const prox = dia(e.earningsDate?.[0]?.raw);
  const chamada = dia(e.earningsCallDate?.[0]?.raw);
  const t0 = (res.earningsTrend?.trend ?? []).find((t: { period?: string }) => t.period === '0q');
  return {
    proxima: prox && prox >= hoje ? { data: prox, estimada: !!e.isEarningsDateEstimate, eps_est: e.earningsAverage?.raw ?? null, receita_est: e.revenueAverage?.raw ?? null } : null,
    ultima_divulgacao: chamada && chamada <= hoje ? chamada : prox && prox < hoje ? prox : null,
    historico_eps: (res.earningsHistory?.history ?? []).filter((h: { quarter?: { fmt?: string } }) => h.quarter?.fmt)
      .map((h: { quarter: { fmt: string }; epsActual?: { raw?: number }; epsEstimate?: { raw?: number } }) =>
        ({ fim: h.quarter.fmt, eps_real: h.epsActual?.raw ?? null, eps_est: h.epsEstimate?.raw ?? null })),
    estimativa_trimestre: t0?.endDate ? { fim: t0.endDate, eps_est: t0.earningsEstimate?.avg?.raw ?? null, receita_est: t0.revenueEstimate?.avg?.raw ?? null } : null,
    analistas: (() => {
      const f = res.financialData ?? {}, rt = res.recommendationTrend?.trend?.[0] ?? {};
      const tr = (p: string) => (res.earningsTrend?.trend ?? []).find((t: { period?: string }) => t.period === p)?.growth?.raw ?? null;
      return {
        alvo_medio: f.targetMeanPrice?.raw ?? null, alvo_alto: f.targetHighPrice?.raw ?? null, alvo_baixo: f.targetLowPrice?.raw ?? null,
        n: f.numberOfAnalystOpinions?.raw ?? null, recomendacao: f.recommendationKey ?? null,
        compra_forte: rt.strongBuy ?? 0, compra: rt.buy ?? 0, manter: rt.hold ?? 0, vender: rt.sell ?? 0, vender_forte: rt.strongSell ?? 0,
        crescimento_eps_ano: tr('0y'), crescimento_eps_seguinte: tr('+1y'),
      };
    })(),
  };
}

// ── Calculo ──
const div = (a?: number | null, b?: number | null) => a != null && b != null && b !== 0 ? a / b : null;
const dias = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400e3;

// Mesmo trimestre do ano anterior: fecho entre 330 e 400 dias antes.
export function homologo(trims: Trimestre[], fim: string): Trimestre | null {
  return trims.find((t) => { const d = dias(t.fim, fim); return d >= 330 && d <= 400; }) ?? null;
}

// Soma de 4 trimestres seguidos que terminam em fim (cerca de 9 meses entre o primeiro e o ultimo).
export function soma4t(trims: Trimestre[], fim: string, campo: keyof Trimestre): number | null {
  const i = trims.findIndex((t) => t.fim === fim);
  if (i < 3) return null;
  const q = trims.slice(i - 3, i + 1), d = dias(q[0].fim, q[3].fim);
  if (d < 250 || d > 300 || q.some((t) => t[campo] == null)) return null;
  return q.reduce((s, t) => s + (t[campo] as number), 0);
}

export type Avaliacao = 'positivo' | 'neutro' | 'negativo';
export function avaliar(v: number | null, bom: number, mau: number): Avaliacao | null {
  if (v == null) return null;
  return v >= bom ? 'positivo' : v <= mau ? 'negativo' : 'neutro';
}

const variacao = (a?: number | null, b?: number | null) => a != null && b != null && b > 0 ? a / b - 1 : null;

// A surpresa usa o EPS real e o estimado que o Yahoo publica lado a lado (ajustados, comparaveis);
// o EPS das contas (GAAP) nao se compara com estimativas ajustadas.
export function resumoTrimestre(trims: Trimestre[], fim: string, epsAj: { real: number | null; est: number | null } | null, receita_est: number | null) {
  const eps_est = epsAj?.est ?? null;
  const t = trims.find((x) => x.fim === fim);
  if (!t) return null;
  const h = homologo(trims, fim);
  const mop = div(t.res_operacional, t.receita), mopH = h ? div(h.res_operacional, h.receita) : null;
  const surpEps = eps_est != null && epsAj?.real != null && eps_est !== 0 ? (epsAj.real - eps_est) / Math.abs(eps_est) : null;
  const surpRec = variacao(t.receita, receita_est);
  const recYoy = variacao(t.receita, h?.receita), epsYoy = variacao(t.eps, h?.eps), fcfYoy = variacao(t.fcf, h?.fcf);
  const dMop = mop != null && mopH != null ? mop - mopH : null;
  const indicadores = [
    { k: 'eps_surpresa', nome: 'EPS face à estimativa', v: surpEps, av: avaliar(surpEps, 0.02, -0.02) },
    { k: 'receita_surpresa', nome: 'Receita face à estimativa', v: surpRec, av: avaliar(surpRec, 0.01, -0.01) },
    { k: 'receita_yoy', nome: 'Receita face ao ano anterior', v: recYoy, av: avaliar(recYoy, 0.08, 0) },
    { k: 'eps_yoy', nome: 'EPS face ao ano anterior', v: epsYoy, av: avaliar(epsYoy, 0.08, 0) },
    { k: 'margem_op_var', nome: 'Margem operacional face ao ano anterior', v: dMop, av: avaliar(dMop, 0.01, -0.01) },
    { k: 'fcf_yoy', nome: 'FCF face ao ano anterior', v: fcfYoy, av: avaliar(fcfYoy, 0.08, -0.05) },
  ];
  return {
    fim, homologo: h?.fim ?? null, receita: t.receita ?? null, eps: t.eps ?? null, fcf: t.fcf ?? null,
    margem_op: mop, margem_op_homologo: mopH, eps_ajustado: epsAj?.real ?? null, eps_est, receita_est, indicadores,
  };
}
