// O custo de sair do mercado (aprovado a 2026-11-23): os mesmos aportes no SXR8 em 5 comportamentos.
// banco (poder de compra), investir sempre, pior dia de cada ano, vender em panico e voltar 12 meses depois,
// e falhar os 10 melhores dias. Funcoes puras; serie em EUR (fechos diarios), fluxos em EUR.
export type Serie = { d: string; c: number }[];
export type Fluxo = { data: string; valor: number };

export interface Opcoes { inflacao: number; queda_panico: number; meses_fora: number; melhores_dias: number }
export interface Cenario { chave: string; nome: string; valor: number; investido: number; serie: { d: string; v: number }[]; nota?: string }

const anos = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86400e3);
const somaMeses = (d: string, m: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + m); return x.toISOString().slice(0, 10); };

// Fluxos agrupados no primeiro dia de negociacao igual ou posterior a data.
function porDia(s: Serie, fluxos: Fluxo[]): number[] {
  const out = new Array(s.length).fill(0);
  let j = 0;
  for (const f of [...fluxos].sort((a, b) => a.data.localeCompare(b.data))) {
    while (j < s.length && s[j].d < f.data) j++;
    if (j < s.length) out[j] += f.valor;
  }
  return out;
}

function mensal(s: Serie, v: number[]): { d: string; v: number }[] {
  const out: { d: string; v: number }[] = [];
  for (let i = 0; i < s.length; i++) if (i === s.length - 1 || s[i + 1].d.slice(0, 7) !== s[i].d.slice(0, 7)) out.push({ d: s[i].d.slice(0, 7), v: Math.round(v[i]) });
  return out;
}

export function simular(s: Serie, fluxos: Fluxo[], o: Opcoes): { cenarios: Cenario[]; melhores: { d: string; r: number }[]; panico: { saida: string; volta: string }[] } | null {
  const f = porDia(s, fluxos.filter((x) => x.valor > 0));
  const ini = f.findIndex((x) => x > 0);
  if (ini < 0 || s.length - ini < 2) return null;
  const S = s.slice(ini), F = f.slice(ini), n = S.length, fim = S[n - 1].d;
  const investido = F.reduce((a, b) => a + b, 0);
  const acum = (g: (i: number, ant: number) => number) => { const v: number[] = []; let x = 0; for (let i = 0; i < n; i++) { x = g(i, x); v.push(x); } return v; };

  // 1. Banco: o dinheiro parado, em euros de hoje.
  const real = F.reduce((a, v, i) => a + v / Math.pow(1 + o.inflacao, anos(S[i].d, fim)), 0);
  let nominal = 0;
  const vBanco = acum((i) => (nominal += F[i]));

  // 2. Investir sempre e nunca vender.
  let u = 0;
  const vSempre = acum((i) => { u += F[i] / S[i].c; return u * S[i].c; });

  // 3. Pior dia: o dinheiro de cada ano entra todo no fecho mais alto desse ano.
  const maxAno = new Map<string, number>();
  for (const p of S) maxAno.set(p.d.slice(0, 4), Math.max(maxAno.get(p.d.slice(0, 4)) ?? 0, p.c));
  const porAno = new Map<string, number>();
  F.forEach((v, i) => porAno.set(S[i].d.slice(0, 4), (porAno.get(S[i].d.slice(0, 4)) ?? 0) + v));
  let u3 = 0, anoAnt = '';
  const vPior = acum((i) => {
    const a = S[i].d.slice(0, 4);
    if (a !== anoAnt) { u3 += (porAno.get(a) ?? 0) / (maxAno.get(a) as number); anoAnt = a; }
    return u3 * S[i].c;
  });

  // 4. Panico: vende tudo quando a carteira cai `queda_panico` desde o maximo e so volta `meses_fora` meses depois.
  let u4 = 0, cash = 0, pico = 0, volta: string | null = null;
  const saidas: { saida: string; volta: string }[] = [];
  const vPanico = acum((i) => {
    const d = S[i].d;
    if (volta && d >= volta) { u4 = cash / S[i].c; cash = 0; volta = null; pico = 0; }
    if (volta) cash += F[i]; else u4 += F[i] / S[i].c;
    const v = u4 * S[i].c + cash;
    if (!volta) {
      // O maximo e medido no preco (nao no valor, que sobe com os aportes).
      pico = Math.max(pico, S[i].c);
      if (u4 > 0 && S[i].c <= pico * (1 - o.queda_panico)) { cash += u4 * S[i].c; u4 = 0; volta = somaMeses(d, o.meses_fora); saidas.push({ saida: d, volta }); }
    }
    return v;
  });

  // 5. Fora nos N melhores dias do periodo: nesses dias a rentabilidade e zero.
  const r = S.map((p, i) => i ? p.c / S[i - 1].c - 1 : 0);
  const melhores = r.map((x, i) => ({ i, x })).sort((a, b) => b.x - a.x).slice(0, o.melhores_dias);
  const fora = new Set(melhores.map((m) => m.i));
  const vSem = acum((i, x) => x * (1 + (fora.has(i) ? 0 : r[i])) + F[i]);

  const c = (chave: string, nome: string, v: number[], nota?: string): Cenario => ({ chave, nome, valor: v[n - 1], investido, serie: mensal(S, v), nota });
  return {
    cenarios: [
      c('banco', 'Deixar no banco', vBanco, 'em euros de hoje, com ' + (o.inflacao * 100).toFixed(1).replace('.', ',') + '% de inflação ao ano'),
      c('sempre', 'Investir sempre e nunca vender', vSempre),
      c('pior', 'Pior dia de cada ano', vPior, 'o dinheiro de cada ano entra todo no fecho mais alto desse ano'),
      c('panico', 'Vender em pânico', vPanico, `vende tudo a ${Math.round(o.queda_panico * 100)}% do máximo e volta ${o.meses_fora} meses depois`),
      c('sem_melhores', `Falhar os ${o.melhores_dias} melhores dias`, vSem),
    ].map((x) => x.chave === 'banco' ? { ...x, valor: real } : x),
    melhores: melhores.map((m) => ({ d: S[m.i].d, r: m.x })).sort((a, b) => a.d.localeCompare(b.d)),
    panico: saidas,
  };
}

export function aportesMensais(desde: string, ate: string, valor: number): Fluxo[] {
  const out: Fluxo[] = [];
  for (let d = desde; d <= ate; d = somaMeses(d, 1)) out.push({ data: d, valor });
  return out;
}
