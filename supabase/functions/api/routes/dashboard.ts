// Endpoints de Dashboard — porto de app/routes/api.py.
// A logica de "entrada/saida real" e portada em _shared/regras.ts.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroAnterior } from '../../_shared/periodo.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada, moverParaEmpregada } from '../../_shared/empregada.ts';
import {
  carregarCatIds,
  isEntradaReal,
  isSaidaReal,
  type TransRow,
} from '../../_shared/regras.ts';

const MESES_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function parseMes(mesParam: string | null): string {
  if (mesParam && /^\d{4}-\d{2}$/.test(mesParam)) return mesParam;
  return mesFinanceiroRotulo(hojeISO());
}

// GET /dashboard/kpis?mes=AAAA-MM  (sem mes = ano corrente)
export async function kpis(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const [yHoje] = hojeISO().split('-').map(Number);
  let inicio: string, fim: string, label: string;
  if (mesParam) {
    const anoMes = parseMes(mesParam);
    [inicio, fim] = mesFinanceiroBounds(anoMes);
    label = 'mes';
  } else {
    inicio = `${yHoje}-01-01`;
    fim = `${yHoje + 1}-01-01`;
    label = 'ano';
  }

  const ids = await carregarCatIds();
  const trans = await sql<TransRow[]>`
    SELECT valor, categoria_id, conta, estado_transferencia FROM transacoes_liquidas
    WHERE data >= ${inicio} AND data < ${fim}
  `;
  const totalEntradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const totalSaidas = trans.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const saldo = totalEntradas + totalSaidas;

  // Periodo anterior (mesma duracao) para variacao
  const transAnt = await sql<{ valor: number }[]>`
    SELECT valor FROM transacoes_liquidas
    WHERE data >= (${inicio}::date - (${fim}::date - ${inicio}::date))
      AND data < ${inicio}
  `;
  const saldoAnt = transAnt.reduce((s, t) => s + t.valor, 0);
  const varSaldo = saldoAnt !== 0
    ? Math.round((saldo - saldoAnt) / Math.abs(saldoAnt) * 1000) / 10
    : 0;

  return json({
    total_entradas: totalEntradas / 100,
    total_saidas: Math.abs(totalSaidas) / 100,
    saldo: saldo / 100,
    var_saldo: varSaldo,
    periodo: label,
    valor_carteira: 0,
  });
}

// GET /dashboard/saldo-mensal?meses=6
export async function saldoMensal(url: URL): Promise<Response> {
  const meses = parseInt(url.searchParams.get('meses') ?? '6');
  const ids = await carregarCatIds();
  const labelsMeses: string[] = [];
  let cursor = mesFinanceiroRotulo(hojeISO());
  for (let i = 0; i < meses; i++) {
    labelsMeses.push(cursor);
    cursor = mesFinanceiroAnterior(cursor);
  }
  labelsMeses.reverse();
  const resultado = [];
  for (const k of labelsMeses) {
    const [a, m] = k.split('-').map(Number);
    const [inicio, fim] = mesFinanceiroBounds(k);
    const trans = await sql<TransRow[]>`
      SELECT valor, categoria_id, conta, estado_transferencia FROM transacoes_liquidas
      WHERE data >= ${inicio} AND data < ${fim}
    `;
    const entradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
    const saidas = trans.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
    resultado.push({
      mes: MESES_PT[m - 1],
      ano: a,
      saldo: (entradas + saidas) / 100,
      entradas: entradas / 100,
      saidas: Math.abs(saidas) / 100,
    });
  }
  return json(resultado);
}

// GET /dashboard/gastos-categoria?mes=AAAA-MM
export async function gastosCategoria(url: URL): Promise<Response> {
  const anoMes = parseMes(url.searchParams.get('mes'));
  const [inicio, fim] = mesFinanceiroBounds(anoMes);
  const ids = await carregarCatIds();
  const trans = await sql<(TransRow & { cat_nome: string | null; cat_cor: string | null })[]>`
    SELECT t.valor, t.categoria_id, t.conta, t.estado_transferencia, c.nome AS cat_nome, c.cor AS cat_cor
    FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${inicio} AND t.data < ${fim}
  `;
  const porCat = new Map<string, { nome: string; cor: string; total: number }>();
  for (const t of trans) {
    if (!isSaidaReal(t, ids)) continue;
    const nome = t.cat_nome ?? 'Sem categoria';
    const cor = t.cat_cor ?? '#64748b';
    const cur = porCat.get(nome) ?? { nome, cor, total: 0 };
    cur.total += Math.abs(t.valor);
    porCat.set(nome, cur);
  }
  const ce = await catsEmpregada();
  const nEmp = ce ? mesesComEmpregada(inicio, fim) : 0;
  if (ce && nEmp) {
    for (const c of [ce.empregada, ce.levantamentos]) if (!porCat.has(c.nome)) porCat.set(c.nome, { nome: c.nome, cor: c.cor, total: 0 });
    porCat.get(ce.empregada.nome)!.total += EMPREGADA_MENSAL_CENTIMOS * nEmp;
    porCat.get(ce.levantamentos.nome)!.total -= EMPREGADA_MENSAL_CENTIMOS * nEmp;
  }
  const lista = [...porCat.values()].filter((r) => r.total !== 0).sort((a, b) => b.total - a.total);
  const totalGeral = lista.reduce((s, r) => s + r.total, 0);
  return json(lista.map((r) => ({
    nome: r.nome,
    cor: r.cor,
    total: r.total / 100,
    percentagem: totalGeral > 0 ? Math.round(r.total / totalGeral * 1000) / 10 : 0,
  })));
}

// GET /dashboard/insights
export async function insights(): Promise<Response> {
  const ids = await carregarCatIds();

  // Últimos 3 meses financeiros completos (excluindo o actual)
  const mesesAnalise: string[] = [];
  let cursorMes = mesFinanceiroRotulo(hojeISO());
  for (let i = 0; i < 3; i++) {
    cursorMes = mesFinanceiroAnterior(cursorMes);
    mesesAnalise.push(cursorMes);
  }

  // deno-lint-ignore no-explicit-any
  const ins: any = { taxa_poupanca: null, top_gastos: [], tendencias: [], sugestoes: [] };

  const cats = await sql<{ id: number; nome: string; cor: string; icone: string; tipo: string }[]>`
    SELECT id, nome, cor, icone, tipo FROM categorias`;
  const catsMap = new Map(cats.map((c) => [c.id, c]));

  const ultimoAnoMes = mesesAnalise[0];
  const [ini, fim] = mesFinanceiroBounds(ultimoAnoMes);
  const transMes = await sql<(TransRow & { cat_nome?: string })[]>`
    SELECT valor, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE data >= ${ini} AND data < ${fim}`;
  const entradas = transMes.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0) / 100;
  const saidas = Math.abs(transMes.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0)) / 100;

  if (entradas > 0) {
    const taxa = Math.round((entradas - saidas) / entradas * 1000) / 10;
    ins.taxa_poupanca = {
      percentagem: taxa, entradas: Math.round(entradas * 100) / 100, saidas: Math.round(saidas * 100) / 100,
      poupanca: Math.round((entradas - saidas) * 100) / 100, mes: ultimoAnoMes,
    };
  }

  const gastosPorCat = new Map<number, { nome: string; cor: string; icone: string; total: number }>();
  for (const t of transMes) {
    if (!isSaidaReal(t, ids)) continue;
    const cat = catsMap.get(t.categoria_id as number);
    if (!cat || cat.tipo !== 'saida') continue;
    const cur = gastosPorCat.get(cat.id) ?? { nome: cat.nome, cor: cat.cor, icone: cat.icone, total: 0 };
    cur.total += Math.abs(t.valor);
    gastosPorCat.set(cat.id, cur);
  }
  ins.top_gastos = [...gastosPorCat.values()].sort((a, b) => b.total - a.total).slice(0, 5)
    .map((g) => ({ nome: g.nome, cor: g.cor, icone: g.icone, total: Math.round(g.total / 100 * 100) / 100 }));

  const mesesOrdenados = [...mesesAnalise].sort();
  const [iniTotal] = mesFinanceiroBounds(mesesOrdenados[0]);
  const [, fimTotal] = mesFinanceiroBounds(mesesOrdenados[mesesOrdenados.length - 1]);
  const todas3m = await sql<(TransRow & { data: Date })[]>`
    SELECT valor, categoria_id, conta, estado_transferencia, data FROM transacoes_liquidas WHERE data >= ${iniTotal} AND data < ${fimTotal}`;
  for (const k of mesesAnalise) {
    const [im, fm] = mesFinanceiroBounds(k);
    const periodo = todas3m.filter((t) => {
      const d = new Date(t.data).toISOString().slice(0, 10);
      return d >= im && d < fm;
    });
    const totalSaidas = periodo.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
    ins.tendencias.push({ mes: k, total_gastos: Math.round(Math.abs(totalSaidas) / 100 * 100) / 100 });
  }
  ins.tendencias.reverse();

  const sug = ins.sugestoes;
  if (ins.taxa_poupanca) {
    const taxa = ins.taxa_poupanca.percentagem;
    if (taxa < 0) sug.push({ tipo: 'alerta', titulo: 'Gastas mais do que ganhas', texto: `No último mês gastaste ${Math.abs(Math.round(taxa))}% mais do que recebeste. Revê os gastos não essenciais.` });
    else if (taxa < 10) sug.push({ tipo: 'aviso', titulo: 'Taxa de poupança baixa', texto: `A tua taxa de poupança é ${Math.round(taxa)}%. O ideal é poupar pelo menos 20% do rendimento.` });
    else if (taxa >= 20) sug.push({ tipo: 'positivo', titulo: 'Boa taxa de poupança', texto: `Estás a poupar ${Math.round(taxa)}% do rendimento — acima da meta de 20%. Continua assim!` });
  }
  if (ins.tendencias.length >= 2) {
    const t = ins.tendencias;
    if (t[t.length - 1].total_gastos > t[t.length - 2].total_gastos * 1.15) {
      const aumento = t[t.length - 2].total_gastos ? (t[t.length - 1].total_gastos - t[t.length - 2].total_gastos) / t[t.length - 2].total_gastos * 100 : 0;
      sug.push({ tipo: 'aviso', titulo: 'Gastos em aumento', texto: `Os gastos subiram ${Math.round(aumento)}% face ao mês anterior. Verifica se há despesas extraordinárias.` });
    } else if (t[t.length - 1].total_gastos < t[t.length - 2].total_gastos * 0.85) {
      sug.push({ tipo: 'positivo', titulo: 'Gastos em queda', texto: 'Os gastos desceram significativamente face ao mês anterior. Bom trabalho!' });
    }
  }
  if (ins.top_gastos.length && saidas > 0) {
    const maior = ins.top_gastos[0];
    const pct = Math.round(maior.total / saidas * 100);
    if (pct > 40) sug.push({ tipo: 'aviso', titulo: `${maior.nome} domina os gastos`, texto: `${maior.nome} representa ${pct}% das despesas. Considera se há margem para reduzir.` });
  }
  const [{ semcat }] = await sql<{ semcat: number }[]>`
    SELECT COUNT(*)::int AS semcat FROM transacoes WHERE categoria_id IS NULL OR categoria_id = 0`;
  if (semcat > 0) sug.push({ tipo: 'info', titulo: `${semcat} transações sem categoria`, texto: 'Categoriza estas transações para teres uma visão completa dos teus gastos.' });

  return json(ins);
}

// GET /dashboard/ultimas-transacoes?limite=10
export async function ultimasTransacoes(url: URL): Promise<Response> {
  const limite = parseInt(url.searchParams.get('limite') ?? '10');
  const trans = await sql`
    SELECT t.id, t.data, t.descricao, t.valor, t.categoria_id, t.conta, t.notas,
           t.importada, t.tipo, t.factura_cartao_id,
           c.nome AS categoria_nome, c.cor AS categoria_cor, c.icone AS categoria_icone
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    ORDER BY t.data DESC, t.id DESC
    LIMIT ${limite}
  `;
  return json(trans.map((t: Record<string, unknown>) => ({
    id: t.id,
    data: (t.data as Date).toISOString().slice(0, 10),
    descricao: t.descricao,
    valor: t.valor,
    categoria_id: t.categoria_id,
    categoria_nome: t.categoria_nome ?? null,
    categoria_cor: t.categoria_cor ?? null,
    categoria_icone: t.categoria_icone ?? null,
    conta: t.conta,
    notas: t.notas,
    importada: t.importada,
    tipo: t.tipo,
    factura_cartao_id: t.factura_cartao_id,
  })));
}
