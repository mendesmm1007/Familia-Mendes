// Fecho mensal: contribuicao de cada posicao no mes (valor no fim - valor no inicio - compras liquidas)
// e rentabilidade aproximada por Modified Dietz (fluxos a meio do mes). Funcoes puras.
export interface Mov { ticker: string; data: string; tipo: 'compra' | 'venda'; qtd: number; preco: number; usd: boolean }
export type Serie = { d: string; c: number }[];

export function noDia(s: Serie, d: string): number | null {
  let p: number | null = null;
  for (const x of s) { if (x.d > d) break; p = x.c; }
  return p;
}

export function contribuicoes(movs: Mov[], precos: Record<string, Serie>, eurusd: Serie, ini: string, fim: string) {
  // ini = ultimo dia do mes anterior; fim = ultimo dia do mes.
  const fx = (d: string) => noDia(eurusd, d) ?? 1;
  const tickers = [...new Set(movs.map((m) => m.ticker))];
  const out = tickers.map((t) => {
    const ms = movs.filter((m) => m.ticker === t), usd = ms[0]?.usd ?? false;
    const qtd = (d: string) => ms.filter((m) => m.data <= d).reduce((s, m) => s + (m.tipo === 'compra' ? m.qtd : -m.qtd), 0);
    const val = (d: string) => { const p = noDia(precos[t] ?? [], d); return p == null ? 0 : qtd(d) * (usd ? p / fx(d) : p); };
    const fluxos = ms.filter((m) => m.data > ini && m.data <= fim).reduce((s, m) => s + (m.tipo === 'compra' ? 1 : -1) * m.qtd * (usd ? m.preco / fx(m.data) : m.preco), 0);
    const vi = val(ini), vf = val(fim), contrib = vf - vi - fluxos, base = vi + fluxos / 2;
    return { ticker: t, valor_inicio: vi, valor_fim: vf, fluxos, contribuicao: contrib, r: base > 1 ? contrib / base : null };
  }).filter((x) => x.valor_inicio > 0.01 || x.valor_fim > 0.01 || Math.abs(x.fluxos) > 0.01);
  const vi = out.reduce((s, x) => s + x.valor_inicio, 0), fl = out.reduce((s, x) => s + x.fluxos, 0), c = out.reduce((s, x) => s + x.contribuicao, 0);
  return { posicoes: out.sort((a, b) => b.contribuicao - a.contribuicao), total: { valor_inicio: vi, valor_fim: vi + fl + c, fluxos: fl, contribuicao: c, r: vi + fl / 2 > 1 ? c / (vi + fl / 2) : null } };
}

export function limitesMes(ym: string): { ini: string; fim: string } {
  const [a, m] = ym.split('-').map(Number);
  const fim = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const ini = new Date(Date.UTC(a, m - 1, 0)).toISOString().slice(0, 10);
  return { ini, fim };
}
