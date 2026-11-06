// Teste de stress (beta face ao S&P 500) e custo da liquidez parada. Funcoes puras.
export type Serie = { d: string; c: number }[];

// Fecho do ultimo dia de cada mes, opcionalmente convertido para EUR (fx = EURUSD do dia).
export function fechosMensais(s: Serie, fx?: Serie): Record<string, number> {
  const fxDia = new Map((fx ?? []).map((x) => [x.d, x.c]));
  let ultFx = fx?.length ? fx[0].c : 1;
  const out: Record<string, number> = {};
  for (const p of s) {
    if (fx) ultFx = fxDia.get(p.d) ?? ultFx;
    out[p.d.slice(0, 7)] = fx ? p.c / ultFx : p.c;
  }
  return out;
}

// Beta das rentabilidades mensais de a face a b nos ultimos `meses` meses comuns (minimo 18).
export function beta(a: Record<string, number>, b: Record<string, number>, meses = 36): { beta: number | null; meses: number } {
  const ks = Object.keys(a).filter((k) => b[k] != null).sort();
  const ra: number[] = [], rb: number[] = [];
  for (let i = 1; i < ks.length; i++) {
    const [k0, k1] = [ks[i - 1], ks[i]];
    ra.push(a[k1] / a[k0] - 1); rb.push(b[k1] / b[k0] - 1);
  }
  const xa = ra.slice(-meses), xb = rb.slice(-meses), n = xa.length;
  if (n < 18) return { beta: null, meses: n };
  const ma = xa.reduce((s, x) => s + x, 0) / n, mb = xb.reduce((s, x) => s + x, 0) / n;
  let cov = 0, vb = 0;
  for (let i = 0; i < n; i++) { cov += (xa[i] - ma) * (xb[i] - mb); vb += (xb[i] - mb) ** 2; }
  return { beta: vb ? cov / vb : null, meses: n };
}

// Liquidez reconstruida (fluxos em EUR: depositos +, compras -, vendas +) face ao mesmo dinheiro no indice:
// cada entrada de liquidez compra unidades do indice e cada saida vende-as, nas mesmas datas.
export function custoLiquidez(fluxos: { data: string; valor: number }[], indice: Serie): { liquidez: number; no_indice: number } | null {
  if (!indice.length) return null;
  const preco = (d: string) => { let p: number | null = null; for (const x of indice) { if (x.d > d) break; p = x.c; } return p ?? indice[0].c; };
  let liq = 0, unid = 0;
  for (const f of [...fluxos].sort((a, b) => a.data < b.data ? -1 : 1)) { liq += f.valor; unid += f.valor / preco(f.data); }
  return { liquidez: liq, no_indice: unid * indice[indice.length - 1].c };
}
