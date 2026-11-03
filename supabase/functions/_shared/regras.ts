// Regras de classificacao financeira — porto fiel de app/routes/api.py
// (_id_cat_transferencias_internas, _is_entrada_real, _is_saida_real).
import { sql } from './db.ts';

// Contas de cartao de credito: valores positivos nestas contas nao sao entradas
// reais (sao pagamentos/devolucoes do cartao). Fonte: app/services/cartoes.py.
export const CONTAS_CARTAO_CREDITO = new Set([
  'credito_santander',
  'bankinter_cc',
  'cetelem',
]);

export interface TransRow {
  valor: number;
  categoria_id: number | null;
  conta: string;
  estado_transferencia?: string | null;
}

export interface CatIds {
  transferenciasInternas: number | null;
  reembolsos: number | null;
  creditos: number | null;
  emprestimos: number | null;
  operacoesCapital: number | null;
}

// Operacoes de capital (venda/compra de imovel, amortizacao antecipada, divida a familiares):
// nao sao rendimento nem despesa corrente; o relatorio mostra-as numa linha a parte.
export const CAT_OPERACOES_CAPITAL = 'Operações de Capital';

// Carrega de uma vez os ids das categorias necessarias as regras.
export async function carregarCatIds(): Promise<CatIds> {
  const rows = await sql<{ id: number; nome: string }[]>`
    SELECT id, nome FROM categorias
    WHERE nome IN ('Transferências Internas', 'Reembolsos', 'Créditos', 'Empréstimos', ${CAT_OPERACOES_CAPITAL})
  `;
  const byNome = new Map(rows.map((r) => [r.nome, r.id]));
  return {
    transferenciasInternas: byNome.get('Transferências Internas') ?? null,
    reembolsos: byNome.get('Reembolsos') ?? null,
    creditos: byNome.get('Créditos') ?? null,
    emprestimos: byNome.get('Empréstimos') ?? null,
    operacoesCapital: byNome.get(CAT_OPERACOES_CAPITAL) ?? null,
  };
}

// Perna de transferencia entre contas proprias ainda sem par confirmado —
// fica fora dos totais ate ser confirmada/rejeitada (ver transferencias.ts).
function isTransferenciaNaoResolvida(t: TransRow): boolean {
  return t.estado_transferencia === 'pendente';
}

// Entrada positiva e entrada real de dinheiro?
// Exclui transferencias internas, capital de emprestimos recebido e pagamentos de
// cartao (excepto cashback/Reembolsos).
export function isEntradaReal(t: TransRow, ids: CatIds): boolean {
  if (t.valor <= 0) return false;
  if (t.categoria_id === ids.transferenciasInternas) return false;
  if (ids.emprestimos && t.categoria_id === ids.emprestimos) return false;
  if (ids.operacoesCapital && t.categoria_id === ids.operacoesCapital) return false;
  if (isTransferenciaNaoResolvida(t)) return false;
  if (CONTAS_CARTAO_CREDITO.has(t.conta)) {
    if (ids.reembolsos && t.categoria_id === ids.reembolsos) return true;
    return false;
  }
  return true;
}

// Saida negativa e saida real?
// Exclui transferencias internas e pagamentos de CC (categoria 'Créditos').
export function isSaidaReal(t: TransRow, ids: CatIds): boolean {
  if (t.valor >= 0) return false;
  if (t.categoria_id === ids.transferenciasInternas) return false;
  if (isTransferenciaNaoResolvida(t)) return false;
  if (ids.creditos && t.categoria_id === ids.creditos) return false;
  if (ids.operacoesCapital && t.categoria_id === ids.operacoesCapital) return false;
  return true;
}
