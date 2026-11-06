import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { contribuicoes, limitesMes } from './fecho.ts';

Deno.test('limites do mes', () => {
  assertEquals(limitesMes('2026-10'), { ini: '2026-09-30', fim: '2026-10-31' });
  assertEquals(limitesMes('2026-01'), { ini: '2025-12-31', fim: '2026-01-31' });
});

Deno.test('contribuicao: subida de preco e compra a meio do mes', () => {
  const movs = [
    { ticker: 'A', data: '2026-09-10', tipo: 'compra' as const, qtd: 10, preco: 10, usd: false },
    { ticker: 'A', data: '2026-10-15', tipo: 'compra' as const, qtd: 10, preco: 11, usd: false },
  ];
  const precos = { A: [{ d: '2026-09-30', c: 10 }, { d: '2026-10-15', c: 11 }, { d: '2026-10-31', c: 12 }] };
  const c = contribuicoes(movs, precos, [], '2026-09-30', '2026-10-31');
  // inicio 100; compra 110; fim 20 x 12 = 240 -> contribuicao 30
  assertAlmostEquals(c.total.contribuicao, 30, 1e-9);
  assertAlmostEquals(c.total.r!, 30 / 155, 1e-9);
});
