import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import '../../../app/static/js/projeccao.js';
import { plano, saldoNoMes, type Credito } from './amortizacao.ts';

// deno-lint-ignore no-explicit-any
const P = (globalThis as any).Projeccao;
const b = { taxa_pct: 2.85, prazo_meses: 480, fim_taxa_fixa: '2029-10', taxa_variavel_pct: 2.85 };
const H: Credito = { capital: 234000, inicio: '2026-10-13', d: { ...b, prestacao: 822 } };
const R: Credito = { capital: 70000, inicio: '2026-10-13', d: { ...b, prestacao: 246 } };
const divRef: Record<string, number> = {}, divTot: Record<string, number> = {};
const pH = plano(H), pR = plano(R);
for (let i = 0; i <= 480; i++) {
  const m = P.somaMeses('2026-11', i);
  divRef[m] = saldoNoMes(R, m, pR);
  divTot[m] = saldoNoMes(H, m, pH) + divRef[m];
}
const base = {
  inicio: '2026-11', capital: 18238, aporte: 1000, aporte_temp: { mensal: 1900, ate: '2027-03' },
  retorno: 0.14, inflacao: 0.025, swr: 0.04, alvo_mensal: 3000, alvo_ym: '2041-11',
  reserva: { banco: 63710, chao: 18000, livre: 45710 }, divida_ref: divRef, divida_total: divTot,
  casa: 419000, veiculos: 9500, idade_actual: 30, ano_actual: 2026, marcos: ['2026-12', '2030-12', '2041-11'],
};

Deno.test('reserva fora: valores do layout aprovado', () => {
  const r = P.projectar({ ...base, modo: 'fora' });
  assertAlmostEquals(r.capital_alvo, 714257, 2);
  assertAlmostEquals(r.real_alvo, 493170, 2);
  assertEquals(Math.round(r.cobre_alvo), 1644);
  assertEquals(r.aportes, 183600);
  assertEquals(r.fi, '2047-01');
  assertEquals(r.idade_fi, 51);
});

Deno.test('reserva liquida da divida e investida', () => {
  const l = P.projectar({ ...base, modo: 'liquida' });
  assertEquals(Math.round(l.cobre_alvo), 1671);
  assertEquals(l.fi, '2046-11');
  const i = P.projectar({ ...base, modo: 'investida' });
  assertAlmostEquals(i.capital_alvo, 1006540, 2);
  assertEquals(Math.round(i.cobre_alvo), 2317);
  assertEquals(i.fi, '2044-01');
});

Deno.test('balanco projectado', () => {
  const r = P.projectar({ ...base, modo: 'fora' });
  const dez26 = r.balanco.find((x: { mes: string }) => x.mes === '2026-12');
  assertAlmostEquals(dez26.capital_proprio, 209241, 2);
  const fim = r.balanco.find((x: { mes: string }) => x.mes === '2041-11');
  assertAlmostEquals(fim.divida, 225872, 2);
});
