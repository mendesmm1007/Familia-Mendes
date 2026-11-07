import { assertAlmostEquals } from 'jsr:@std/assert@1';
import { avaliarCompra } from '../api/routes/revisao_anual.ts';

Deno.test('compra em USD avaliada em EUR face ao SXR8', () => {
  const serie = [{ d: '2026-01-02', c: 100 }, { d: '2026-07-01', c: 120 }];
  const eurusd = [{ d: '2026-01-02', c: 1.0 }, { d: '2026-07-01', c: 1.2 }];
  const sxr8 = [{ d: '2026-01-02', c: 500 }, { d: '2026-07-01', c: 550 }];
  const r = avaliarCompra({ data: '2026-01-02', preco: 100, usd: true }, serie, eurusd, sxr8, '2026-07-01')!;
  assertAlmostEquals(r.r, 0, 1e-9); // +20% em USD, dolar -20%: 0% em EUR
  assertAlmostEquals(r.sxr8, 0.1, 1e-9);
  assertAlmostEquals(r.diferenca, -0.1, 1e-9);
});
