import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { categoriaDe, categoriaPreco, escala, medianasSector, peg, scoreQualidade, sinalJf, sinalMultiplos } from './avaliacao.ts';
import { beta, custoLiquidez } from './risco.ts';

const PESOS = { crescimento: 30, rentabilidade: 35, solidez: 25, accionista: 10 };

Deno.test('escala linear e invertida', () => {
  assertAlmostEquals(escala(0.075, 0, 0.15)!, 0.5, 1e-9);
  assertEquals(escala(0.2, 0, 0.15), 1);
  assertAlmostEquals(escala(0.005, 0.03, -0.02)!, 0.5, 1e-9);
});

Deno.test('score de qualidade: empresa perfeita da 100 e sem dados suficientes da null', () => {
  const A = { cagr_receita: 0.2, cagr_fcf_acao: 0.2, roic: 0.3, margem_op: 0.35, divida_liq_ebitda: -1, var_acoes: -0.03 };
  const H = [{ margem_op: 0.3, fcf: 1 }, { margem_op: 0.35, fcf: 2 }];
  assertEquals(scoreQualidade(A, H, PESOS).score, 100);
  const vazio = { cagr_receita: null, cagr_fcf_acao: null, roic: null, margem_op: 0.2, divida_liq_ebitda: null, var_acoes: null };
  assertEquals(scoreQualidade(vazio, [], PESOS).score, null);
});

Deno.test('categoria de preco: zona de compra e muito barata; pesos renormalizados', () => {
  assertEquals(categoriaDe(sinalJf(0.30)), 'muito barata');
  assertEquals(categoriaDe(sinalJf(0)), 'neutra');
  assertEquals(categoriaDe(sinalJf(-0.5)), 'muito cara');
  const c = categoriaPreco({ jf: null, proprio: 1, sector: 0 }, { jf: 0.5, proprio: 0.25, sector: 0.25 });
  assertAlmostEquals(c.valor!, 0.5, 1e-9);
  assertEquals(c.categoria, 'barata');
});

Deno.test('multiplos face a referencia e sector sem a propria empresa', () => {
  const s = sinalMultiplos({ pl: 17, p_fcf: 17, ev_ebitda: null }, { pl: 20, p_fcf: 20 });
  assertAlmostEquals(s.sinal!, 1, 1e-9);
  const m = { pl: 10, p_fcf: 10, ev_ebitda: 10 };
  assertEquals(medianasSector('A', [{ ticker: 'A', m }, { ticker: 'B', m }]), null);
  assertEquals(medianasSector('A', [{ ticker: 'A', m }, { ticker: 'B', m }, { ticker: 'C', m: { pl: 30, p_fcf: 30, ev_ebitda: 30 } }])?.pl, 20);
});

Deno.test('PEG usa a media do crescimento esperado', () => {
  assertAlmostEquals(peg(30, 0.1, 0.2).peg!, 2, 1e-9);
  assertEquals(peg(30, -0.1, null).peg, null);
});

Deno.test('beta e custo da liquidez', () => {
  const b: Record<string, number> = {}, a: Record<string, number> = {};
  let vb = 100, va = 100;
  for (let i = 0; i < 30; i++) { const r = (i % 2 ? 0.03 : -0.02); vb *= 1 + r; va *= 1 + 2 * r; const k = `2024-${String(i).padStart(2, '0')}`; b[k] = vb; a[k] = va; }
  assertAlmostEquals(beta(a, b).beta!, 2, 1e-9);
  const c = custoLiquidez([{ data: '2026-01-01', valor: 100 }], [{ d: '2026-01-01', c: 10 }, { d: '2026-06-01', c: 12 }])!;
  assertEquals(c.liquidez, 100);
  assertAlmostEquals(c.no_indice, 120, 1e-9);
});
