import { assertAlmostEquals, assertEquals } from 'jsr:@std/assert@1';
import { analisar, mediaMovel } from './tecnico.ts';
import { ciclica, fcfPorInvestimento } from './avaliacao.ts';

const dia = (i: number) => new Date(Date.UTC(2024, 0, 1) + i * 86400e3).toISOString().slice(0, 10);

Deno.test('media movel simples', () => {
  const m = mediaMovel([1, 2, 3, 4].map((c, i) => ({ d: dia(i), c })), 2);
  assertEquals(m, [null, 1.5, 2.5, 3.5]);
});

Deno.test('queda e recuperacao: abaixo de todas e depois recupera a de 50 dentro do nivel', () => {
  const s = [];
  for (let i = 0; i < 260; i++) s.push({ d: dia(i), c: 100 });
  for (let i = 0; i < 40; i++) s.push({ d: dia(260 + i), c: 100 - i });
  for (let i = 0; i < 40; i++) s.push({ d: dia(300 + i), c: 61 + i * 0.8 });
  const r = analisar(s, [90, 80]);
  assertEquals(r.pontos.some((p) => p.sinal === 'a recuperar a média de 50'), true);
  assertEquals(r.pontos.every((p) => p.c <= 90), true);
});

Deno.test('fcf negativo por capex conta como investimento', () => {
  const H = [{ fim: '2022', margem_op: 0.2, fcf: 10, fco: 30, capex: -20 }, { fim: '2023', margem_op: 0.2, fcf: 12, fco: 32, capex: -20 },
    { fim: '2024', margem_op: 0.2, fcf: -5, fco: 35, capex: -40 }];
  const r = fcfPorInvestimento(H);
  assertEquals(r.anos, ['2024']);
  assertAlmostEquals(r.ultimo!.capex_vs_mediana, 1, 1e-9);
});

Deno.test('ciclica em pico pelo sector e pela margem', () => {
  const H = [0.1, 0.05, 0.3].map((m) => ({ margem_op: m, fcf: 1 }));
  const c = ciclica('Technology', 'Semicondutores', 0.3, H)!;
  assertEquals(c.motivo, 'sector e margem variável');
  assertEquals(c.pico, true);
  assertEquals(ciclica('Software', '', 0.3, [0.3, 0.31, 0.3].map((m) => ({ margem_op: m, fcf: 1 }))), null);
});
