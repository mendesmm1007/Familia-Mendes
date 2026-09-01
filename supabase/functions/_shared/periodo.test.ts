// Testes do helper de mês financeiro. Espelha scripts/test_periodo.py.
// Correr com: ~/.deno/bin/deno test supabase/functions/_shared/periodo.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  feriadosPt, diaPagamento, mesFinanceiroBounds, mesFinanceiroRotulo,
  mesFinanceiroAnterior, mesFinanceiroSeguinte, labelMesFinanceiroPt,
} from './periodo.ts';

Deno.test('dia 21 em dia útil normal (2026-01)', () => {
  assertEquals(diaPagamento(2026, 1), '2026-01-21');
});

Deno.test('dia 21 a fim-de-semana (2026-02, sábado)', () => {
  assertEquals(diaPagamento(2026, 2), '2026-02-20');
});

Deno.test('dia 21 a fim-de-semana (2027-11, domingo)', () => {
  assertEquals(diaPagamento(2027, 11), '2027-11-19');
});

Deno.test('10 Junho está nos feriados fixos', () => {
  assertEquals(feriadosPt(2027).has('2027-06-10'), true);
});

Deno.test('Sexta-feira Santa e Corpo de Deus 2026 estão nos feriados (Páscoa = 5 Abril)', () => {
  const feriados = feriadosPt(2026);
  assertEquals(feriados.has('2026-04-03'), true); // Páscoa - 2
  assertEquals(feriados.has('2026-06-04'), true); // Páscoa + 60
});

Deno.test('mesFinanceiroBounds(2026-01) wraparound Dezembro/Janeiro', () => {
  const [inicio, fim] = mesFinanceiroBounds('2026-01');
  assertEquals(inicio, diaPagamento(2025, 12));
  assertEquals(fim, diaPagamento(2026, 1));
});

Deno.test('roundtrip mesFinanceiroRotulo nos extremos do bounds', () => {
  for (const anoMes of ['2026-01', '2026-03', '2026-04', '2026-12', '2027-06']) {
    const [inicio, fim] = mesFinanceiroBounds(anoMes);
    const fimIncl = new Date(new Date(fim + 'T00:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);
    assertEquals(mesFinanceiroRotulo(inicio), anoMes);
    assertEquals(mesFinanceiroRotulo(fimIncl), anoMes);
  }
});

Deno.test('exemplo do enunciado: 21 Mar a 20 Abr = 2026-04', () => {
  const [inicio, fim] = mesFinanceiroBounds('2026-04');
  assertEquals(inicio, diaPagamento(2026, 3));
  assertEquals(fim, diaPagamento(2026, 4));
  assertEquals(mesFinanceiroRotulo('2026-03-25'), '2026-04');
  assertEquals(mesFinanceiroRotulo('2026-03-15'), '2026-03');
});

Deno.test('mesFinanceiroAnterior / mesFinanceiroSeguinte', () => {
  assertEquals(mesFinanceiroAnterior('2026-01'), '2025-12');
  assertEquals(mesFinanceiroSeguinte('2025-12'), '2026-01');
  assertEquals(mesFinanceiroAnterior('2026-07'), '2026-06');
  assertEquals(mesFinanceiroSeguinte('2026-07'), '2026-08');
});

Deno.test('label 2026-04 contém Abril', () => {
  const label = labelMesFinanceiroPt('2026-04');
  assertEquals(label.includes('Abril'), true);
});

// Paridade cruzada com scripts/test_periodo.py (mesmos casos, mesmos resultados)
Deno.test('paridade com Python: bounds 2026-04', () => {
  const [inicio, fim] = mesFinanceiroBounds('2026-04');
  assertEquals(inicio, '2026-03-20'); // ver output de scripts/test_periodo.py
  assertEquals(fim, '2026-04-21');
});
