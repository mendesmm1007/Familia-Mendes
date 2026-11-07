// Desempenho da carteira XTB (aba Investimentos > Carteira): rentabilidade ponderada no tempo, XIRR,
// risco, benchmarks (MSCI World e S&P 500) e exposicao por transparencia (o que esta dentro dos ETF).
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { obterFechosDiarios, yahooSymbol } from '../../_shared/market_data.ts';
import { calcular, eOferta, type Mov, type Serie } from '../../_shared/desempenho.ts';
import { PERFIL_ATIVO } from './analise.ts';
import { EMPRESA, techDoActivo } from '../../_shared/transparencia.ts';
import { pesosEtfActuais } from '../../_shared/transparencia_viva.ts';
import { beta, custoLiquidez, fechosMensais } from '../../_shared/risco.ts';
import { lerParametros } from '../../_shared/parametros.ts';

const BENCH: Record<string, { nome: string; yahoo: string }> = {
  msci_world: { nome: 'MSCI World', yahoo: 'EUNL.DE' },
  sp500: { nome: 'S&P 500', yahoo: 'SXR8.DE' },
};

interface Ativo { id: number; ticker: string; nome: string; moeda: string; yahoo_ticker: string | null }

export async function desempenho(): Promise<Response> {
  const hoje = hojeISO();
  const [ativos, tis, deps, saldos, [pl], fluxosLiq, P] = await Promise.all([
    sql<Ativo[]>`SELECT id, ticker, nome, moeda, yahoo_ticker FROM ativos`,
    sql<{ ativo_id: number; data: string; tipo: string; quantidade: number; preco_unitario: number }[]>`
      SELECT ativo_id, to_char(data, 'YYYY-MM-DD') AS data, tipo, quantidade, preco_unitario FROM transacoes_investimento
      WHERE tipo IN ('compra', 'venda') ORDER BY data`,
    sql<{ data: string; valor: number }[]>`
      SELECT to_char(data, 'YYYY-MM-DD') AS data, valor FROM movimentos_corretora WHERE tipo IN ('deposito', 'levantamento') ORDER BY data`,
    sql<{ moeda: string; saldo: number }[]>`SELECT moeda, saldo FROM saldos_corretora WHERE corretora = 'xtb'`,
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`,
    sql<{ data: string; valor: number; moeda: string }[]>`
      SELECT to_char(data, 'YYYY-MM-DD') AS data, valor::float AS valor, moeda FROM movimentos_corretora
      WHERE tipo IN ('deposito', 'levantamento', 'compra', 'venda') ORDER BY data`,
    lerParametros(),
  ]);
  const porId = new Map(ativos.map((a) => [a.id, a]));
  const usados = [...new Set(tis.map((t) => t.ativo_id))].map((id) => porId.get(id)).filter((a): a is Ativo => !!a);
  const [eurusd, ...series] = await Promise.all([
    obterFechosDiarios('EURUSD=X'),
    ...usados.map((a) => obterFechosDiarios(yahooSymbol(a.ticker, a.yahoo_ticker))),
    ...Object.values(BENCH).map((b) => obterFechosDiarios(b.yahoo)),
  ]);
  const precos: Record<string, Serie> = {};
  usados.forEach((a, i) => { precos[a.ticker] = series[i]; });
  const bench: Record<string, Serie> = {};
  Object.keys(BENCH).forEach((k, i) => { bench[k] = series[usados.length + i]; });
  const ultFx = eurusd.length ? eurusd[eurusd.length - 1].c : 1;
  const liquidez = saldos.reduce((s, x) => s + (x.moeda === 'USD' ? x.saldo / ultFx : x.saldo), 0);

  const movs: Mov[] = tis.map((t) => {
    const a = porId.get(t.ativo_id)!;
    return { ticker: a.ticker, data: t.data, tipo: t.tipo as 'compra' | 'venda', qtd: Number(t.quantidade), preco: Number(t.preco_unitario), usd: a.moeda === 'USD' };
  });
  const r = calcular({ movs, precos, eurusd, bench, depositos: deps.map((d) => ({ data: d.data, valor: Number(d.valor) })), liquidez, hoje });
  if (!r) return json({ vazio: true });

  // Blocos do plano e exposicao por transparencia, a valor de hoje.
  let plano = null;
  try { plano = JSON.parse(pl?.payload_json ?? 'null'); } catch { /* sem plano */ }
  const aportes: string[] = plano?.alocacao?.nucleo_aportes ?? ['SXR8.DE'];
  const qtd = new Map<string, number>();
  for (const m of movs) qtd.set(m.ticker, (qtd.get(m.ticker) ?? 0) + (m.tipo === 'compra' ? m.qtd : -m.qtd));
  const oferta = new Set(movs.filter(eOferta).map((m) => m.ticker));
  const pos = usados.map((a) => {
    const s = precos[a.ticker], p = s?.length ? s[s.length - 1].c : 0;
    const q = qtd.get(a.ticker) ?? 0;
    const valor = q * (a.moeda === 'USD' ? p / ultFx : p);
    const grupo = oferta.has(a.ticker) ? 'oferta' : PERFIL_ATIVO[a.ticker]?.grupo ?? 'individual';
    return { ticker: a.ticker, nome: a.nome, valor, grupo, aportes: aportes.includes(a.ticker) };
  }).filter((x) => x.valor > 0.01);
  const total = pos.reduce((s, x) => s + x.valor, 0);
  const { pesos: PESOS_ETF } = await pesosEtfActuais();
  const expo: Record<string, { directa: number; total: number }> = {};
  for (const x of pos) {
    const w = x.valor / total * 100;
    const emp = EMPRESA[x.ticker];
    if (emp) { (expo[emp] ??= { directa: 0, total: 0 }); expo[emp].directa += w; expo[emp].total += w; }
    for (const [e, pct] of Object.entries(PESOS_ETF[x.ticker] ?? {})) { (expo[e] ??= { directa: 0, total: 0 }); expo[e].total += w * pct / 100; }
  }
  const blocos: Record<string, number> = {};
  for (const x of pos) blocos[x.grupo] = (blocos[x.grupo] ?? 0) + x.valor / total * 100;
  const al = plano?.alocacao ?? {};
  const tech = pos.reduce((t, x) => t + x.valor / total * (x.grupo === 'oferta' ? 0 : techDoActivo(x.ticker, PERFIL_ATIVO[x.ticker])), 0);
  const temas = Object.values(al.temas ?? {}).map((t) => {
    const tt = t as { nome: string; ativos: string[] };
    return { nome: tt.nome, valor: Math.round(pos.filter((x) => tt.ativos.includes(x.ticker)).reduce((s, x) => s + x.valor, 0) / total * 1000) / 10, max: al.max_por_tema_pct ?? null };
  });
  const r1 = (n: number | null) => n == null ? null : Math.round(n * 1000) / 10;
  const r2 = (n: number) => Math.round(n * 100) / 100;

  // Teste de stress: beta mensal (3 anos, em EUR) de cada posicao face ao S&P 500 (SXR8).
  const choque = P.stress_queda_sp ?? 0.3;
  const spM = fechosMensais(bench.sp500 ?? []);
  const betas = pos.map((x) => {
    const a = usados.find((u) => u.ticker === x.ticker)!;
    const b = beta(fechosMensais(precos[x.ticker] ?? [], a.moeda === 'USD' ? eurusd : undefined), spM);
    return { ticker: x.ticker, peso: x.valor / total, beta: b.beta, meses: b.meses };
  });
  const betaCart = betas.reduce((s, b) => s + b.peso * (b.beta ?? 1), 0);
  const tolerada = plano?.perfil?.queda_maxima_tolerada_pct ?? null;
  const stress = {
    choque: r1(choque), beta: Math.round(betaCart * 100) / 100,
    queda_activos: r1(betaCart * choque), perda_eur: r2(total * betaCart * choque),
    queda_com_liquidez: r1(total * betaCart * choque / (total + liquidez)), tolerada,
    sem_historia: betas.filter((b) => b.beta == null).map((b) => b.ticker),
    posicoes: betas.map((b) => ({ ticker: b.ticker, peso: r1(b.peso), beta: b.beta == null ? null : Math.round(b.beta * 100) / 100, meses: b.meses })).sort((a, b) => (b.beta ?? 0) - (a.beta ?? 0)),
  };

  // Satelite (accoes individuais) face ao mesmo dinheiro no SXR8, nas mesmas datas.
  const ind = new Set(pos.filter((x) => x.grupo === 'individual').map((x) => x.ticker));
  const movInd = movs.filter((m) => (PERFIL_ATIVO[m.ticker]?.grupo ?? 'individual') === 'individual' && !oferta.has(m.ticker));
  const rs = movInd.length ? calcular({ movs: movInd, precos, eurusd, bench: { sp500: bench.sp500 }, depositos: [], liquidez: 0, hoje }) : null;
  const satelite = rs ? {
    inicio: rs.inicio, anos: Math.round(rs.anos_decorridos * 100) / 100, posicoes: [...ind],
    valor: r2(rs.meses[rs.meses.length - 1].valor), se_fosse_sxr8: r2(rs.se_fosse.sp500.activos),
    twr_total: r1(rs.twr_total), twr_anual: r1(rs.twr_anual), sxr8_anual: r1(rs.bench_anual.sp500 ?? null),
  } : null;

  // Liquidez parada: depositos - compras + vendas, face ao mesmo dinheiro no SXR8 nas mesmas datas.
  const fxDia = (d: string) => { let v = eurusd.length ? eurusd[0].c : 1; for (const x of eurusd) { if (x.d > d) break; v = x.c; } return v; };
  const cl = custoLiquidez(fluxosLiq.map((f) => ({ data: f.data, valor: f.moeda === 'USD' ? f.valor / fxDia(f.data) : f.valor })), bench.sp500 ?? []);
  const liquidez_parada = cl ? { reconstruida: r2(cl.liquidez), saldo_actual: r2(liquidez), no_sxr8: r2(cl.no_indice), diferenca: r2(cl.no_indice - cl.liquidez) } : null;

  return json({
    data: hoje, inicio: r.inicio, anos_decorridos: Math.round(r.anos_decorridos * 100) / 100,
    benchmarks: Object.fromEntries(Object.entries(BENCH).map(([k, b]) => [k, b.nome])),
    resumo: {
      twr_anual: r1(r.twr_anual), twr_total: r1(r.twr_total), xirr: r1(r.xirr),
      bench_anual: Object.fromEntries(Object.entries(r.bench_anual).map(([k, v]) => [k, r1(v)])),
      volatilidade: r1(r.volatilidade), bench_vol: Object.fromEntries(Object.entries(r.bench_vol).map(([k, v]) => [k, r1(v)])),
      queda_maxima: r1(r.queda_maxima), queda_mes: r.queda_mes, sharpe: r.sharpe == null ? null : Math.round(r.sharpe * 100) / 100, rf: r.rf * 100,
      bench_sharpe: Object.fromEntries(Object.keys(BENCH).map((k) => [k, r.bench_vol[k] && r.bench_anual[k] != null ? Math.round((r.bench_anual[k]! - r.rf) / r.bench_vol[k]! * 100) / 100 : null])),
      meses_positivos: r.meses_positivos, meses_contados: r.meses_contados,
      melhor: r.melhor && { mes: r.melhor.mes, r: r1(r.melhor.r) }, pior: r.pior && { mes: r.pior.mes, r: r1(r.pior.r) },
      depositos_liquidos: r2(r.depositos_liquidos), valor_com_liquidez: r2(r.valor_com_liquidez), liquidez: r2(liquidez),
      se_fosse: Object.fromEntries(Object.entries(r.se_fosse).map(([k, v]) => [k, { activos: r2(v.activos), com_liquidez: r2(v.com_liquidez) }])),
    },
    anos: Object.entries(r.anos).map(([ano, a]) => ({ ano, meses: a.meses, r: r1(a.r), ganho: r2(a.ganho), bench: Object.fromEntries(Object.entries(a.bench).map(([k, v]) => [k, r1(v)])) })),
    meses: r.meses.map((m) => ({ mes: m.mes, parcial: m.parcial, valor: r2(m.valor), investido: r2(m.investido), ganho: r2(m.ganho), r: r1(m.r), bench: Object.fromEntries(Object.entries(m.bench).map(([k, v]) => [k, { r: r1(v.r), valor: r2(v.valor) }])) })),
    composicao: { blocos: Object.fromEntries(Object.entries(blocos).map(([k, v]) => [k, r1(v / 100)])), posicoes: pos.map((x) => ({ ticker: x.ticker, grupo: x.grupo, aportes: x.aportes, peso: r1(x.valor / total) })) },
    plano_limites: { tecnologia: Math.round(tech * 1000) / 10, tecnologia_max: al.tecnologia_max_pct ?? null, temas, empresa_max: al.max_por_empresa_pct ?? null },
    stress, satelite, liquidez_parada,
    transparencia: Object.entries(expo).map(([empresa, v]) => ({ empresa, directa: r1(v.directa / 100), total: r1(v.total / 100) })).sort((a, b) => (b.total ?? 0) - (a.total ?? 0)),
  });
}
