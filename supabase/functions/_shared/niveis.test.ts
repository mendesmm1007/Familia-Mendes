import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { calcularNiveis, volatilidade, type RegrasNiveis } from './niveis.ts';

const R: RegrasNiveis = { minimo_plano: 0.3, qual_alta: 75, qual_media: 60, inicio_media: 0.35, vol_baixa_ate: 0.25, vol_alta_desde: 0.4,
  esp_alta: [0.05, 0.08, 0.12], esp_media: [0.07, 0.1, 0.15] };

Deno.test('qualidade alta e volatilidade alta: 4 niveis a 30/42/54/66', () => {
  const n = calcularNiveis({ score: 85 }, 0.5, 100, 60, R);
  assertEquals(n.niveis.length, 4);
  n.niveis.forEach((x, i) => assertAlmostEquals(x.desconto, [0.3, 0.42, 0.54, 0.66][i], 1e-9));
  assertEquals(n.actual, 1);
  assertAlmostEquals(n.proximo!.preco!, 58, 1e-9);
});

Deno.test('qualidade media comeca a 35% com 3 niveis; baixa nao entra', () => {
  const m = calcularNiveis({ score: 65 }, 0.2, 100, 90, R);
  assertEquals(m.niveis.map((x) => Math.round(x.desconto * 100)), [35, 42, 49]);
  assertEquals(m.actual, 0);
  assertEquals(calcularNiveis({ score: 50 }, 0.2, 100, 50, R).elegivel, false);
});

Deno.test('ajuste manual nunca fica acima do minimo do plano', () => {
  const n = calcularNiveis({ score: 90 }, 0.2, 100, 100, R, { descontos: [0.2, 0.4], razao: 'x' });
  assertEquals(n.niveis.map((x) => x.desconto), [0.3, 0.4]);
});

Deno.test('volatilidade anual e queda maxima', () => {
  const f: Record<string, number> = {};
  for (let i = 0; i < 40; i++) f[`20${20 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`] = i % 2 ? 110 : 100;
  const v = volatilidade(f);
  assertEquals(v.meses, 36);
  assertAlmostEquals(v.queda_max!, 1 - 100 / 110, 1e-9);
  assertEquals(v.vol! > 0.3, true);
});
