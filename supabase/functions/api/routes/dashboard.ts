// Endpoints de Dashboard — porto de app/routes/api.py.
// A logica de "entrada/saida real" e portada em _shared/regras.ts.
import { sql } from '../../_shared/db.ts';
import { json, boundsMes, hojeISO } from '../../_shared/http.ts';
import {
  carregarCatIds,
  isEntradaReal,
  isSaidaReal,
  type TransRow,
} from '../../_shared/regras.ts';

const MESES_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function parseMes(mesParam: string | null): [number, number] {
  const [y, m] = hojeISO().split('-').map(Number);
  if (!mesParam) return [y, m];
  const partes = mesParam.split('-');
  const ano = parseInt(partes[0]);
  const mes = parseInt(partes[1]);
  if (isNaN(ano) || isNaN(mes)) return [y, m];
  return [ano, mes];
}

// GET /dashboard/kpis?mes=AAAA-MM  (sem mes = ano corrente)
export async function kpis(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const [yHoje, mHoje] = hojeISO().split('-').map(Number);
  let inicio: string, fim: string, label: string;
  if (mesParam) {
    const [ano, mes] = parseMes(mesParam);
    [inicio, fim] = boundsMes(ano, mes);
    label = 'mes';
  } else {
    inicio = `${yHoje}-01-01`;
    fim = `${yHoje + 1}-01-01`;
    label = 'ano';
  }

  const ids = await carregarCatIds();
  const trans = await sql<TransRow[]>`
    SELECT valor, categoria_id, conta FROM transacoes
    WHERE data >= ${inicio} AND data < ${fim}
  `;
  const totalEntradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const totalSaidas = trans.filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const saldo = totalEntradas + totalSaidas;

  // Periodo anterior (mesma duracao) para variacao
  const transAnt = await sql<{ valor: number }[]>`
    SELECT valor FROM transacoes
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
  const [yHoje, mHoje] = hojeISO().split('-').map(Number);
  const ids = await carregarCatIds();
  const resultado = [];
  for (let i = meses - 1; i >= 0; i--) {
    let m = mHoje - i, a = yHoje;
    while (m <= 0) { m += 12; a -= 1; }
    const [inicio, fim] = boundsMes(a, m);
    const trans = await sql<TransRow[]>`
      SELECT valor, categoria_id, conta FROM transacoes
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
  const [ano, mes] = parseMes(url.searchParams.get('mes'));
  const [inicio, fim] = boundsMes(ano, mes);
  const ids = await carregarCatIds();
  const trans = await sql<(TransRow & { cat_nome: string | null; cat_cor: string | null })[]>`
    SELECT t.valor, t.categoria_id, t.conta, c.nome AS cat_nome, c.cor AS cat_cor
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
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
  const lista = [...porCat.values()].sort((a, b) => b.total - a.total);
  const totalGeral = lista.reduce((s, r) => s + r.total, 0);
  return json(lista.map((r) => ({
    nome: r.nome,
    cor: r.cor,
    total: r.total / 100,
    percentagem: totalGeral > 0 ? Math.round(r.total / totalGeral * 1000) / 10 : 0,
  })));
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
