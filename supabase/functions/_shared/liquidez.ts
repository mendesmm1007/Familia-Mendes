// Liquidez propria e fundo de emergencia, com as mesmas regras do Patrimonio (objetivos.patrimonio_config):
// - o chao de emergencia (18.000 EUR por defeito) fica dentro das CONTAS_RESERVA e conta como liquidez propria;
// - o resto dessas contas, ate ao montante dos emprestimos em Bens, e reserva de oportunidade (imobiliario);
// - a liquidez na XTB e reserva de oportunidade para bolsa.
// Fonte unica para o fundo de emergencia, o coach, o relatorio e a analise de investimentos.
import { sql } from './db.ts';
import { caixaPlanoXtb } from './xtb_plano.ts';

export const CONTAS_RESERVA = ['bpi', 'trade_republic'];
const CHAO_PADRAO = 18000, DESPESA_PADRAO = 3000;

async function configPatrimonio(): Promise<{ chao: number; despesa: number; contas: string[] }> {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'patrimonio_config'`;
  let c: Record<string, unknown> = {};
  try { c = JSON.parse(r?.payload_json ?? '{}') ?? {}; } catch { /* configuracao invalida: valores por defeito */ }
  return {
    chao: Number(c.chao_emergencia ?? CHAO_PADRAO),
    despesa: Number(c.despesa_mensal ?? DESPESA_PADRAO),
    contas: Array.isArray(c.contas_reserva) ? (c.contas_reserva as string[]) : CONTAS_RESERVA,
  };
}

// Objectivo do fundo de emergencia: o chao definido no Patrimonio.
export async function objectivoEmergencia(): Promise<{ meses: number; despesa_mensal: number; alvo: number; origem: string }> {
  const c = await configPatrimonio();
  const meses = c.despesa > 0 ? Math.round(c.chao / c.despesa * 10) / 10 : 0;
  return { meses, despesa_mensal: c.despesa, alvo: c.chao, origem: `Património: chão de emergência (${meses} × ${c.despesa} €)` };
}

export async function liquidezPropria(): Promise<{
  banco: number; xtbCash: number; reserva: number; reservaBanco: number; reservaBolsa: number; chao: number; emprestimos: number; propria: number;
}> {
  const [contas, [xtb], [emp], cfg, plano] = await Promise.all([
    sql<{ conta: string; tipo: string; saldo_centimos: number }[]>`SELECT conta, tipo, saldo_centimos FROM saldos_conta`,
    sql<{ eur: number }[]>`SELECT coalesce(sum(saldo) FILTER (WHERE moeda = 'EUR'), 0) AS eur FROM saldos_corretora WHERE corretora = 'xtb'`,
    sql<{ c: number }[]>`SELECT coalesce(sum(valor_centimos), 0)::bigint AS c FROM bens WHERE grupo = 'passivo' AND categoria = 'emprestimo'`,
    configPatrimonio(),
    caixaPlanoXtb(),
  ]);
  const banco = contas.filter((c) => c.tipo === 'asset').reduce((s, c) => s + c.saldo_centimos, 0) / 100;
  const saldoReserva = contas.filter((c) => cfg.contas.includes(c.conta) && c.tipo === 'asset').reduce((s, c) => s + c.saldo_centimos, 0) / 100;
  const emprestimos = Number(emp?.c ?? 0) / 100;
  const chao = Math.max(0, Math.min(cfg.chao, saldoReserva));
  const reservaBanco = Math.max(0, Math.min(saldoReserva - chao, emprestimos));
  const xtbCash = Math.round((Number(xtb?.eur ?? 0) - plano) * 100) / 100;
  const reserva = reservaBanco + xtbCash;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return { banco, xtbCash, reserva: r2(reserva), reservaBanco: r2(reservaBanco), reservaBolsa: r2(xtbCash), chao: r2(chao), emprestimos, propria: r2(banco + xtbCash - reserva) };
}
