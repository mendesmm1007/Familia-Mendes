import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { plano, prestacaoFrancesa, resumo, saldoNoMes, type Credito } from './amortizacao.ts';

const base = { taxa_pct: 2.85, prazo_meses: 480, fim_taxa_fixa: '2029-10', taxa_variavel_pct: 2.85 };
const hab: Credito = { capital: 234000, inicio: '2026-10-13', d: { ...base, prestacao: 822 } };
const ref: Credito = { capital: 70000, inicio: '2026-10-13', d: { ...base, prestacao: 246 } };

Deno.test('prestacao francesa de 304k a 2,85% em 40 anos', () => {
  assertAlmostEquals(prestacaoFrancesa(304000, 2.85, 480), 1062.16, 0.01);
});

Deno.test('saldo dos dois creditos nos marcos', () => {
  const t = (ym: string) => saldoNoMes(hab, ym) + saldoNoMes(ref, ym);
  assertEquals(Math.round(t('2026-10')), 304000);
  assertAlmostEquals(t('2027-10'), 299793, 2);
  assertAlmostEquals(t('2029-10'), 291012, 2);
  assertAlmostEquals(t('2036-10'), 256024, 2);
});

Deno.test('primeira prestacao: juros e capital', () => {
  const r = resumo(hab, '2026-11-04');
  assertEquals(r.saldo, 234000);
  assertAlmostEquals(r.juros_mes, 555.75, 0.01);
  assertAlmostEquals(r.capital_mes, 266.25, 0.01);
});

Deno.test('depois da taxa fixa recalcula a prestacao e acaba no prazo', () => {
  const p = plano({ ...ref, d: { ...ref.d, taxa_variavel_pct: 3.5 } });
  const antes = p.find((m) => m.mes === '2029-10')!, depois = p.find((m) => m.mes === '2029-11')!;
  assertEquals(antes.taxa_pct, 2.85);
  assertEquals(depois.taxa_pct, 3.5);
  assertEquals(p[p.length - 1].saldo, 0);
  assertEquals(p.length <= 480, true);
});

Deno.test('a prestacao conta a partir do dia de vencimento', () => {
  assertEquals(resumo(hab, '2026-11-12').saldo, 234000);
  assertAlmostEquals(resumo(hab, '2026-11-13').saldo, 234000 - 266.25, 0.01);
});
