// Relatório financeiro mensal — porto de relatorio_mensal.py.
// Compõe os serviços já portados (savings_rate, maslow, orçamento, anomalias,
// subscrições, latte factor, narrativa, investimentos XTB) num único payload.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroAnterior, labelMesFinanceiroPt } from '../../_shared/periodo.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada, moverParaEmpregada } from '../../_shared/empregada.ts';
import { savingsRate, maslow, dadosAnomalias } from './financas.ts';
import { dadosConsumoMes } from './orcamentos.ts';
import { subscricoes as subscricoesResp, latteFactor as latteFactorResp } from './forecast.ts';
import { precos as precosXtb } from './investimentos.ts';
import { narrativaMes } from './narrativa.ts';

async function catId(nome: string): Promise<number | null> {
  const r = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ${nome} LIMIT 1`;
  return r[0]?.id ?? null;
}

function deltaPct(actual: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round((actual - prev) / Math.abs(prev) * 1000) / 10;
}

async function gastosPorCategoria(anoMes: string): Promise<Map<number, number>> {
  const [ini, fim] = mesFinanceiroBounds(anoMes);
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');
  const trans = await sql<{ valor: number; categoria_id: number | null; estado_transferencia: string | null }[]>`
    SELECT valor, categoria_id, estado_transferencia FROM transacoes
    WHERE data >= ${ini} AND data < ${fim} AND valor < 0`;
  const out = new Map<number, number>();
  for (const t of trans) {
    if (t.categoria_id === null || t.categoria_id === catTi || t.categoria_id === catCred) continue;
    if (t.estado_transferencia === 'pendente') continue;
    out.set(t.categoria_id, (out.get(t.categoria_id) ?? 0) + (-t.valor));
  }
  const ce = await catsEmpregada();
  if (ce) moverParaEmpregada(out, ce.levantamentos.id, ce.empregada.id, EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(ini, fim));
  return out;
}

// deno-lint-ignore no-explicit-any
async function rankingCategorias(anoMes: string, mesAnterior: string, top = 8): Promise<any[]> {
  const cats = await sql<{ id: number; nome: string; cor: string }[]>`SELECT id, nome, cor FROM categorias`;
  const catsById = new Map(cats.map((c) => [c.id, c]));
  const actual = await gastosPorCategoria(anoMes);
  const anterior = await gastosPorCategoria(mesAnterior);

  // deno-lint-ignore no-explicit-any
  const itens: any[] = [];
  for (const [catIdN, cent] of actual) {
    const cat = catsById.get(catIdN);
    if (!cat || cent <= 0) continue;
    itens.push({
      categoria_id: catIdN, nome: cat.nome, cor: cat.cor,
      valor: centimosToEur(cent),
      delta_pct: deltaPct(cent, anterior.get(catIdN) ?? 0),
    });
  }
  itens.sort((a, b) => b.valor - a.valor);
  const topItens = itens.slice(0, top);
  const maior = topItens[0]?.valor ?? 0;
  for (const it of topItens) it.pct_do_maior = maior > 0 ? Math.round(it.valor / maior * 1000) / 10 : 0;
  return topItens;
}

// deno-lint-ignore no-explicit-any
async function transacoesRecentes(anoMes: string, limite = 12): Promise<any[]> {
  const [ini, fim] = mesFinanceiroBounds(anoMes);
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');
  const trans = await sql<{
    data: Date; descricao: string; valor: number; categoria_id: number | null;
    estado_transferencia: string | null; cat_nome: string | null; cat_cor: string | null;
  }[]>`
    SELECT t.data, t.descricao, t.valor, t.categoria_id, t.estado_transferencia,
           c.nome AS cat_nome, c.cor AS cat_cor
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${ini} AND t.data < ${fim} AND t.valor < 0
    ORDER BY t.data DESC, t.id DESC LIMIT ${limite * 4}`;
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (const t of trans) {
    if (t.categoria_id === null || t.categoria_id === catTi || t.categoria_id === catCred) continue;
    if (t.estado_transferencia === 'pendente') continue;
    out.push({
      data: new Date(t.data).toISOString().slice(0, 10),
      descricao: t.descricao, valor: centimosToEur(t.valor),
      categoria_nome: t.cat_nome, categoria_cor: t.cat_cor,
    });
    if (out.length >= limite) break;
  }
  return out;
}

async function contasECartoes(anoMes: string) {
  const [ini, fim] = mesFinanceiroBounds(anoMes);
  const saldos = await sql<{ conta: string; saldo_centimos: number; tipo: string; descritivo: string | null }[]>`
    SELECT conta, saldo_centimos, tipo, descritivo FROM saldos_conta`;

  const contas = saldos.filter((s) => s.tipo === 'asset')
    .map((s) => ({ conta: s.conta, descritivo: s.descritivo ?? s.conta, saldo: centimosToEur(s.saldo_centimos) }))
    .sort((a, b) => b.saldo - a.saldo);

  // deno-lint-ignore no-explicit-any
  const cartoes: any[] = [];
  for (const s of saldos.filter((x) => x.tipo === 'credit')) {
    const [fact] = await sql<{ valor_centimos: number; estado: string }[]>`
      SELECT valor_centimos, estado FROM facturas_cartao
      WHERE cartao = ${s.conta} AND data_fecho >= ${ini} AND data_fecho < ${fim}
      ORDER BY data_fecho DESC LIMIT 1`;
    cartoes.push({
      cartao: s.conta, descritivo: s.descritivo ?? s.conta,
      valor: fact ? centimosToEur(fact.valor_centimos) : null,
      estado: fact ? fact.estado : 'sem_fatura',
    });
  }
  return { contas, cartoes };
}

export async function relatorioMensal(anoMes: string): Promise<Response> {
  const mesAnterior = mesFinanceiroAnterior(anoMes);

  const srAtual = await (await savingsRate(new URL(`http://x/?periodo=${anoMes}`))).json();
  const srAnterior = await (await savingsRate(new URL(`http://x/?periodo=${mesAnterior}`))).json();
  const maslowData = await (await maslow(new URL(`http://x/?mes=${anoMes}`))).json();
  const narr = await (await narrativaMes(new URL(`http://x/?mes=${anoMes}`))).json();
  const orcamento = await dadosConsumoMes(anoMes);
  const categorias = await rankingCategorias(anoMes, mesAnterior);

  let xtb: Record<string, unknown> = { disponivel: false, valor_investido: 0, valor_atual: 0, saldo_disponivel: 0, total: 0 };
  try {
    const precosData = await (await precosXtb()).json();
    xtb = {
      disponivel: true,
      valor_investido: precosData.totais.valor_investido,
      valor_atual: precosData.totais.valor_atual,
      saldo_disponivel: precosData.saldos.total_eur,
      total: precosData.patrimonio_total,
    };
  } catch { /* cotações indisponíveis — mantém xtb.disponivel = false */ }

  const anomaliasTop = (await dadosAnomalias(6)).slice(0, 3);
  const subs = await (await subscricoesResp()).json();
  const latte = await (await latteFactorResp(new URL('http://x/?meses=3'))).json();
  const { contas, cartoes } = await contasECartoes(anoMes);
  const transacoesRec = await transacoesRecentes(anoMes);

  const kpis = {
    entradas: srAtual.entradas,
    entradas_delta_pct: deltaPct(srAtual.entradas_centimos, srAnterior.entradas_centimos),
    saidas: srAtual.saidas,
    saidas_delta_pct: deltaPct(srAtual.saidas_centimos, srAnterior.saidas_centimos),
    poupanca: srAtual.poupanca,
    poupanca_delta_pct: deltaPct(srAtual.poupanca_centimos, srAnterior.poupanca_centimos),
    taxa: srAtual.taxa,
    taxa_delta_pp: (srAtual.taxa != null && srAnterior.taxa != null)
      ? Math.round((srAtual.taxa - srAnterior.taxa) * 10) / 10 : null,
  };

  return json({
    ano_mes: anoMes,
    periodo_label: labelMesFinanceiroPt(anoMes),
    mes_anterior: mesAnterior,
    kpis,
    narrativa: narr.texto ?? null,
    orcamento,
    categorias,
    maslow: maslowData,
    alertas: {
      anomalias: anomaliasTop,
      subscricoes: subs.activas,
      latte_factor: { lista: latte.lista.slice(0, 3), impacto_total_30y: latte.impacto_total_30y },
    },
    contas,
    cartoes,
    xtb,
    transacoes_recentes: transacoesRec,
  });
}
