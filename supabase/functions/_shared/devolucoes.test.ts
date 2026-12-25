import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { livre, pontuar, valorALigar, type Linha } from './devolucoes.ts';

const l = (id: number, data: string, valor: number, ligado = 0, a_receber: number | null = null): Linha => ({ id, data, valor, ligado, a_receber, descricao: '' });

Deno.test('liga so ate ao valor da despesa; o excesso fica livre', () => {
  assertEquals(valorALigar(l(1, '2026-08-10', 3800), l(2, '2026-08-10', -3747), null), 3747);
});
Deno.test('varias devolucoes somam ate ao total e depois recusa', () => {
  assertEquals(valorALigar(l(1, '2026-09-25', 541), l(2, '2026-09-25', -3353, 3000), null), 353);
  assertEquals(typeof valorALigar(l(1, '2026-09-25', 541), l(2, '2026-09-25', -3353, 3353), null), 'string');
});
Deno.test('recusa sinais trocados e valores acima do maximo', () => {
  assertEquals(typeof valorALigar(l(1, '2026-09-25', -541), l(2, '2026-09-25', -3353), null), 'string');
  assertEquals(typeof valorALigar(l(1, '2026-09-25', 541), l(2, '2026-09-25', 3353), null), 'string');
  assertEquals(typeof valorALigar(l(1, '2026-09-25', 541), l(2, '2026-09-25', -3353), 600), 'string');
  assertEquals(valorALigar(l(1, '2026-09-25', 541), l(2, '2026-09-25', -3353), 200), 200);
});
Deno.test('sugere primeiro a metade certa e o que esta a aguardar devolucao', () => {
  const dev = l(1, '2026-09-29', 2725);
  assertEquals(pontuar(dev, l(2, '2026-09-27', -5450)) < pontuar(dev, l(3, '2026-09-29', -4100)), true);
  assertEquals(pontuar(dev, l(4, '2026-09-10', -9000, 0, 2725)) < pontuar(dev, l(2, '2026-09-27', -5450)), true);
  assertEquals(livre(l(1, '2026-09-29', 2725, 2725)), 0);
});
