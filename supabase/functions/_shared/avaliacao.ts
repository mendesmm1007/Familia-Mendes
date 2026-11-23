// Score de qualidade (0-100), categoria de preco (5 niveis), PEG e medianas do sector.
// Formulas aprovadas a 2026-11-06; os pesos vem dos parametros (pagina Pressupostos).

const lim = (v: number) => Math.max(0, Math.min(1, v));
// 0 no limite "a", 1 no limite "b" (b pode ser menor do que a: escala invertida).
export const escala = (v: number | null | undefined, a: number, b: number): number | null => v == null || !Number.isFinite(v) ? null : lim((v - a) / (b - a));

export interface Item { nome: string; valor: number | null; pontos: number | null; max: number; regra: string }
export interface Bloco { nome: string; peso: number; pontos: number; max: number; itens: Item[] }

interface Hist { fim?: string; margem_op: number | null; fcf: number | null; fco?: number | null; capex?: number | null }
interface Actual {
  cagr_receita: number | null; cagr_fcf_acao: number | null; roic: number | null; margem_op: number | null;
  divida_liq_ebitda: number | null; var_acoes: number | null;
}

export function scoreQualidade(A: Actual, H: Hist[], pesos: { crescimento: number; rentabilidade: number; solidez: number; accionista: number }) {
  const margens = H.map((h) => h.margem_op).filter((m): m is number => m != null);
  const tendencia = margens.length >= 2 ? margens[margens.length - 1] - margens[0] : null;
  const comFcf = H.filter((h) => h.fcf != null);
  const inv = new Set(fcfPorInvestimento(H).anos);
  const consist = comFcf.length ? comFcf.filter((h) => (h.fcf as number) > 0 || inv.has(h.fim ?? '')).length / comFcf.length : null;
  const divida = A.divida_liq_ebitda == null ? null : A.divida_liq_ebitda <= 0 ? 1 : escala(A.divida_liq_ebitda, 3, 0);
  const item = (nome: string, valor: number | null, f: number | null, max: number, regra: string): Item => ({ nome, valor, pontos: f == null ? null : f * max, max, regra });
  const blocos: Bloco[] = [
    { nome: 'Crescimento', peso: pesos.crescimento, itens: [
      item('Receita por ano', A.cagr_receita, escala(A.cagr_receita, 0, 0.15), pesos.crescimento * 2 / 3, '0% → 15%'),
      item('FCF por acção por ano', A.cagr_fcf_acao, escala(A.cagr_fcf_acao, 0, 0.15), pesos.crescimento / 3, '0% → 15%'),
    ] },
    { nome: 'Rentabilidade', peso: pesos.rentabilidade, itens: [
      item('ROIC', A.roic, escala(A.roic, 0.05, 0.25), pesos.rentabilidade * 15 / 35, '5% → 25%'),
      item('Margem operacional', A.margem_op, escala(A.margem_op, 0.05, 0.30), pesos.rentabilidade * 12 / 35, '5% → 30%'),
      item('Tendência da margem', tendencia, escala(tendencia, -0.05, 0.03), pesos.rentabilidade * 8 / 35, '−5 pp → +3 pp'),
    ] },
    { nome: 'Solidez', peso: pesos.solidez, itens: [
      item('Dívida líquida / EBITDA', A.divida_liq_ebitda, divida, pesos.solidez * 15 / 25, '3x → caixa líquida'),
      item('Anos com FCF positivo', consist, consist, pesos.solidez * 10 / 25, 'proporção dos anos (FCF negativo por investimento conta como positivo)'),
    ] },
    { nome: 'Accionista', peso: pesos.accionista, itens: [
      item('Acções em circulação por ano', A.var_acoes, escala(A.var_acoes, 0.03, -0.02), pesos.accionista, '+3% → −2%'),
    ] },
  ].map((b) => {
    const ok = b.itens.filter((i) => i.pontos != null);
    return { ...b, pontos: ok.reduce((s, i) => s + (i.pontos as number), 0), max: ok.reduce((s, i) => s + i.max, 0) };
  });
  const max = blocos.reduce((s, b) => s + b.max, 0), pontos = blocos.reduce((s, b) => s + b.pontos, 0);
  const total = pesos.crescimento + pesos.rentabilidade + pesos.solidez + pesos.accionista;
  // Sem dados num item, o score e a proporcao dos pontos possiveis (exige pelo menos 60% dos pesos).
  return { score: max >= total * 0.6 ? Math.round(pontos / max * 100) : null, cobertura: total ? max / total : 0, blocos };
}

// ── Preco ──
export const CATEGORIAS = ['muito cara', 'cara', 'neutra', 'barata', 'muito barata'] as const;
export function categoriaDe(v: number | null): typeof CATEGORIAS[number] | null {
  if (v == null) return null;
  return v >= 1.5 ? 'muito barata' : v >= 0.5 ? 'barata' : v > -0.5 ? 'neutra' : v > -1.5 ? 'cara' : 'muito cara';
}

// Desconto face ao valor justo (fraccao; positivo = abaixo do valor) para -2..+2. A zona de compra (30%) da mais de 1,5.
export function sinalJf(desc: number | null): number | null {
  if (desc == null) return null;
  const k: [number, number][] = [[-0.45, -2], [-0.2, -1], [0, 0], [0.2, 1], [0.35, 2]];
  if (desc <= k[0][0]) return -2;
  if (desc >= k[k.length - 1][0]) return 2;
  for (let i = 1; i < k.length; i++) if (desc <= k[i][0]) return k[i - 1][1] + (desc - k[i - 1][0]) / (k[i][0] - k[i - 1][0]) * (k[i][1] - k[i - 1][1]);
  return null;
}

export interface Multiplos { pl: number | null; p_fcf: number | null; ev_ebitda: number | null }
// Media dos racios actual / referencia (so multiplos positivos) para -2..+2: 15% abaixo da referencia = +1.
export function sinalMultiplos(act: Multiplos, ref: Partial<Multiplos> | null): { sinal: number | null; razao: number | null; n: number } {
  if (!ref) return { sinal: null, razao: null, n: 0 };
  const r = (['pl', 'p_fcf', 'ev_ebitda'] as const).map((k) => act[k] != null && ref[k] != null && (act[k] as number) > 0 && (ref[k] as number) > 0 ? (act[k] as number) / (ref[k] as number) : null)
    .filter((x): x is number => x != null);
  if (!r.length) return { sinal: null, razao: null, n: 0 };
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return { sinal: Math.max(-2, Math.min(2, (1 - m) / 0.15)), razao: m, n: r.length };
}

export function categoriaPreco(sinais: { jf: number | null; proprio: number | null; sector: number | null }, pesos: { jf: number; proprio: number; sector: number }) {
  const par: [number | null, number][] = [[sinais.jf, pesos.jf], [sinais.proprio, pesos.proprio], [sinais.sector, pesos.sector]];
  const ok = par.filter(([s, w]) => s != null && w > 0) as [number, number][];
  const w = ok.reduce((s, [, p]) => s + p, 0);
  const valor = w ? ok.reduce((s, [v, p]) => s + v * p, 0) / w : null;
  return { valor, categoria: categoriaDe(valor) };
}

export function mediana(v: number[]): number | null {
  const x = v.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!x.length) return null;
  const m = Math.floor(x.length / 2);
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
}

// Mediana dos multiplos do grupo sem a propria empresa (exige pelo menos 2 pares).
export function medianasSector(ticker: string, pares: { ticker: string; m: Multiplos }[]): (Multiplos & { n: number }) | null {
  const o = pares.filter((p) => p.ticker !== ticker);
  if (o.length < 2) return null;
  const k = (c: keyof Multiplos) => mediana(o.map((p) => p.m[c]).filter((v): v is number => v != null));
  return { pl: k('pl'), p_fcf: k('p_fcf'), ev_ebitda: k('ev_ebitda'), n: o.length };
}

// PEG: P/L futuro / crescimento esperado do EPS em pontos percentuais (media do ano corrente e do seguinte).
export function peg(plFuturo: number | null, g0: number | null, g1: number | null): { peg: number | null; crescimento: number | null } {
  const g = [g0, g1].filter((x): x is number => x != null && Number.isFinite(x));
  const c = g.length ? g.reduce((s, x) => s + x, 0) / g.length : null;
  return { peg: plFuturo != null && plFuturo > 0 && c != null && c > 0 ? plFuturo / (c * 100) : null, crescimento: c };
}

// FCF negativo por investimento: fluxo operacional positivo e capex pelo menos 30% acima da mediana dos outros anos.
export function fcfPorInvestimento(H: Hist[], margem = 1.3): { anos: string[]; ultimo: { fim: string; capex_vs_mediana: number } | null } {
  const cap = (h: Hist) => h.capex == null ? null : Math.abs(h.capex);
  const anos: string[] = [];
  let ultimo: { fim: string; capex_vs_mediana: number } | null = null;
  H.forEach((h, i) => {
    if (h.fcf == null || h.fcf >= 0 || !(h.fco != null && h.fco > 0) || cap(h) == null) return;
    const outros = H.filter((_, j) => j !== i).map(cap).filter((x): x is number => x != null);
    const med = mediana(outros);
    if (med && (cap(h) as number) >= med * margem) {
      anos.push(h.fim ?? '');
      if (i === H.length - 1) ultimo = { fim: h.fim ?? '', capex_vs_mediana: (cap(h) as number) / med - 1 };
    }
  });
  return { anos, ultimo };
}

// Ciclica pelo sector ou por margem operacional muito variavel. Em pico (margem actual 25% acima da media),
// os multiplos sao normalizados pela margem media: P/L normalizado = P/L x margem actual / margem media.
export const SECTORES_CICLICOS = /semicond|memor|energ|oil|gas\b|petro|basic materials|materia|metal|mining|miner|chemic|químic|steel|aço|auto|airline|aére|construç|homebuild|building products|machinery|paper|shipping|marine/i;
export function ciclica(sector: string, industria: string, margemActual: number | null, H: Hist[]) {
  const m = H.map((h) => h.margem_op).filter((x): x is number => x != null);
  const media = m.length ? m.reduce((a, b) => a + b, 0) / m.length : null;
  const amplitude = m.length >= 3 ? Math.max(...m) - Math.min(...m) : null;
  const porSector = SECTORES_CICLICOS.test(sector + ' ' + industria);
  const porMargem = amplitude != null && media != null && media > 0 && (amplitude >= 0.10 || amplitude / media >= 0.6);
  if (!porSector && !porMargem) return null;
  const razao = margemActual != null && media != null && media > 0 && margemActual > 0 ? margemActual / media : null;
  return {
    motivo: porSector && porMargem ? 'sector e margem variável' : porSector ? 'sector' : 'margem variável',
    margem_actual: margemActual, margem_media: media, amplitude, razao,
    pico: razao != null && razao >= 1.25, vale: razao != null && razao <= 0.75,
  };
}
