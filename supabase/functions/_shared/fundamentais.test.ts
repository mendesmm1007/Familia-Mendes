import { assert, assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { cagr, calcular, crescimentoImplicito, fechoEm, soma4, valorDcf, type Ano, type Ttm } from './fundamentais.ts';

Deno.test('valorDcf com g = 0 e perpetuidade sem crescimento e FCF / r', () => {
  assertAlmostEquals(valorDcf(100, 0, 0.1, 0), 1000, 1e-6);
});

Deno.test('crescimentoImplicito inverte o valorDcf', () => {
  const ev = valorDcf(100, 0.12, 0.14);
  assertAlmostEquals(crescimentoImplicito(100, ev, 0.14).g!, 0.12, 1e-6);
  assertEquals(crescimentoImplicito(-5, 1000, 0.14).g, null);
  assertEquals(crescimentoImplicito(100, 1e9, 0.14).limite, 'acima');
});

Deno.test('cagr e fechoEm', () => {
  assertAlmostEquals(cagr(100, 121, 2)!, 0.1, 1e-9);
  assertEquals(cagr(-1, 10, 2), null);
  assertEquals(fechoEm({ '2025-08': 10, '2025-09': 12 }, '2025-09-27'), 12);
  assertEquals(fechoEm({ '2025-08': 10 }, '2025-09-30'), 10);
});

Deno.test('calcular converte moedas e usa o preco do momento', () => {
  const anos: Ano[] = [
    { fim: '2023-12-31', moeda: 'EUR', receita: 100, fcf: 10, acoes: 10, eps: 1, ebitda: 20, preco_fim: 22, fx_fim: 1.1 },
    { fim: '2025-12-31', moeda: 'EUR', receita: 121, fcf: 12, acoes: 10, eps: 1.2, ebitda: 24, preco_fim: 26.4, fx_fim: 1.1 },
  ];
  const ttm: Ttm = { moeda: 'EUR', moeda_preco: 'USD', receita: 130, fcf: 13, eps: 1.3, ebitda: 26, res_operacional: 20, res_liquido: 13, acoes: 10, divida: 5, caixa: 15 };
  const c = calcular(anos, ttm, 28.6, 1.1, 0.14);
  assertAlmostEquals(c.actual.pl!, 20, 1e-9);
  assertAlmostEquals(c.actual.p_fcf!, 20, 1e-9);
  assertAlmostEquals(c.actual.ev!, 286 - 11, 1e-9);
  assertAlmostEquals(c.medias.pl!, 20, 1e-9);
  assertAlmostEquals(c.actual.cagr_receita!, 0.1, 1e-9);
  assertEquals(c.actual.lucro_extra, false);
  assert(c.dcf.g_implicito != null);
});

Deno.test('soma4 so soma trimestres seguidos', () => {
  const q = (d: string, v: number) => ({ asOfDate: d, reportedValue: { raw: v } });
  assertEquals(soma4([q('2025-09-30', 1), q('2025-12-31', 2), q('2026-03-31', 3), q('2026-06-30', 4)]), 10);
  assertEquals(soma4([q('2025-06-30', 1), q('2025-12-31', 2), q('2026-03-31', 3), q('2026-09-30', 4)]), null);
});

Deno.test('mediana dos multiplos ignora o ano anormal', () => {
  const a = (fim: string, eps: number): Ano => ({ fim, moeda: 'USD', receita: 1, eps, acoes: 1, preco_fim: 20, fx_fim: 1 });
  const c = calcular([a('2022-12-31', 1), a('2023-12-31', 1), a('2024-12-31', 0.05)], { moeda: 'USD', moeda_preco: 'USD' }, 20, 1, 0.14);
  assertEquals(c.medias.pl, 20);
});
