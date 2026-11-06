import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { avaliar, homologo, resumoTrimestre, soma4t, type Trimestre } from './resultados.ts';
import { juntarResultados, validarResultados } from '../api/routes/contexto.ts';

const q = (fim: string, receita: number, eps: number, op: number, fcf: number): Trimestre => ({ fim, moeda: 'USD', receita, eps, res_operacional: op, fcf, acoes: 10 });
const T = [q('2025-09-30', 100, 1, 30, 20), q('2025-12-31', 110, 1.1, 33, 22), q('2026-03-31', 105, 1, 30, 21), q('2026-06-30', 115, 1.2, 36, 25), q('2026-09-30', 120, 1.3, 40, 26)];

Deno.test('homologo encontra o mesmo trimestre do ano anterior', () => {
  assertEquals(homologo(T, '2026-09-30')?.fim, '2025-09-30');
  assertEquals(homologo(T, '2026-06-30'), null);
});

Deno.test('soma4t so soma 4 trimestres seguidos', () => {
  assertAlmostEquals(soma4t(T, '2026-09-30', 'eps')!, 4.6, 1e-9);
  assertEquals(soma4t(T, '2026-03-31', 'eps'), null);
});

Deno.test('resumoTrimestre calcula surpresa, crescimento e margem', () => {
  const r = resumoTrimestre(T, '2026-09-30', { real: 1.3, est: 1.25 }, 118)!;
  const v = Object.fromEntries(r.indicadores.map((i) => [i.k, i]));
  assertAlmostEquals(v.eps_surpresa.v!, 0.04, 1e-9);
  assertEquals(v.eps_surpresa.av, 'positivo');
  assertAlmostEquals(v.receita_yoy.v!, 0.2, 1e-9);
  assertAlmostEquals(v.margem_op_var.v!, 40 / 120 - 0.3, 1e-9);
  assertEquals(avaliar(-0.03, 0.02, -0.02), 'negativo');
});

Deno.test('textos da rotina: validacao e juncao por trimestre', () => {
  assertEquals(validarResultados({ empresas: { MSFT: [{ trimestre_fim: '2026-09-30', guidance: { estado: 'subiu' } }] } }), null);
  assertEquals(typeof validarResultados({ empresas: { MSFT: [{ trimestre_fim: '30/09/2026' }] } }), 'string');
  const j = juntarResultados({ empresas: { MSFT: [{ trimestre_fim: '2026-06-30', conclusao: 'a' }], AAPL: [{ trimestre_fim: '2026-06-27' }] } },
    { empresas: { MSFT: [{ trimestre_fim: '2026-09-30', conclusao: 'b' }] } }) as { empresas: Record<string, { trimestre_fim: string }[]> };
  assertEquals(j.empresas.MSFT.map((r) => r.trimestre_fim), ['2026-09-30', '2026-06-30']);
  assertEquals(j.empresas.AAPL.length, 1);
});

Deno.test('completar preenche accoes e EPS do ultimo trimestre', async () => {
  const { completar } = await import('../api/routes/resultados.ts');
  const c = completar([{ fim: '2026-06-30', moeda: 'USD', acoes: 10, eps: 1, res_liquido: 10 }, { fim: '2026-09-30', moeda: 'USD', res_liquido: 12 }]);
  assertEquals(c[1].acoes, 10);
  assertEquals(c[1].eps, 1.2);
});
