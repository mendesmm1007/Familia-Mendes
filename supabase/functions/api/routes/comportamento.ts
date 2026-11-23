// Cartao "O custo de sair do mercado" (Objectivo): os teus depositos na XTB e, para um periodo longo,
// o aporte mensal do plano desde 2013, no SXR8 em 5 comportamentos.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { obterFechosDiarios } from '../../_shared/market_data.ts';
import { lerParametros } from '../../_shared/parametros.ts';
import { aportesMensais, simular } from '../../_shared/comportamento.ts';

export async function comportamento(): Promise<Response> {
  const [deps, [pl], P, serie] = await Promise.all([
    sql<{ data: string; valor: number }[]>`SELECT to_char(data, 'YYYY-MM-DD') AS data, valor::float AS valor FROM movimentos_corretora WHERE tipo = 'deposito' ORDER BY data`,
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`,
    lerParametros(),
    obterFechosDiarios('SXR8.DE', '15y'),
  ]);
  if (!serie.length) return json({ erro: 'Sem cotações do SXR8' }, 502);
  // deno-lint-ignore no-explicit-any
  let plano: any = {};
  try { plano = JSON.parse(pl?.payload_json ?? '{}'); } catch (_) { /* sem plano */ }
  const inflacao = plano?.objectivo?.inflacao ?? P.inflacao_reserva;
  const mensal = Math.round((plano?.aportes?.anual_minimo ?? 12000) / 12);
  const O = { inflacao, queda_panico: P.comportamento_queda_panico, meses_fora: P.comportamento_meses_fora, melhores_dias: P.comportamento_melhores_dias };
  const s = serie.filter((p) => p.c != null && Number.isFinite(p.c));
  return json({
    activo: 'SXR8 (S&P 500, em EUR)', opcoes: O,
    teus: simular(s, deps.map((d) => ({ data: d.data, valor: Number(d.valor) })), O),
    longo: { desde: '2013-01', mensal, ...simular(s, aportesMensais('2013-01-02', hojeISO(), mensal), O) },
  });
}
