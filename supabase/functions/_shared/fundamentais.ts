// Fundamentais das empresas via Yahoo (fundamentals-timeseries, sem crumb) e calculo dos racios.
// O Yahoo so devolve 4 anos anuais: a rota grava cada ano na BD e o historico cresce sozinho.
// Os multiplos usam o preco do momento e os valores dos ultimos 12 meses, convertidos para a
// moeda da cotacao (ex.: SPOT reporta em EUR e cota em USD).

import { saude } from './saude.ts';

export interface Ano {
  fim: string; moeda: string;
  receita?: number; lucro_bruto?: number; res_operacional?: number; res_liquido?: number; ebitda?: number;
  fcf?: number; fco?: number; capex?: number; acoes?: number; eps?: number; divida?: number; caixa?: number;
  capital_proprio?: number; capital_investido?: number; taxa_imposto?: number; dividendos?: number; recompras?: number;
  total_activo?: number; activo_corrente?: number; passivo_corrente?: number; passivo_total?: number; lucros_retidos?: number;
  divida_lp?: number; ebit?: number;
  preco_fim?: number | null; fx_fim?: number | null;
}

export interface Ttm {
  moeda: string; moeda_preco: string; fim?: string;
  receita?: number; lucro_bruto?: number; res_operacional?: number; res_liquido?: number; ebitda?: number;
  fcf?: number; eps?: number; dividendos?: number; recompras?: number;
  divida?: number; caixa?: number; capital_proprio?: number; capital_investido?: number; acoes?: number;
  eps_futuro?: number | null;
}

const CAMPOS: [keyof Ano & string, string][] = [
  ['receita', 'TotalRevenue'], ['lucro_bruto', 'GrossProfit'], ['res_operacional', 'OperatingIncome'], ['res_liquido', 'NetIncome'],
  ['ebitda', 'EBITDA'], ['fcf', 'FreeCashFlow'], ['fco', 'OperatingCashFlow'], ['capex', 'CapitalExpenditure'],
  ['acoes', 'DilutedAverageShares'], ['eps', 'DilutedEPS'], ['divida', 'TotalDebt'], ['caixa', 'CashCashEquivalentsAndShortTermInvestments'],
  ['capital_proprio', 'StockholdersEquity'], ['capital_investido', 'InvestedCapital'], ['taxa_imposto', 'TaxRateForCalcs'],
  ['dividendos', 'CashDividendsPaid'], ['recompras', 'RepurchaseOfCapitalStock'],
  ['total_activo', 'TotalAssets'], ['activo_corrente', 'CurrentAssets'], ['passivo_corrente', 'CurrentLiabilities'],
  ['passivo_total', 'TotalLiabilitiesNetMinorityInterest'], ['lucros_retidos', 'RetainedEarnings'], ['divida_lp', 'LongTermDebt'], ['ebit', 'EBIT'],
];
const FLUXOS_TTM = ['receita', 'lucro_bruto', 'res_operacional', 'res_liquido', 'ebitda', 'fcf', 'eps', 'dividendos', 'recompras'] as const;
const BALANCO: [keyof Ttm & string, string][] = [
  ['divida', 'TotalDebt'], ['caixa', 'CashCashEquivalentsAndShortTermInvestments'], ['capital_proprio', 'StockholdersEquity'],
  ['capital_investido', 'InvestedCapital'], ['acoes', 'OrdinarySharesNumber'],
];

const UA = { 'User-Agent': 'Mozilla/5.0' };
export type Ponto = { asOfDate: string; currencyCode?: string; reportedValue: { raw: number } };

export async function serie(symbol: string, tipos: string[]): Promise<Record<string, Ponto[]>> {
  const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}` +
    `?type=${tipos.join(',')}&period1=946684800&period2=${Math.floor(Date.now() / 1000) + 86400}`;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`Yahoo ${symbol}: HTTP ${r.status}`);
  const j = await r.json();
  const out: Record<string, Ponto[]> = {};
  for (const res of j?.timeseries?.result ?? []) {
    const t = res?.meta?.type?.[0];
    if (t) out[t] = ((res[t] ?? []) as (Ponto | null)[]).filter((p): p is Ponto => !!p && p.reportedValue?.raw != null)
      .sort((a, b) => a.asOfDate < b.asOfDate ? -1 : 1);
  }
  return out;
}

interface Grafico { moeda: string; preco: number | null; mensal: Record<string, number> }
async function grafico(symbol: string): Promise<Grafico | null> {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1mo`, { headers: UA });
  if (!r.ok) return null;
  const res = (await r.json())?.chart?.result?.[0];
  if (!res) return null;
  const mensal: Record<string, number> = {};
  const ts: number[] = res.timestamp ?? [], c: (number | null)[] = res.indicators?.quote?.[0]?.close ?? [];
  ts.forEach((t, i) => { if (c[i] != null) mensal[new Date(t * 1000).toISOString().slice(0, 7)] = c[i] as number; });
  // Pence (GBp/GBX) -> libras, como em market_data.
  const pence = /^(GBp|GBX)$/.test(String(res.meta?.currency ?? ''));
  if (pence) for (const k of Object.keys(mensal)) mensal[k] /= 100;
  return { moeda: pence ? 'GBP' : String(res.meta?.currency ?? 'USD'), preco: res.meta?.regularMarketPrice != null ? res.meta.regularMarketPrice / (pence ? 100 : 1) : null, mensal };
}

// Fecho do mes do fim do exercicio; se faltar (mes corrente), o mais proximo anterior.
export function fechoEm(mensal: Record<string, number>, data: string): number | null {
  const ym = data.slice(0, 7);
  if (mensal[ym] != null) return mensal[ym];
  const ant = Object.keys(mensal).filter((k) => k <= ym).sort();
  return ant.length ? mensal[ant[ant.length - 1]] : null;
}

// Soma dos ultimos 4 trimestres, se forem seguidos (cerca de 9 meses entre o primeiro e o ultimo).
export function soma4(v?: Ponto[]): number | null {
  if (!v || v.length < 4) return null;
  const q = v.slice(-4), dias = (Date.parse(q[3].asOfDate) - Date.parse(q[0].asOfDate)) / 86400e3;
  return dias >= 250 && dias <= 300 ? q.reduce((s, p) => s + p.reportedValue.raw, 0) : null;
}

export interface Leitura { anos: Ano[]; ttm: Ttm; preco_ref: number | null }

export async function lerYahoo(symbol: string): Promise<Leitura> {
  const tipos = [
    ...CAMPOS.map(([, y]) => 'annual' + y),
    ...FLUXOS_TTM.map((k) => 'trailing' + CAMPOS.find(([c]) => c === k)![1]),
    ...BALANCO.map(([, y]) => 'quarterly' + y),
    'quarterlyFreeCashFlow', 'quarterlyDilutedAverageShares', 'trailingForwardPeRatio',
  ];
  const [s, g] = await Promise.all([serie(symbol, tipos), grafico(symbol)]);
  const moedaFin = s.annualTotalRevenue?.[0]?.currencyCode ?? g?.moeda ?? 'USD';
  const moedaPx = g?.moeda ?? moedaFin;
  let fxMensal: Record<string, number> | null = null;
  if (moedaFin !== moedaPx) fxMensal = (await grafico(`${moedaFin}${moedaPx}=X`))?.mensal ?? null;

  const porFim = new Map<string, Ano>();
  for (const [k, y] of CAMPOS) {
    for (const p of s['annual' + y] ?? []) {
      const a = porFim.get(p.asOfDate) ?? { fim: p.asOfDate, moeda: moedaFin };
      (a as unknown as Record<string, number>)[k] = p.reportedValue.raw;
      porFim.set(p.asOfDate, a);
    }
  }
  const anos = [...porFim.values()].filter((a) => a.receita != null).sort((a, b) => a.fim < b.fim ? -1 : 1);
  for (const a of anos) {
    a.preco_fim = g ? fechoEm(g.mensal, a.fim) : null;
    a.fx_fim = moedaFin === moedaPx ? 1 : fxMensal ? fechoEm(fxMensal, a.fim) : null;
  }

  const ult = (k: string) => { const v = s[k]; return v && v.length ? v[v.length - 1] : undefined; };
  const ttm: Ttm = { moeda: moedaFin, moeda_preco: moedaPx };
  // Os 12 meses de cada rubrica so contam se forem do mesmo trimestre que a receita.
  ttm.fim = ult('trailingTotalRevenue')?.asOfDate;
  for (const k of FLUXOS_TTM) {
    const p = ult('trailing' + CAMPOS.find(([c]) => c === k)![1]);
    if (p && p.asOfDate === ttm.fim) (ttm as unknown as Record<string, number>)[k] = p.reportedValue.raw;
  }
  // O Yahoo atrasa por vezes um trimestre no FCF e no EPS dos 12 meses.
  if (ttm.fcf == null) ttm.fcf = soma4(s.quarterlyFreeCashFlow) ?? undefined;
  const ultAno = anos[anos.length - 1];
  // Balanco trimestral so conta se for coerente com o ultimo anual (ha series trimestrais erradas, ex.: ASML).
  for (const [k, y] of BALANCO) {
    const p = ult('quarterly' + y), anual = ultAno ? (ultAno as unknown as Record<string, number>)[k === 'acoes' ? 'acoes' : k] : undefined;
    const v = p?.reportedValue.raw;
    const coerente = v != null && (anual == null || anual === 0 || (v / anual >= 0.5 && v / anual <= 2));
    const valor = coerente ? v : anual;
    if (valor != null) (ttm as unknown as Record<string, number>)[k] = valor;
  }
  const dil = ult('quarterlyDilutedAverageShares')?.reportedValue.raw ?? ultAno?.acoes ?? ttm.acoes;
  if (ttm.eps == null && ttm.res_liquido != null && dil) ttm.eps = ttm.res_liquido / dil;
  const fpe = ult('trailingForwardPeRatio')?.reportedValue.raw;
  ttm.eps_futuro = fpe && g?.preco ? g.preco / fpe : null;
  return { anos, ttm, preco_ref: g?.preco ?? null };
}

// ── Calculo ──
const div = (a?: number | null, b?: number | null) => a != null && b != null && b !== 0 ? a / b : null;
const pos = (v: number | null) => v != null && v > 0 ? v : null;
// Taxas efectivas fora de 10-35% (creditos fiscais pontuais) distorcem o ROIC: usa 21%.
const taxaRoic = (t?: number) => t != null && t >= 0.1 && t <= 0.35 ? t : 0.21;

export function cagr(ini?: number | null, fim?: number | null, anos?: number): number | null {
  if (ini == null || fim == null || !anos || ini <= 0 || fim <= 0) return null;
  return Math.pow(fim / ini, 1 / anos) - 1;
}

const anosEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / (365.25 * 86400e3));

// Valor da empresa (EV) por fluxos de caixa: 10 anos a crescer g, perpetuidade a gT, descontado a r.
export function valorDcf(fcf0: number, g: number, r: number, gT = 0.03, anos = 10): number {
  let v = 0, f = fcf0;
  for (let t = 1; t <= anos; t++) { f *= 1 + g; v += f / Math.pow(1 + r, t); }
  return v + f * (1 + gT) / (r - gT) / Math.pow(1 + r, anos);
}

// Crescimento anual do FCF que o EV de hoje exige para render r. null se FCF <= 0.
export function crescimentoImplicito(fcf0: number, ev: number, r: number, gT = 0.03): { g: number | null; limite?: 'abaixo' | 'acima' } {
  if (!(fcf0 > 0) || !(ev > 0)) return { g: null };
  let lo = -0.3, hi = 0.8;
  if (valorDcf(fcf0, lo, r, gT) > ev) return { g: lo, limite: 'abaixo' };
  if (valorDcf(fcf0, hi, r, gT) < ev) return { g: hi, limite: 'acima' };
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    if (valorDcf(fcf0, m, r, gT) < ev) lo = m; else hi = m;
  }
  return { g: (lo + hi) / 2 };
}

export interface Multiplos { pl: number | null; p_fcf: number | null; ev_ebitda: number | null; p_vpa: number | null }

function multiplosAno(a: Ano): Multiplos {
  const fx = a.fx_fim, p = a.preco_fim;
  if (!fx || !p || !a.acoes) return { pl: null, p_fcf: null, ev_ebitda: null, p_vpa: null };
  const mcap = p * a.acoes, liq = ((a.divida ?? 0) - (a.caixa ?? 0)) * fx;
  return {
    pl: pos(div(p, a.eps != null ? a.eps * fx : null)),
    p_fcf: pos(div(mcap, a.fcf != null ? a.fcf * fx : null)),
    ev_ebitda: pos(div(mcap + liq, a.ebitda != null ? a.ebitda * fx : null)),
    p_vpa: pos(div(mcap, a.capital_proprio != null ? a.capital_proprio * fx : null)),
  };
}

// Mediana: um ano de lucro anormalmente baixo nao deve definir o 'normal' da empresa.
const media = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => n != null).sort((a, b) => a - b);
  if (!x.length) return null;
  const m = Math.floor(x.length / 2);
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
};

export function calcular(anos: Ano[], ttm: Ttm, preco: number | null, fx: number, retorno: number, gT = 0.03, financeira = false) {
  const historico = anos.map((a) => ({
    fim: a.fim, moeda: a.moeda, receita: a.receita ?? null, res_operacional: a.res_operacional ?? null, res_liquido: a.res_liquido ?? null,
    fcf: a.fcf ?? null, fco: a.fco ?? null, capex: a.capex ?? null, acoes: a.acoes ?? null, eps: a.eps ?? null,
    fcf_acao: div(a.fcf, a.acoes),
    margem_bruta: div(a.lucro_bruto, a.receita), margem_op: div(a.res_operacional, a.receita), margem_liq: div(a.res_liquido, a.receita),
    margem_fcf: div(a.fcf, a.receita),
    roic: div(a.res_operacional != null ? a.res_operacional * (1 - taxaRoic(a.taxa_imposto)) : null, a.capital_investido),
    divida_liq_ebitda: div(a.divida != null || a.caixa != null ? (a.divida ?? 0) - (a.caixa ?? 0) : null, a.ebitda),
    ...multiplosAno(a),
  }));
  const medias: Multiplos = {
    pl: media(historico.map((h) => h.pl)), p_fcf: media(historico.map((h) => h.p_fcf)),
    ev_ebitda: media(historico.map((h) => h.ev_ebitda)), p_vpa: media(historico.map((h) => h.p_vpa)),
  };

  const ac = ttm.acoes ?? anos[anos.length - 1]?.acoes;
  const mcap = preco != null && ac ? preco * ac : null;
  const liq = ttm.divida != null || ttm.caixa != null ? ((ttm.divida ?? 0) - (ttm.caixa ?? 0)) * fx : null;
  const ev = mcap != null ? mcap + (liq ?? 0) : null;
  const f = (v?: number | null) => v != null ? v * fx : null;
  const ultAno = anos[anos.length - 1], priAno = anos[0];
  const n = ultAno && priAno ? anosEntre(priAno.fim, ultAno.fim) : 0;
  const ultRoic = historico.length ? historico[historico.length - 1].roic : null;
  const actual = {
    preco, mcap, ev,
    pl: pos(div(preco, f(ttm.eps))),
    pl_futuro: pos(div(preco, ttm.eps_futuro)),
    p_fcf: pos(div(mcap, f(ttm.fcf))),
    fcf_yield: div(f(ttm.fcf), mcap),
    ev_ebitda: pos(div(ev, f(ttm.ebitda))),
    p_vpa: pos(div(mcap, f(ttm.capital_proprio))),
    margem_bruta: div(ttm.lucro_bruto, ttm.receita),
    margem_op: div(ttm.res_operacional, ttm.receita),
    margem_liq: div(ttm.res_liquido, ttm.receita),
    roic: div(ttm.res_operacional != null ? ttm.res_operacional * (1 - taxaRoic(ultAno?.taxa_imposto)) : null, ttm.capital_investido) ?? ultRoic,
    divida_liq_ebitda: div(liq, f(ttm.ebitda)),
    div_yield: div(f(ttm.dividendos != null ? -ttm.dividendos : null), mcap),
    recompra_yield: div(f(ttm.recompras != null ? -ttm.recompras : null), mcap),
    cagr_receita: cagr(priAno?.receita, ultAno?.receita, n),
    cagr_fcf_acao: cagr(div(priAno?.fcf, priAno?.acoes), div(ultAno?.fcf, ultAno?.acoes), n),
    var_acoes: cagr(priAno?.acoes, ultAno?.acoes, n),
    cagr_anos: n || null,
    // Lucro liquido acima do operacional: ganhos fora da operacao (ex.: reavaliacao de participacoes) inflacionam o EPS.
    lucro_extra: ttm.res_liquido != null && ttm.res_operacional != null && ttm.res_liquido > ttm.res_operacional,
  };

  const fcf0 = f(ttm.fcf);
  const imp = fcf0 != null && ev != null ? crescimentoImplicito(fcf0, ev, retorno, gT) : { g: null };
  const gRef = actual.cagr_receita != null ? Math.max(-0.1, Math.min(0.25, actual.cagr_receita)) : null;
  const precoRef = gRef != null && fcf0 != null && fcf0 > 0 && ac
    ? (valorDcf(fcf0, gRef, retorno, gT) - (liq ?? 0)) / ac : null;
  // Sensibilidade: crescimento exigido para varios retornos exigidos e crescimentos na perpetuidade.
  const sensibilidade = fcf0 != null && fcf0 > 0 && ev != null && ev > 0
    ? [0.10, 0.12, 0.14, 0.16].map((r) => ({ retorno: r, g: [0.02, 0.03, 0.04].map((t) => ({ g_terminal: t, ...crescimentoImplicito(fcf0, ev, r, t) })) }))
    : null;
  const dcf = {
    retorno, g_terminal: gT, anos: 10, fcf_ttm: fcf0, sensibilidade,
    g_implicito: imp.g, limite: imp.limite ?? null,
    g_referencia: gRef, preco_ao_ritmo_historico: precoRef != null && precoRef > 0 ? precoRef : null,
    motivo: fcf0 == null ? 'sem FCF dos últimos 12 meses' : fcf0 <= 0 ? 'FCF negativo: o modelo não se aplica' : null,
  };
  const ttmBruto = {
    receita: ttm.receita ?? null, res_operacional: ttm.res_operacional ?? null, res_liquido: ttm.res_liquido ?? null,
    fcf: ttm.fcf ?? null, eps: ttm.eps ?? null, acoes: ttm.acoes ?? null, fcf_acao: div(ttm.fcf, ttm.acoes),
  };
  const sf = financeira ? null : saude(anos, mcap, fx);
  return { actual, medias, historico, dcf, saude: sf, ttm: ttmBruto, moeda: ttm.moeda, moeda_preco: ttm.moeda_preco, ttm_fim: ttm.fim ?? null };
}
