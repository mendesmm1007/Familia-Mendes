// Património — porto de api.py (dashboard/patrimonio + patrimonio-mensal).
import { sql } from '../../_shared/db.ts';
import { caixaPlanoXtb } from '../../_shared/xtb_plano.ts';
import { saldosActuais } from '../../_shared/saldos.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroAnterior } from '../../_shared/periodo.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { carregarCatIds } from '../../_shared/regras.ts';
import { obterPrecos, obterTaxaCambio } from '../../_shared/market_data.ts';
import { creditoValido, plano, resumo, saldoNoMes, type DetalhesCredito } from '../../_shared/amortizacao.ts';
import { lerBens } from './bens.ts';

interface Ativo { id: number; ticker: string; moeda: string; yahoo_ticker: string | null }
interface TI { ativo_id: number; data: Date; tipo: string; quantidade: number; preco_unitario: number }

const CONTAS_NOMES: Record<string, string> = {
  santander: 'Santander à ordem', credito_santander: 'Cartão Santander', bankinter: 'Bankinter à ordem',
  bankinter_cc: 'Cartão Bankinter', cetelem: 'Cartão Cetelem', trade_republic: 'Trade Republic',
  bpi: 'BPI ordem',
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function valorCarteira(): Promise<number> {
  try {
    const ativos = await sql<Ativo[]>`SELECT id, ticker, moeda, yahoo_ticker FROM ativos WHERE ativo = true`;
    if (!ativos.length) return 0;
    const todasTi = await sql<TI[]>`SELECT ativo_id, data, tipo, quantidade, preco_unitario FROM transacoes_investimento ORDER BY data`;
    const [precos, eurusd] = await Promise.all([obterPrecos(ativos.map((a) => ({ ticker: a.ticker, yahoo_ticker: a.yahoo_ticker }))), obterTaxaCambio()]);
    let valor = 0;
    for (const a of ativos) {
      let qty = 0;
      for (const t of todasTi.filter((x) => x.ativo_id === a.id)) {
        if (t.tipo === 'compra') qty += t.quantidade;
        else if (t.tipo === 'venda') qty -= t.quantidade;
      }
      if (qty <= 0.0001) continue;
      let v = qty * (precos[a.ticker]?.preco ?? 0);
      if (a.moeda === 'USD' && eurusd > 0) v = v / eurusd;
      valor += v;
    }
    return valor + await caixaPlanoXtb();
  } catch (_) {
    return 0;
  }
}

export async function patrimonio(): Promise<Response> {
  // deno-lint-ignore no-explicit-any
  const contasAsset: Record<string, any> = {};
  // deno-lint-ignore no-explicit-any
  const contasCredit: Record<string, any> = {};
  let activosC = 0, passivosC = 0, saldoFavorCredit = 0;

  for (const s of await saldosActuais()) {
    const info = {
      saldo: centimosToEur(s.saldo_centimos), saldo_centimos: s.saldo_centimos,
      nome: s.descritivo ?? CONTAS_NOMES[s.conta] ?? s.conta, tipo: s.tipo,
      data: s.data,
    };
    if (s.tipo === 'credit') {
      contasCredit[s.conta] = info;
      if (s.saldo_centimos < 0) passivosC += -s.saldo_centimos; else saldoFavorCredit += s.saldo_centimos;
    } else { contasAsset[s.conta] = info; activosC += s.saldo_centimos; }
  }

  const activosLiquidos = centimosToEur(activosC + saldoFavorCredit);
  const passivosCc = centimosToEur(passivosC);

  const valorCart = r2(await valorCarteira());

  let saldoCorretoras = 0;
  let eurusd = 1.0;
  try { eurusd = await obterTaxaCambio(); } catch (_) { eurusd = 1.0; }
  for (const s of await sql<{ moeda: string; saldo: number }[]>`SELECT moeda, saldo FROM saldos_corretora`) {
    if (s.moeda === 'EUR') saldoCorretoras += s.saldo;
    else if (s.moeda === 'USD' && eurusd > 0) saldoCorretoras += s.saldo / eurusd;
  }
  saldoCorretoras = r2(saldoCorretoras - await caixaPlanoXtb());

  const activosTotais = r2(activosLiquidos + valorCart + saldoCorretoras);
  const patrimonioV = r2(activosTotais - passivosCc);
  const detalhe = { ...contasAsset, ...contasCredit };

  return json({
    patrimonio_total: patrimonioV, patrimonio_liquido: patrimonioV,
    activos_liquidos: activosLiquidos, passivos_cc: passivosCc, activos_totais: activosTotais,
    contas_bancarias: { total: r2(activosLiquidos - passivosCc), activos: activosLiquidos, passivos: passivosCc, detalhe, asset: contasAsset, credit: contasCredit },
    investimentos: { valor_carteira: valorCart, lucro: 0 },
    saldo_corretoras: saldoCorretoras,
  });
}

const MESES_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export async function patrimonioMensal(url: URL): Promise<Response> {
  const meses = parseInt(url.searchParams.get('meses') ?? '12');
  const ids = await carregarCatIds();
  const labelsMeses: string[] = [];
  let cursorMes = mesFinanceiroRotulo(hojeISO());
  for (let i = 0; i < meses; i++) { labelsMeses.push(cursorMes); cursorMes = mesFinanceiroAnterior(cursorMes); }
  labelsMeses.reverse();

  const saldos = await saldosActuais();
  const saldoPorConta = new Map(saldos.map((s) => [s.conta, s.saldo_centimos]));
  const saldoTipo = new Map(saldos.map((s) => [s.conta, s.tipo]));

  const todasTrans = await sql<{ conta: string; valor: number; data: Date; categoria_id: number | null }[]>`
    SELECT conta, valor, data, categoria_id FROM transacoes WHERE categoria_id IS DISTINCT FROM ${ids.transferenciasInternas}`;
  const transPorConta = new Map<string, { valor: number; data: string }[]>();
  for (const t of todasTrans) {
    const arr = transPorConta.get(t.conta) ?? [];
    arr.push({ valor: t.valor, data: new Date(t.data).toISOString().slice(0, 10) });
    transPorConta.set(t.conta, arr);
  }
  // O pagamento do cartao ja esta nas saidas da conta; falta o outro lado para recuar a divida aos meses anteriores.
  for (const c of saldos.filter((s) => s.tipo === 'credit').flatMap((s) => s.chegadas)) {
    transPorConta.set(c.conta, [...(transPorConta.get(c.conta) ?? []), { valor: c.valor, data: c.data }]);
  }

  const todasTi = await sql<TI[]>`SELECT ativo_id, data, tipo, quantidade, preco_unitario FROM transacoes_investimento ORDER BY data`;
  const caixaPlano = await caixaPlanoXtb();
  const saldoCorrActual = (await sql<{ saldo: number }[]>`SELECT saldo FROM saldos_corretora WHERE moeda = 'EUR'`).reduce((s, x) => s + x.saldo, 0) - caixaPlano;

  // Bens contam a partir da data de inicio; creditos com condicoes pelo capital em divida de cada mes.
  const bensRows = await lerBens();
  const bensMes = (k: string, fimMes: string) => {
    let a = 0, p = 0;
    for (const b of bensRows) {
      const v = centimosToEur(b.valor_centimos);
      if (b.grupo === 'passivo' && b.data_inicio && creditoValido(b.detalhes)) {
        const d = b.detalhes as DetalhesCredito;
        if (b.data_inicio >= fimMes && !d.substitui_anterior) continue;
        const c = { capital: v, inicio: b.data_inicio, d };
        p += k === ultimo ? resumo(c, hojeISO()).saldo : saldoNoMes(c, k, planos.get(b.id) ?? plano(c));
        continue;
      }
      if (b.data_inicio && b.data_inicio >= fimMes) continue;
      if (b.grupo === 'ativo') a += v; else p += v;
    }
    return { a, p };
  };
  const planos = new Map<number, ReturnType<typeof plano>>();
  for (const b of bensRows) {
    if (b.grupo === 'passivo' && b.data_inicio && creditoValido(b.detalhes)) planos.set(b.id, plano({ capital: centimosToEur(b.valor_centimos), inicio: b.data_inicio, d: b.detalhes as DetalhesCredito }));
  }
  const ultimo = labelsMeses[labelsMeses.length - 1];
  const carteiraMercado = r2(await valorCarteira());

  const resultado = [];
  for (const k of labelsMeses) {
    const [a, m] = k.split('-').map(Number);
    const [, fimMes] = mesFinanceiroBounds(k);

    let activos = 0, passivos = 0;
    for (const [conta, saldoActual] of saldoPorConta) {
      const posteriores = (transPorConta.get(conta) ?? []).filter((t) => t.data >= fimMes).reduce((s, t) => s + t.valor, 0);
      const saldoMes = saldoActual - posteriores;
      if (saldoTipo.get(conta) === 'credit') { if (saldoMes < 0) passivos += -saldoMes; else activos += saldoMes; }
      else activos += saldoMes;
    }
    for (const [conta, lst] of transPorConta) {
      if (saldoPorConta.has(conta)) continue;
      activos += lst.filter((t) => t.data < fimMes).reduce((s, t) => s + t.valor, 0);
    }
    const saldoContasEur = centimosToEur(activos - passivos);

    const custos = new Map<number, number>(), qtds = new Map<number, number>();
    for (const t of todasTi) {
      if (new Date(t.data).toISOString().slice(0, 10) >= fimMes) continue;
      const aid = t.ativo_id;
      custos.set(aid, custos.get(aid) ?? 0); qtds.set(aid, qtds.get(aid) ?? 0);
      if (t.tipo === 'compra') { custos.set(aid, custos.get(aid)! + t.quantidade * t.preco_unitario); qtds.set(aid, qtds.get(aid)! + t.quantidade); }
      else if (t.tipo === 'venda') { if (qtds.get(aid)! > 0) custos.set(aid, custos.get(aid)! - t.quantidade * (custos.get(aid)! / qtds.get(aid)!)); qtds.set(aid, qtds.get(aid)! - t.quantidade); }
    }
    const valorCusto = [...custos.values()].filter((c) => c > 0).reduce((s, c) => s + c, 0) + caixaPlano;
    const valorInvest = k === ultimo && carteiraMercado > 0 ? carteiraMercado : valorCusto;
    const bm = bensMes(k, fimMes);

    resultado.push({
      mes: MESES_PT[m - 1], mes_ano: `${a}-${String(m).padStart(2, '0')}`,
      patrimonio: r2(saldoContasEur + valorInvest + saldoCorrActual),
      contas: r2(saldoContasEur), activos_liquidos: centimosToEur(activos), passivos_cc: centimosToEur(passivos),
      investimentos: r2(valorInvest), corretoras: r2(saldoCorrActual),
      bens_ativos: r2(bm.a), bens_passivos: r2(bm.p),
    });
  }
  return json(resultado);
}
