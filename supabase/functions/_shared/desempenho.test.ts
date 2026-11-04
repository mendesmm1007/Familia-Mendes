import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { calcular, noDia, xirr, type Serie } from './desempenho.ts';

const s = (pts: [string, number][]): Serie => pts.map(([d, c]) => ({ d, c }));
const fx = s([['2024-01-01', 1.1]]);

Deno.test('noDia devolve o ultimo fecho ate a data', () => {
  const x = s([['2024-01-02', 10], ['2024-01-05', 12]]);
  assertEquals(noDia(x, '2024-01-01'), null);
  assertEquals(noDia(x, '2024-01-04'), 10);
  assertEquals(noDia(x, '2024-02-01'), 12);
});

Deno.test('um deposito a meio nao conta como rendimento', () => {
  // Compra 100 a 10 em Jan; preco fica a 10; nova compra 100 a 10 em Fev: rentabilidade 0.
  const p = s([['2024-01-02', 10], ['2024-03-31', 10]]);
  const r = calcular({
    movs: [{ ticker: 'A', data: '2024-01-02', tipo: 'compra', qtd: 100, preco: 10, usd: false }, { ticker: 'A', data: '2024-02-15', tipo: 'compra', qtd: 100, preco: 10, usd: false }],
    precos: { A: p }, eurusd: fx, bench: { b: p }, depositos: [{ data: '2024-01-02', valor: 2000 }], liquidez: 0, hoje: '2024-03-20',
  })!;
  assertAlmostEquals(r.twr_total, 0, 1e-9);
  assertEquals(r.meses[r.meses.length - 1].investido, 2000);
});

Deno.test('preco duplica: rentabilidade de 100% e benchmark igual ao activo', () => {
  const p = s([['2024-01-02', 10], ['2024-02-28', 20]]);
  const r = calcular({
    movs: [{ ticker: 'A', data: '2024-01-02', tipo: 'compra', qtd: 10, preco: 10, usd: false }],
    precos: { A: p }, eurusd: fx, bench: { b: p }, depositos: [{ data: '2024-01-02', valor: 100 }], liquidez: 0, hoje: '2024-03-10',
  })!;
  assertAlmostEquals(r.twr_total, 1, 1e-9);
  assertAlmostEquals(r.se_fosse.b.activos, 200, 1e-6);
  assertAlmostEquals(r.anos['2024'].ganho, 100, 1e-6);
});

Deno.test('compra em USD usa o cambio da data', () => {
  const fx2 = s([['2024-01-02', 1.0], ['2024-02-01', 1.25]]);
  const p = s([['2024-01-02', 100], ['2024-03-31', 100]]);
  const r = calcular({
    movs: [{ ticker: 'U', data: '2024-01-02', tipo: 'compra', qtd: 1, preco: 100, usd: true }],
    precos: { U: p }, eurusd: fx2, bench: { b: p }, depositos: [], liquidez: 0, hoje: '2024-03-15',
  })!;
  assertEquals(r.meses[0].investido, 100);
  // O dolar perde 20% face ao euro: o valor em EUR cai para 80 e a perda e cambial, nao um deposito.
  assertAlmostEquals(r.meses[r.meses.length - 1].valor, 80, 1e-6);
  assertAlmostEquals(r.twr_total, -0.2, 1e-9);
});

Deno.test('oferta entra ao valor de mercado e fica fora dos benchmarks', () => {
  const p = s([['2024-01-02', 20], ['2024-03-31', 20]]);
  const r = calcular({
    movs: [{ ticker: 'G', data: '2024-01-02', tipo: 'compra', qtd: 1, preco: 0.001, usd: false }],
    precos: { G: p }, eurusd: fx, bench: { b: p }, depositos: [], liquidez: 0, hoje: '2024-03-15',
  })!;
  assertEquals(r.meses[0].investido, 20);
  assertEquals(r.se_fosse.b.activos, 0);
});

Deno.test('xirr de 10% num ano', () => {
  assertAlmostEquals(xirr([{ data: '2024-01-01', valor: 1000 }], '2024-12-31', 1100 * Math.pow(1.1, (365 - 365.25) / 365.25))!, 0.1, 1e-4);
});
