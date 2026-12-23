import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { jurosPorMes, juntarTaxa, semTransferenciasInternas, taxaEm } from './juros.ts';

const taxas = [{ desde: '2026-12-01', taxa_pct: 2.5 }, { desde: '2026-12-23', taxa_pct: 2.75 }];

Deno.test('taxa em vigor em cada data', () => {
  assertEquals(taxaEm(taxas, '2026-11-30'), 0);
  assertEquals(taxaEm(taxas, '2026-12-22'), 2.5);
  assertEquals(taxaEm(taxas, '2026-12-23'), 2.75);
  assertEquals(juntarTaxa(taxas, { desde: '2026-12-23', taxa_pct: 3 }).map((t) => t.taxa_pct), [2.5, 3]);
});

Deno.test('ano completo a saldo constante rende a taxa', () => {
  const m = jurosPorMes(10000, [], [{ desde: '2027-01-01', taxa_pct: 2.75 }], '2027-12-31', 28);
  assertEquals(m.length, 12);
  assertAlmostEquals(m.reduce((a, x) => a + x.bruto, 0), 275, 0.1);
  assertAlmostEquals(m.reduce((a, x) => a + x.liquido, 0), 198, 0.1);
});

Deno.test('entrada a meio do mes, mudanca de taxa e juros recebidos', () => {
  const movs = [
    { data: '2026-12-21', valor: 36500, descricao: 'Incoming transfer' },
    { data: '2027-01-01', valor: 14.4, descricao: 'Interest payment' },
  ];
  const [dez, jan] = jurosPorMes(36514.4, movs, taxas, '2027-01-01', 28);
  assertAlmostEquals(dez.bruto, 2 * 2.5 + 9 * 2.75, 0.01);
  assertEquals([dez.recebido, dez.em_curso], [14.4, false]);
  assertEquals([jan.recebido, jan.em_curso, jan.dias], [null, true, 1]);
});

Deno.test('transferencia entre contas de reserva sai do livro; a que ainda nao chegou fica', () => {
  const movs = [
    { conta: 'bpi', data: '2026-12-18', valor: -980000 }, { conta: 'trade_republic', data: '2026-12-19', valor: 980000 },
    { conta: 'bpi', data: '2026-12-23', valor: -700000 },
  ];
  assertEquals(semTransferenciasInternas(movs), [movs[2]]);
});
