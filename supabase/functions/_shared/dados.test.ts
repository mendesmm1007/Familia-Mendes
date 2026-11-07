import { assertEquals } from 'jsr:@std/assert@1';
import { ALAVANCADO, porIdade } from '../api/routes/dados.ts';

Deno.test('idade dos dados', () => {
  const d = (n: number) => new Date(Date.now() - n * 86400e3).toISOString();
  assertEquals(porIdade('x', 'y', d(2), 8, 15).estado, 'ok');
  assertEquals(porIdade('x', 'y', d(10), 8, 15).estado, 'aviso');
  assertEquals(porIdade('x', 'y', null, 8, 15).estado, 'erro');
});

Deno.test('produtos alavancados pelo nome', () => {
  assertEquals(ALAVANCADO.test('WisdomTree NASDAQ 100 3x Daily Leveraged'), true);
  assertEquals(ALAVANCADO.test('Xtrackers S&P 500 Inverse Daily Swap'), true);
  assertEquals(ALAVANCADO.test('iShares Core S&P 500'), false);
  assertEquals(ALAVANCADO.test('Booking Holdings'), false);
});
