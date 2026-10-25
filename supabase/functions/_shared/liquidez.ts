// Liquidez propria: contas a ordem + saldo na XTB, sem a reserva para oportunidades (saldo das
// CONTAS_RESERVA ate ao montante dos emprestimos em Bens, ou seja, capital de credito guardado).
// Fonte unica para o fundo de emergencia, o coach e a analise de investimentos.
import { sql } from './db.ts';

export const CONTAS_RESERVA = ['bpi'];

export async function liquidezPropria(): Promise<{ banco: number; xtbCash: number; reserva: number; emprestimos: number; propria: number }> {
  const [contas, [xtb], [emp]] = await Promise.all([
    sql<{ conta: string; tipo: string; saldo_centimos: number }[]>`SELECT conta, tipo, saldo_centimos FROM saldos_conta`,
    sql<{ eur: number }[]>`SELECT coalesce(sum(saldo) FILTER (WHERE moeda = 'EUR'), 0) AS eur FROM saldos_corretora WHERE corretora = 'xtb'`,
    sql<{ c: number }[]>`SELECT coalesce(sum(valor_centimos), 0)::bigint AS c FROM bens WHERE grupo = 'passivo' AND categoria = 'emprestimo'`,
  ]);
  const banco = contas.filter((c) => c.tipo === 'asset').reduce((s, c) => s + c.saldo_centimos, 0) / 100;
  const saldoReserva = contas.filter((c) => CONTAS_RESERVA.includes(c.conta)).reduce((s, c) => s + c.saldo_centimos, 0) / 100;
  const emprestimos = Number(emp?.c ?? 0) / 100;
  const reserva = Math.max(0, Math.min(saldoReserva, emprestimos));
  const xtbCash = Number(xtb?.eur ?? 0);
  return { banco, xtbCash, reserva, emprestimos, propria: Math.round((banco + xtbCash - reserva) * 100) / 100 };
}
