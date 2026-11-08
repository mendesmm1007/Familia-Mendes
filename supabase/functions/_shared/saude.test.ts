import { assert, assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { accruals, altmanZ, piotroski } from './saude.ts';
import { classificar, resumir } from '../api/routes/insiders.ts';
import { limpar } from '../api/routes/teses.ts';
import { cenario } from '../api/routes/credito_revisao.ts';
import type { Ano } from './fundamentais.ts';
import '../../../app/static/js/projeccao.js';

const a0: Ano = { fim: '2024-12-31', moeda: 'USD', receita: 100, lucro_bruto: 60, res_liquido: 10, fco: 12, total_activo: 200, activo_corrente: 80, passivo_corrente: 40, divida_lp: 50, acoes: 10 };
const a1: Ano = { fim: '2025-12-31', moeda: 'USD', receita: 120, lucro_bruto: 75, res_operacional: 20, ebit: 20, res_liquido: 15, fco: 20, total_activo: 210, activo_corrente: 90, passivo_corrente: 40,
  divida_lp: 40, acoes: 10, passivo_total: 100, lucros_retidos: 50, capital_proprio: 110 };

Deno.test('Altman Z com valor de mercado', () => {
  const z = altmanZ(a1, 300);
  const esperado = 1.2 * 50 / 210 + 1.4 * 50 / 210 + 3.3 * 20 / 210 + 0.6 * 300 / 100 + 120 / 210;
  assertAlmostEquals(z.valor!, esperado, 1e-9);
  assertEquals(z.zona, 'segura');
});

Deno.test('Altman Z nao se aplica com capital proprio negativo', () => {
  const z = altmanZ({ ...a1, capital_proprio: -5 }, 300);
  assertEquals(z.valor, null);
  assert(z.motivo!.includes('negativo'));
});

Deno.test('Piotroski: 9 de 9 quando tudo melhora', () => {
  const f = piotroski(a1, a0);
  assertEquals(f.avaliados, 9);
  assertEquals(f.pontos, 9);
});

Deno.test('Piotroski: emissao de accoes e margem a descer tiram pontos', () => {
  const f = piotroski({ ...a1, acoes: 12, lucro_bruto: 60 }, a0);
  assertEquals(f.pontos, 7);
});

Deno.test('Accruals: lucro abaixo da caixa e negativo', () => {
  assertAlmostEquals(accruals(a1).valor!, (15 - 20) / 210, 1e-12);
});

Deno.test('insiders: compras separadas das vendas e de premios', () => {
  assertEquals(classificar('Purchase at price 10.00 per share.'), 'compra');
  assertEquals(classificar('Sale at price 500 per share.'), 'venda');
  assertEquals(classificar('Stock Award(Grant) at price 0.00 per share.'), 'outra');
  const hoje = new Date('2026-11-07T00:00:00Z');
  const r = resumir([
    { transactionText: 'Purchase at price 10', shares: { raw: 100 }, value: { raw: 1000 }, filerName: 'A', filerRelation: 'Chief Executive Officer', startDate: { fmt: '2026-10-01' } },
    { transactionText: 'Sale at price 10', shares: { raw: 50 }, value: { raw: 500 }, filerName: 'B', filerRelation: 'Officer', startDate: { fmt: '2026-09-01' } },
    { transactionText: 'Sale at price 10', shares: { raw: 50 }, value: { raw: 500 }, filerName: 'B', filerRelation: 'Officer', startDate: { fmt: '2025-01-01' } },
    { transactionText: 'Stock Gift', shares: { raw: 5 }, value: { raw: 0 }, filerName: 'C', filerRelation: 'Director', startDate: { fmt: '2026-08-01' } },
  ], [{ name: 'B', positionDirect: { raw: 150 } }], hoje);
  assertEquals(r.compras.n, 1);
  assertEquals(r.vendas.n, 1); // a de 2025 fica fora dos 12 meses
  assertEquals(r.outras, 1);
  assertAlmostEquals(r.maiores_vendas[0].pct_posicao, 0.25, 1e-12);
  assert(r.leitura.includes('gestão de topo'));
});

Deno.test('tese: so aceita estados conhecidos e guarda o resto', () => {
  const d = limpar({ tese: 'antiga', checklist: { vantagem: { estado: 'forte', nota: 'x' } } }, { checklist: { vantagem: { estado: 'invalido' }, preco: { estado: 'fraco', nota: 'sobe pouco' } } });
  assertEquals(d.tese, 'antiga');
  assertEquals(d.checklist.vantagem.estado, 'forte');
  assertEquals(d.checklist.preco, { estado: 'fraco', nota: 'sobe pouco' });
});

Deno.test('credito: prestacao depois da taxa fixa com Euribor + spread', () => {
  const c = cenario(100000, 360, 0.03, 0.007);
  assertAlmostEquals(c.taxa, 0.037, 1e-12);
  const r = 0.037 / 12;
  assertAlmostEquals(c.prestacao, 100000 * r / (1 - Math.pow(1 + r, -360)), 1e-6);
  assertEquals(cenario(100000, 360, -0.01, 0.007).euribor, 0);
});

Deno.test('marcos do capital: meses em que a carteira passa cada valor', () => {
  // deno-lint-ignore no-explicit-any
  const P = (globalThis as any).Projeccao;
  const M = P.marcosCapital({ inicio: '2026-11', capital: 30000, aporte: 1000, retorno: 0, idade_actual: 30, ano_actual: 2026 }, [25000, 50000]);
  assertEquals(M[0].atingido, true);
  assertEquals(M[1].mes, '2028-07'); // 30k + 20 meses x 1k
  assertEquals(M[1].idade, 32);
});
