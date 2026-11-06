import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import '../../../app/static/js/raiox.js';

// deno-lint-ignore no-explicit-any
const R = (globalThis as any).RaioX;
const perfil = (s: Record<string, number>, r: Record<string, number>) => ({ sectores: s, regioes: r });
const D = {
  limites: { max_empresas: 8, max_por_empresa_pct: 10, apara_acima_pct: 12, max_por_tema_pct: 25, tecnologia_max_pct: 50, nucleo_max_pct: 40, temas: {} },
  pesos_etf: { 'SXR8.DE': { Nvidia: 10 } }, empresa_xtb: { 'NVDA.US': 'Nvidia' },
  posicoes: [
    { ticker: 'SXR8.DE', radar: 'SXR8', grupo: 'nucleo', valor: 600, tech: 0.3, perfil: perfil({ technology: 30, financial_services: 70 }, { EUA: 100 }) },
    { ticker: 'NVDA.US', radar: 'NVDA', grupo: 'individual', valor: 400, tech: 1, perfil: perfil({ technology: 100 }, { EUA: 100 }) },
  ],
  universo: [{ t: 'KO', nome: 'Coca-Cola', tech: false, perfil: perfil({ consumer_defensive: 100 }, { EUA: 100 }), score: 60, preco_valor: 0, desconto: 0.1 }],
};
const U = { NVDA: { t: 'NVDA', score: 90, preco_valor: 2 }, KO: D.universo[0] };

Deno.test('exposicao e limites por transparencia', () => {
  const ex = R.exposicao(D.posicoes);
  assertAlmostEquals(Object.fromEntries(ex.sectores).technology, 58, 1e-9);
  const li = R.limites(D.posicoes, D);
  assertAlmostEquals(li.max_empresa[1], 46, 1e-9); // 40% directo + 6% dentro do SXR8
  assertAlmostEquals(li.tech, 58, 1e-9);
  assertAlmostEquals(li.nucleo, 60, 1e-9);
});

Deno.test('eixos: qualidade e preco das individuais; simulacao junta a empresa', () => {
  const e = R.eixos(D.posicoes, D, U);
  assertAlmostEquals(e.qualidade.pontos, 22.5, 1e-9);
  assertAlmostEquals(e.preco.pontos, 25, 1e-9);
  const pos = R.simular(D, 'KO', 1000);
  assertEquals(pos.length, 3);
  const depois = R.limites(pos, D);
  assertAlmostEquals(depois.tech, 29, 1e-9);
  assertEquals(depois.individuais, 2);
  assertEquals(R.simular(D, 'NVDA', 100).find((p: { radar: string }) => p.radar === 'NVDA').valor, 500);
});
