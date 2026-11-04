// Desempenho da carteira como um gestor o mede: rentabilidade ponderada no tempo (os depositos nao
// contam como ganho), rentabilidade do dinheiro (XIRR), risco e comparacao com benchmarks.
// Posicoes e precos no fim de cada mes de calendario; compras em USD ao cambio da propria data.
// Funcoes puras: os precos chegam como series diarias ordenadas.

export type Serie = { d: string; c: number }[];
export interface Mes {
  mes: string; data: string; parcial: boolean; valor: number; investido: number; fluxo: number; ganho: number; r: number;
  bench: Record<string, { r: number; valor: number }>;
}
export interface Mov { ticker: string; data: string; tipo: 'compra' | 'venda'; qtd: number; preco: number; usd: boolean }

// Oferta (ex.: acao dada pela corretora): compra a preco simbolico, abaixo de 1 centimo.
export const eOferta = (m: Mov) => m.tipo === 'compra' && m.preco < 0.01;

// Ultimo fecho conhecido ate a data (inclusive).
export function noDia(s: Serie | undefined, data: string): number | null {
  if (!s || !s.length || s[0].d > data) return null;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].d <= data) lo = m; else hi = m - 1; }
  return s[lo].c;
}

function fimDoMes(ym: string): string {
  const [a, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
function mesSeguinte(ym: string): string {
  const [a, m] = ym.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}
const diaAntes = (d: string) => new Date(Date.parse(d + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

export function xirr(fluxos: { data: string; valor: number }[], hoje: string, valorFinal: number): number | null {
  if (!fluxos.length) return null;
  const t = (d: string) => (Date.parse(hoje) - Date.parse(d)) / (365.25 * 86400000);
  const npv = (r: number) => fluxos.reduce((s, f) => s - f.valor * Math.pow(1 + r, t(f.data)), 0) + valorFinal;
  let lo = -0.99, hi = 5;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) { const m = (lo + hi) / 2; if (npv(m) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

export interface Entrada {
  movs: Mov[];
  precos: Record<string, Serie>;   // por ticker, na moeda do activo
  eurusd: Serie;                    // USD por 1 EUR
  bench: Record<string, Serie>;     // benchmarks em EUR
  depositos: { data: string; valor: number }[];
  liquidez: number;                 // liquidez na corretora hoje, em EUR
  hoje: string;
  rf?: number;                      // taxa sem risco anual (Sharpe)
}

export function calcular(e: Entrada) {
  const movs = [...e.movs].sort((a, b) => a.data.localeCompare(b.data));
  if (!movs.length) return null;
  const rf = e.rf ?? 0.025;
  const fx = (d: string) => noDia(e.eurusd, d) ?? 1;
  const precoEur = (tk: string, usd: boolean, d: string) => { const p = noDia(e.precos[tk], d); return p == null ? null : usd ? p / fx(d) : p; };
  // Montante de cada movimento em EUR, ao cambio do dia; ofertas (preco 0) entram ao valor de mercado.
  const montante = (m: Mov) => {
    const unit = !eOferta(m) ? (m.usd ? m.preco / fx(m.data) : m.preco) : (precoEur(m.ticker, m.usd, m.data) ?? 0);
    return (m.tipo === 'compra' ? 1 : -1) * m.qtd * unit;
  };

  const inicio = movs[0].data;
  const fins: { mes: string; data: string; parcial: boolean }[] = [];
  for (let ym = inicio.slice(0, 7); ; ym = mesSeguinte(ym)) {
    const f = fimDoMes(ym);
    if (f >= e.hoje) { fins.push({ mes: ym, data: e.hoje, parcial: true }); break; }
    fins.push({ mes: ym, data: f, parcial: false });
  }

  const bks = Object.keys(e.bench);
  const unidadesB: Record<string, number> = Object.fromEntries(bks.map((b) => [b, 0]));
  const qtd: Record<string, { q: number; usd: boolean }> = {};
  let ant = diaAntes(inicio), vAnt = 0, investido = 0, idx = 1, pico = 1, quedaMax = 0, quedaMes: string | null = null;
  const idxB: Record<string, number> = Object.fromEntries(bks.map((b) => [b, 1]));
  const meses: Mes[] = [];
  let j = 0;
  for (const f of fins) {
    let fluxo = 0;
    while (j < movs.length && movs[j].data <= f.data) {
      const m = movs[j++];
      const v = montante(m);
      fluxo += v;
      qtd[m.ticker] = { q: (qtd[m.ticker]?.q ?? 0) + (m.tipo === 'compra' ? m.qtd : -m.qtd), usd: m.usd };
      if (!eOferta(m)) for (const b of bks) { const p = noDia(e.bench[b], m.data); if (p) unidadesB[b] += v / p; }
    }
    let valor = 0;
    for (const [tk, x] of Object.entries(qtd)) { if (x.q > 1e-6) valor += x.q * (precoEur(tk, x.usd, f.data) ?? 0); }
    const base = vAnt + 0.5 * fluxo;
    const r = base > 0 ? (valor - vAnt - fluxo) / base : 0;
    investido += fluxo;
    idx *= 1 + r; pico = Math.max(pico, idx);
    if (idx / pico - 1 < quedaMax) { quedaMax = idx / pico - 1; quedaMes = f.mes; }
    const bench: Record<string, { r: number; valor: number }> = {};
    for (const b of bks) {
      const p0 = noDia(e.bench[b], ant === diaAntes(inicio) ? inicio : ant), p1 = noDia(e.bench[b], f.data);
      const rb = p0 && p1 ? p1 / p0 - 1 : 0;
      idxB[b] *= 1 + rb;
      bench[b] = { r: rb, valor: p1 ? unidadesB[b] * p1 : 0 };
    }
    meses.push({ mes: f.mes, data: f.data, parcial: f.parcial, valor, investido, fluxo, ganho: valor - vAnt - fluxo, r, bench });
    ant = f.data; vAnt = valor;
  }

  // Anos: retornos encadeados e ganho em euros.
  const anos: Record<string, { r: number; ganho: number; bench: Record<string, number>; meses: number }> = {};
  for (const m of meses) {
    const a = (anos[m.mes.slice(0, 4)] ??= { r: 1, ganho: 0, bench: Object.fromEntries(bks.map((b) => [b, 1])), meses: 0 });
    a.r *= 1 + m.r; a.ganho += m.ganho; a.meses++;
    for (const b of bks) a.bench[b] *= 1 + m.bench[b].r;
  }
  for (const a of Object.values(anos)) { a.r -= 1; for (const b of bks) a.bench[b] -= 1; }

  const anosDec = (Date.parse(e.hoje) - Date.parse(inicio)) / (365.25 * 86400000);
  const anualiza = (i: number) => anosDec > 0 ? Math.pow(i, 1 / anosDec) - 1 : null;
  // Estatisticas so com meses completos (sem o primeiro, parcial, nem o mes em curso).
  const completos = meses.slice(1).filter((m) => !m.parcial);
  const desvio = (xs: number[]) => { if (xs.length < 2) return null; const mu = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - mu) ** 2, 0) / xs.length) * Math.sqrt(12); };
  const vol = desvio(completos.map((m) => m.r));
  const twr = anualiza(idx);
  const ord = [...completos].sort((a, b) => b.r - a.r);
  const final = meses[meses.length - 1];
  const totalDepositos = e.depositos.reduce((s, d) => s + d.valor, 0);
  const comLiquidez: Record<string, number> = {};
  for (const b of bks) {
    let u = 0;
    for (const d of e.depositos) { const p = noDia(e.bench[b], d.data); if (p) u += d.valor / p; }
    const p1 = noDia(e.bench[b], e.hoje);
    comLiquidez[b] = p1 ? u * p1 : 0;
  }
  return {
    inicio, anos_decorridos: anosDec, meses, anos,
    twr_anual: twr, twr_total: idx - 1,
    bench_anual: Object.fromEntries(bks.map((b) => [b, anualiza(idxB[b])])),
    bench_vol: Object.fromEntries(bks.map((b) => [b, desvio(completos.map((m) => m.bench[b].r))])),
    volatilidade: vol, queda_maxima: quedaMax, queda_mes: quedaMes,
    sharpe: vol && twr != null ? (twr - rf) / vol : null, rf,
    meses_positivos: completos.filter((m) => m.r > 0).length, meses_contados: completos.length,
    melhor: ord[0] ? { mes: ord[0].mes, r: ord[0].r } : null, pior: ord.length ? { mes: ord[ord.length - 1].mes, r: ord[ord.length - 1].r } : null,
    xirr: xirr(e.depositos, e.hoje, final.valor + e.liquidez),
    depositos_liquidos: totalDepositos, valor_com_liquidez: final.valor + e.liquidez,
    se_fosse: Object.fromEntries(bks.map((b) => [b, { activos: final.bench[b].valor, com_liquidez: comLiquidez[b] }])),
  };
}
