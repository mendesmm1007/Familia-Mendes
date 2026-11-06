// Pesquisa: cartao "Esta semana" (montado com os dados da app + a leitura semanal da rotina) e mapa de calor.
// Sem recomendacoes de compra ou venda: so factos e o que mudou.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterVariacaoPeriodos } from '../../_shared/market_data.ts';
import { grupoDe } from '../../_shared/grupos_sector.ts';
import { tickerRadar } from '../../_shared/transparencia.ts';
import { precos as precosXtb } from './investimentos.ts';

// deno-lint-ignore no-explicit-any
type J = any;
const dia = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);

async function carteiraXtb(): Promise<{ ticker: string; radar: string; nome: string; valor: number }[]> {
  const x: J = await precosXtb().then((r) => r.json()).catch(() => null);
  return (x?.ativos ?? []).filter((a: J) => (a.valor_atual_eur ?? 0) > 0.01)
    .map((a: J) => ({ ticker: a.ticker, radar: tickerRadar(a.ticker), nome: a.nome, valor: a.valor_atual_eur }));
}

export async function semana(): Promise<Response> {
  const hoje = dia(0), desde = dia(-7), ate = dia(7);
  const [cart, radarR, fichas, estados, ctxR, hist] = await Promise.all([
    carteiraXtb(),
    sql<{ ficha: { ticker: string; nome: string } }[]>`SELECT ficha FROM radar_empresas`,
    sql<{ ticker: string }[]>`SELECT ticker FROM acoes_observacao`.catch(() => []),
    sql<{ ticker: string; dados: J }[]>`SELECT ticker, dados FROM resultados_estado`.catch(() => []),
    sql<{ chave: string; dados: J }[]>`SELECT chave, dados FROM contexto_dados WHERE chave IN ('empresas', 'gestores', 'semanal')`.catch(() => []),
    sql<{ ticker: string; data: Date; score: number | null; categoria: string | null }[]>`
      SELECT ticker, data, score, categoria FROM pesquisa_historico WHERE data >= ${dia(-21)} ORDER BY ticker, data`.catch(() => []),
  ]);
  const nome = new Map(radarR.map((r) => [r.ficha.ticker, r.ficha.nome]));
  const tenho = new Set(cart.map((c) => c.radar).filter((t) => nome.has(t)));
  const acomp = new Set(fichas.map((f) => f.ticker));
  const marca = (t: string) => tenho.has(t) ? 'tenho' : acomp.has(t) ? 'acompanho' : null;
  const ctx = Object.fromEntries(ctxR.map((r) => [r.chave, r.dados]));
  const E: J = ctx.empresas?.empresas ?? {};

  // Resultados divulgados nos ultimos 7 dias e proximos 7 dias.
  const divulgados: J[] = [], proximos: J[] = [];
  for (const e of estados) {
    const c = e.dados?.calendario, t = e.ticker;
    if (!nome.has(t)) continue;
    if (c?.ultima_divulgacao && c.ultima_divulgacao >= desde) {
      const h = (c.historico_eps ?? []).filter((x: J) => x.eps_real != null).pop();
      divulgados.push({ ticker: t, nome: nome.get(t), data: c.ultima_divulgacao, marca: marca(t),
        surpresa_eps: h && h.eps_est ? (h.eps_real - h.eps_est) / Math.abs(h.eps_est) : null });
    }
    if (c?.proxima?.data && c.proxima.data >= hoje && c.proxima.data <= ate) proximos.push({ data: c.proxima.data, tipo: 'resultados', titulo: 'Resultados ' + nome.get(t), ticker: t, marca: marca(t), estimada: c.proxima.estimada });
  }
  for (const m of ctx.empresas?.macro ?? []) if (m.data >= hoje && m.data <= ate) proximos.push({ data: m.data, tipo: 'macro', titulo: m.titulo });

  // Mudancas de categoria de preco ou de qualidade (ultima leitura face a de ha uma semana ou mais).
  type H = { ticker: string; data: Date; score: number | null; categoria: string | null };
  const porT = new Map<string, H[]>();
  for (const r of hist) porT.set(r.ticker, [...(porT.get(r.ticker) ?? []), r]);
  const mudancas: J[] = [];
  for (const [t, L] of porT) {
    const ult = L[L.length - 1], ant = [...L].reverse().find((r) => new Date(r.data).toISOString().slice(0, 10) <= desde);
    if (!ant || !nome.has(t)) continue;
    const dq = ult.score != null && ant.score != null ? ult.score - ant.score : 0;
    if (ult.categoria !== ant.categoria || Math.abs(dq) >= 3) mudancas.push({ ticker: t, nome: nome.get(t), marca: marca(t), de: ant.categoria, para: ult.categoria, score_de: ant.score, score_para: ult.score });
  }

  // Gestores e insiders nas empresas que tens ou acompanhas.
  const gestores: J[] = [];
  for (const g of ctx.gestores?.gestores ?? []) for (const m of g.movimentos ?? []) {
    if ((tenho.has(m.ticker) || acomp.has(m.ticker)) && ['reforcou', 'nova', 'reduziu', 'saiu'].includes(m.movimento)) gestores.push({ gestor: g.nome, ticker: m.ticker, movimento: m.movimento, data: g.data_dados, marca: marca(m.ticker) });
  }
  const insiders: J[] = [];
  for (const t of [...tenho, ...acomp]) { const I = E[t]?.insiders; if (I?.compras?.n > 0) insiders.push({ ticker: t, compras: I.compras, leitura: I.leitura ?? null, marca: marca(t) }); }

  const ord = (a: J, b: J) => (a.marca === 'tenho' ? 0 : a.marca ? 1 : 2) - (b.marca === 'tenho' ? 0 : b.marca ? 1 : 2);
  return json({
    desde, ate, leitura: ctx.semanal ?? null,
    divulgados: divulgados.sort(ord), proximos: proximos.sort((a, b) => a.data < b.data ? -1 : 1),
    mudancas: mudancas.sort(ord), gestores: gestores.sort(ord), insiders,
  });
}

// Mapa de calor: universo e posicoes, variacao a 1 semana, 1 mes, 3 meses e 12 meses (sem vista intradiaria).
export async function mapa(): Promise<Response> {
  const [cart, radarR, ativos] = await Promise.all([
    carteiraXtb(),
    sql<{ ficha: { ticker: string; nome: string; yahoo?: string } }[]>`SELECT ficha FROM radar_empresas`,
    sql<{ ticker: string; yahoo_ticker: string | null }[]>`SELECT ticker, yahoo_ticker FROM ativos`,
  ]);
  const total = cart.reduce((s, c) => s + c.valor, 0) || 1;
  const radar = radarR.map((r) => r.ficha);
  const noUniverso = new Set(radar.map((r) => r.ticker));
  const yh = new Map(ativos.map((a) => [a.ticker, a.yahoo_ticker]));
  const itens = [
    ...radar.map((r) => ({ id: r.ticker, ticker: r.ticker, yahoo: r.yahoo ?? r.ticker, nome: r.nome, grupo: grupoDe(r.ticker), peso: (cart.find((c) => c.radar === r.ticker)?.valor ?? 0) / total * 100 })),
    ...cart.filter((c) => !noUniverso.has(c.radar)).map((c) => ({ id: c.ticker, ticker: c.ticker, yahoo: yh.get(c.ticker) ?? null, nome: c.nome, grupo: 'ETF e outras posições', peso: c.valor / total * 100 })),
  ];
  const v = await obterVariacaoPeriodos(itens.map((i) => ({ ticker: i.id, yahoo_ticker: i.yahoo })));
  return json({
    periodos: { '1w': '1 semana', '1m': '1 mês', '3m': '3 meses', '1y': '12 meses' },
    itens: itens.map((i) => ({ ticker: i.ticker, nome: i.nome, grupo: i.grupo, peso: Math.round(i.peso * 10) / 10, var: v[i.id] ?? {} })),
  });
}
