import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { ajustarSaldos } from './saldos.ts';

const TR = 'TRF P/ PT50028600000081824251154 Alexandre', SAN = 'TRF P/ PT50001800035847026102024 ALEXANDRE', CET = 'PAGSERV PT 961591846';
const c = (conta: string, tipo: string, saldo_centimos: number, data: string) => ({ conta, tipo, descritivo: null, saldo_centimos, data });
const s = (data: string, valor: number, descricao: string) => ({ conta: 'bpi', data, valor, descricao });

Deno.test('transferencia posterior ao extracto do destino soma; a que ja la consta nao', () => {
  const [r] = ajustarSaldos([c('trade_republic', 'asset', 3890001, '2026-12-22')], [s('2026-12-21', -990000, TR), s('2026-12-23', -700000, TR)], '2026-12-23');
  assertEquals([r.saldo_centimos, r.saldo_extracto_centimos, r.chegadas.length], [4590001, 3890001, 1]);
});
Deno.test('destino com extracto atrasado: assinala mas nao soma', () => {
  const [r] = ajustarSaldos([c('santander', 'asset', 163350, '2026-11-30')], [s('2026-12-23', -110000, SAN)], '2026-12-23');
  assertEquals([r.saldo_centimos, r.atrasado, r.entrou_depois_centimos, r.chegadas.length], [163350, true, 110000, 0]);
});
Deno.test('pagamento de cartao desconta e nunca passa a saldo positivo', () => {
  const [a] = ajustarSaldos([c('cetelem', 'credit', -46395, '2026-12-16')], [s('2026-12-23', -45957, CET)], '2026-12-23');
  const [b] = ajustarSaldos([c('cetelem', 'credit', -10000, '2026-12-16')], [s('2026-12-23', -45957, CET)], '2026-12-23');
  assertEquals([a.saldo_centimos, b.saldo_centimos], [-438, 0]);
});
Deno.test('pagamento do cartao Santander vai para o cartao e nao para a conta', () => {
  const r = ajustarSaldos([c('santander', 'asset', 500000, '2027-01-04'), c('credito_santander', 'credit', -71127, '2026-12-15')],
    [{ conta: 'santander', data: '2027-01-04', valor: -71127, descricao: 'PAG.CTA.CART.31005126737670011' }], '2027-01-05');
  assertEquals(r.map((x) => x.saldo_centimos), [500000, 0]);
});
