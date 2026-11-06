// Investimentos (carteira XTB) — porto de api.py (ativos/carteira/transacoes/precos).
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroSeguinte } from '../../_shared/periodo.ts';
import { obterFechosMensais, obterPrecos, obterTaxaCambio, obterVariacaoPeriodos, yahooSymbol } from '../../_shared/market_data.ts';

interface Ativo { id: number; ticker: string; nome: string; tipo: string; moeda: string; yahoo_ticker: string | null }
interface TI { ativo_id: number; data: Date; tipo: string; quantidade: number; preco_unitario: number; moeda: string; comissao: number }
interface PrecoLinha {
  ticker: string; nome: string; tipo: string; moeda: string;
  quantidade: number; preco_medio: number; preco_fecho: number; data_fecho: string;
  valor_investido: number; valor_atual: number; lucro_total: number; lucro_total_pct: number;
  lucro_total_eur: number; var_ultimo_dia_pct: number; lucro_ultimo_dia: number; lucro_ultimo_dia_eur: number;
  valor_atual_eur: number; valor_investido_eur: number;
  var_1w: number | null; var_1m: number | null; var_3m: number | null; var_1y: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

// Posição acumulada (qty/custo) a partir das transacções ordenadas.
function posicao(trans: TI[]): { qty: number; custo: number } {
  let qty = 0, custo = 0;
  for (const t of trans) {
    if (t.tipo === 'compra') { custo += t.quantidade * t.preco_unitario + (t.comissao || 0); qty += t.quantidade; }
    else if (t.tipo === 'venda') { if (qty > 0) custo -= t.quantidade * (custo / qty); qty -= t.quantidade; }
  }
  return { qty, custo };
}

export async function ativos(): Promise<Response> {
  const a = await sql<Ativo[]>`SELECT id, ticker, nome, tipo, moeda, yahoo_ticker FROM ativos WHERE ativo = true ORDER BY ticker`;
  return json(a.map((x) => ({ id: x.id, ticker: x.ticker, nome: x.nome, tipo: x.tipo, moeda: x.moeda, yahoo_ticker: x.yahoo_ticker, ativo: true })));
}

export async function carteira(): Promise<Response> {
  const ativosL = await sql<Ativo[]>`SELECT * FROM ativos WHERE ativo = true`;
  const todasTi = await sql<TI[]>`SELECT * FROM transacoes_investimento ORDER BY data`;
  const resultado = [];
  for (const a of ativosL) {
    const trans = todasTi.filter((t) => t.ativo_id === a.id);
    if (!trans.length) continue;
    const { qty, custo } = posicao(trans);
    if (qty <= 0.0001) continue;
    resultado.push({
      id: a.id, ticker: a.ticker, nome: a.nome, tipo: a.tipo, moeda: a.moeda,
      quantidade: r6(qty), preco_medio: r4(qty > 0 ? custo / qty : 0),
      valor_investido: r2(custo), num_transacoes: trans.length,
    });
  }
  return json({ ativos: resultado, total_investido: r2(resultado.reduce((s, r) => s + r.valor_investido, 0)), num_ativos: resultado.length });
}

export async function transacoesInvestimento(url: URL): Promise<Response> {
  const ticker = url.searchParams.get('ticker');
  const tipo = url.searchParams.get('tipo');
  let rows: (TI & { id: number; ticker: string })[] = await sql<(TI & { id: number; ticker: string })[]>`
    SELECT ti.*, a.ticker FROM transacoes_investimento ti JOIN ativos a ON a.id = ti.ativo_id ORDER BY ti.data DESC`;
  if (ticker) rows = rows.filter((t) => t.ticker === ticker);
  if (tipo) rows = rows.filter((t) => t.tipo === tipo);
  const page = parseInt(url.searchParams.get('page') ?? '1');
  const perPage = parseInt(url.searchParams.get('per_page') ?? '25');
  const total = rows.length;
  const slice = rows.slice((page - 1) * perPage, page * perPage);
  return json({
    transacoes: slice.map((t) => ({
      id: t.id, ativo_id: t.ativo_id, ticker: t.ticker, data: new Date(t.data).toISOString().slice(0, 10),
      tipo: t.tipo, quantidade: t.quantidade, preco_unitario: t.preco_unitario, moeda: t.moeda, comissao: t.comissao,
    })),
    total, pages: Math.max(1, Math.ceil(total / perPage)), page,
  });
}

// Valor de mercado da carteira (EUR) reconstruído mês a mês desde a 1ª compra.
// Histórico via fechos mensais do Yahoo; cash não é incluído (sem histórico de saldo).
function ultimoConhecido(map: Record<string, number>, mes: string): number | null {
  if (map[mes] != null) return map[mes];
  let best: string | null = null;
  for (const k of Object.keys(map)) if (k <= mes && (best === null || k > best)) best = k;
  return best ? map[best] : null;
}

export async function evolucao(): Promise<Response> {
  const ativosL = await sql<Ativo[]>`SELECT * FROM ativos WHERE ativo = true`;
  const todasTi = await sql<TI[]>`SELECT * FROM transacoes_investimento ORDER BY data`;
  if (!todasTi.length) return json({ serie: [], moeda: 'EUR' });

  let minTs = new Date(todasTi[0].data).getTime();
  for (const t of todasTi) { const ms = new Date(t.data).getTime(); if (ms < minTs) minTs = ms; }
  const minIso = new Date(minTs).toISOString().slice(0, 10);

  const meses: string[] = [];
  let cursorMes = mesFinanceiroRotulo(minIso);
  const ultimoMes = mesFinanceiroRotulo(hojeISO());
  while (true) {
    meses.push(cursorMes);
    if (cursorMes === ultimoMes) break;
    cursorMes = mesFinanceiroSeguinte(cursorMes);
  }

  const fechos: Record<string, Record<string, number>> = {};
  await Promise.all(ativosL.map(async (a) => {
    fechos[a.ticker] = await obterFechosMensais(yahooSymbol(a.ticker, a.yahoo_ticker));
  }));
  const eurusdMensal = await obterFechosMensais('EURUSD=X');

  const serie = meses.map((mes) => {
    const [, fimMesExcl] = mesFinanceiroBounds(mes);
    const fimMesTs = new Date(fimMesExcl + 'T00:00:00Z').getTime();
    const eurusd = ultimoConhecido(eurusdMensal, mes) ?? 0;
    let valorMercado = 0, investido = 0;
    for (const a of ativosL) {
      const trans = todasTi.filter((t) => t.ativo_id === a.id && new Date(t.data).getTime() < fimMesTs);
      if (!trans.length) continue;
      const { qty, custo } = posicao(trans);
      if (qty <= 0.0001) continue;
      const preco = ultimoConhecido(fechos[a.ticker] || {}, mes);
      if (preco == null) continue;
      let val = qty * preco, cst = custo;
      if (a.moeda === 'USD' && eurusd > 0) { val /= eurusd; cst /= eurusd; }
      valorMercado += val; investido += cst;
    }
    return { mes, valor_mercado: r2(valorMercado), investido: r2(investido) };
  });

  return json({ serie, moeda: 'EUR' });
}

export async function precos(): Promise<Response> {
  const ativosL = await sql<Ativo[]>`SELECT * FROM ativos WHERE ativo = true`;
  const todasTi = await sql<TI[]>`SELECT * FROM transacoes_investimento ORDER BY data`;
  const tickers = ativosL.map((a) => ({ ticker: a.ticker, yahoo_ticker: a.yahoo_ticker }));
  const [precosMap, eurusd, variacoes] = await Promise.all([obterPrecos(tickers), obterTaxaCambio(), obterVariacaoPeriodos(tickers)]);

  // Estado por regiao (bolsas europeias e americanas abrem a horas diferentes):
  // fica o "mais aberto" de cada uma. estado_mercado = o mais aberto no geral.
  const rank: Record<string, number> = { REGULAR: 3, PRE: 2, PREPRE: 2, POST: 2, POSTPOST: 2, CLOSED: 0 };
  const mercados: Record<string, string> = {};
  for (const p of Object.values(precosMap)) {
    if ((rank[p.estado_mercado] ?? 0) >= (rank[mercados[p.regiao]] ?? -1)) mercados[p.regiao] = p.estado_mercado;
  }
  const estadoMercado = Object.values(mercados).sort((a, b) => (rank[b] ?? 0) - (rank[a] ?? 0))[0] ?? 'CLOSED';
  const mercadoAberto = estadoMercado === 'REGULAR';

  const resultado: PrecoLinha[] = [];
  for (const a of ativosL) {
    const trans = todasTi.filter((t) => t.ativo_id === a.id);
    const { qty, custo } = posicao(trans);
    if (qty <= 0.0001) continue;
    const pm = custo / qty;
    const pi = precosMap[a.ticker];
    const precoFecho = pi?.preco ?? 0;
    const varDiaPct = pi?.variacao_dia_pct ?? 0;
    const varDiaVal = pi?.variacao_dia_val ?? 0;
    const valorAtual = qty * precoFecho;
    const lucroTotal = valorAtual - custo;
    const lucroUltimoDia = qty * varDiaVal;
    const vp = variacoes[a.ticker] ?? {};
    const usd = a.moeda === 'USD' && eurusd > 0;
    resultado.push({
      ticker: a.ticker, nome: a.nome, tipo: a.tipo, moeda: a.moeda,
      quantidade: r6(qty), preco_medio: r4(pm), preco_fecho: r4(precoFecho), data_fecho: pi?.data_fecho ?? '',
      valor_investido: r2(custo), valor_atual: r2(valorAtual),
      lucro_total: r2(lucroTotal), lucro_total_pct: r2(custo > 0 ? lucroTotal / custo * 100 : 0),
      lucro_total_eur: r2(usd ? lucroTotal / eurusd : lucroTotal),
      var_ultimo_dia_pct: r2(varDiaPct), lucro_ultimo_dia: r2(lucroUltimoDia),
      lucro_ultimo_dia_eur: r2(usd ? lucroUltimoDia / eurusd : lucroUltimoDia),
      valor_atual_eur: r2(usd ? valorAtual / eurusd : valorAtual),
      valor_investido_eur: r2(usd ? custo / eurusd : custo),
      var_1w: vp['1w'] ?? null, var_1m: vp['1m'] ?? null, var_3m: vp['3m'] ?? null, var_1y: vp['1y'] ?? null,
    });
  }

  const eurA = resultado.filter((r) => r.moeda === 'EUR'), usdA = resultado.filter((r) => r.moeda === 'USD');
  const somar = (arr: PrecoLinha[], k: 'valor_atual' | 'valor_investido' | 'lucro_total') => arr.reduce((s, r) => s + r[k], 0);
  // Caixa dentro do Plano de Investimento da XTB (transferido e ainda nao investido): a XTB nao o
  // mostra nos fundos livres, por isso conta como posicao EUR e sai da liquidez.
  const [pl] = await sql<{ v: number }[]>`
    SELECT coalesce(sum(valor), 0)::float8 AS v FROM movimentos_corretora WHERE corretora = 'xtb' AND moeda = 'EUR' AND produto = 'plano'`.catch(() => [{ v: 0 }]);
  const caixaPlano = r2(Math.max(0, Number(pl?.v ?? 0)));
  const totaisEur = { valor_atual: r2(somar(eurA, 'valor_atual') + caixaPlano), valor_investido: r2(somar(eurA, 'valor_investido') + caixaPlano), lucro_total: r2(somar(eurA, 'lucro_total')) } as Record<string, number>;
  totaisEur.lucro_total_pct = r2(totaisEur.valor_investido > 0 ? totaisEur.lucro_total / totaisEur.valor_investido * 100 : 0);
  const totaisUsd = { valor_atual: r2(somar(usdA, 'valor_atual')), valor_investido: r2(somar(usdA, 'valor_investido')), lucro_total: r2(somar(usdA, 'lucro_total')) } as Record<string, number>;
  totaisUsd.lucro_total_pct = r2(totaisUsd.valor_investido > 0 ? totaisUsd.lucro_total / totaisUsd.valor_investido * 100 : 0);
  totaisUsd.valor_atual_eur = r2(eurusd > 0 ? totaisUsd.valor_atual / eurusd : 0);
  totaisUsd.valor_investido_eur = r2(eurusd > 0 ? totaisUsd.valor_investido / eurusd : 0);
  totaisUsd.lucro_total_eur = r2(eurusd > 0 ? totaisUsd.lucro_total / eurusd : 0);

  const totalValorAtual = totaisEur.valor_atual + totaisUsd.valor_atual_eur;
  const totalInvestido = totaisEur.valor_investido + totaisUsd.valor_investido_eur;
  const totalLucro = totalValorAtual - totalInvestido;
  const totalLucroUltimoDia = resultado.reduce((s, r) => s + r.lucro_ultimo_dia_eur, 0);

  // CAGR ponderado por capital × tempo
  const hoje = new Date(hojeISO() + 'T00:00:00Z').getTime();
  let pesoCapAnos = 0, capTotal = 0;
  for (const a of ativosL) {
    const usd = a.moeda === 'USD' && eurusd > 0;
    for (const t of todasTi.filter((x) => x.ativo_id === a.id && x.tipo === 'compra')) {
      let cap = t.quantidade * t.preco_unitario + (t.comissao || 0);
      if (usd) cap = cap / eurusd;
      const anosH = Math.max(0.01, (hoje - new Date(t.data).getTime()) / (86400000 * 365.25));
      pesoCapAnos += cap * anosH; capTotal += cap;
    }
  }
  let cagr: number | null = null, anosHoldingMedio: number | null = null;
  if (capTotal > 0 && totalInvestido > 0 && totalValorAtual > 0) {
    const anosMedios = pesoCapAnos / capTotal;
    if (anosMedios > 0) { cagr = r2((Math.pow(totalValorAtual / totalInvestido, 1 / anosMedios) - 1) * 100); anosHoldingMedio = r2(anosMedios); }
  }

  const saldos = await sql<{ moeda: string; saldo: number }[]>`SELECT moeda, saldo FROM saldos_corretora WHERE corretora = 'xtb'`;
  let saldoEur = 0, saldoUsd = 0;
  for (const s of saldos) { if (s.moeda === 'EUR') saldoEur = s.saldo; else if (s.moeda === 'USD') saldoUsd = s.saldo; }
  saldoEur = r2(saldoEur - caixaPlano);
  const saldoUsdEur = eurusd > 0 ? r2(saldoUsd / eurusd) : 0;
  const saldoTotalEur = r2(saldoEur + saldoUsdEur);

  return json({
    ativos: resultado,
    totais: {
      valor_atual: r2(totalValorAtual), valor_investido: r2(totalInvestido), lucro_total: r2(totalLucro),
      lucro_total_pct: r2(totalInvestido > 0 ? totalLucro / totalInvestido * 100 : 0),
      lucro_ultimo_dia: r2(totalLucroUltimoDia), cagr_anualizado_pct: cagr, anos_holding_medio: anosHoldingMedio,
    },
    totais_eur: totaisEur, totais_usd: totaisUsd,
    saldos: { eur: r2(saldoEur), usd: r2(saldoUsd), usd_em_eur: saldoUsdEur, total_eur: saldoTotalEur, caixa_plano_eur: caixaPlano },
    patrimonio_total: r2(totalValorAtual + saldoTotalEur),
    eurusd: r4(eurusd), num_ativos: resultado.length, mercado_aberto: mercadoAberto, estado_mercado: estadoMercado, mercados,
  });
}
