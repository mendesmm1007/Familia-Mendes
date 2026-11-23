import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { aportesMensais, simular } from './comportamento.ts';

const O = { inflacao: 0.02, queda_panico: 0.25, meses_fora: 12, melhores_dias: 2 };
const dia = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * 86400e3).toISOString().slice(0, 10);

Deno.test('queda e recuperacao: sempre > pior dia > panico; falhar melhores dias custa', () => {
  const s = [];
  for (let i = 0; i < 1100; i++) s.push({ d: dia(i), c: i < 400 ? 100 + i * 0.1 : i < 460 ? 140 - (i - 400) : i < 470 ? 80 + (i - 460) * 3 : 110 + (i - 470) * 0.1 });
  const r = simular(s, aportesMensais('2020-01-01', '2022-12-01', 100), O)!;
  const v = Object.fromEntries(r.cenarios.map((c) => [c.chave, c.valor]));
  assertEquals(r.cenarios[0].investido, 3600);
  assertEquals(v.sempre > v.pior && v.pior > v.banco, true);
  assertEquals(v.panico < v.sempre, true);
  assertEquals(v.sem_melhores < v.sempre, true);
  assertEquals(r.panico.length, 1);
});

Deno.test('banco em euros de hoje', () => {
  const s = [{ d: '2020-01-01', c: 1 }, { d: '2021-01-01', c: 1 }];
  const r = simular(s, [{ data: '2020-01-01', valor: 1000 }], O)!;
  assertAlmostEquals(r.cenarios[0].valor, 1000 / 1.02, 0.5);
});
