import { assertEquals } from 'jsr:@std/assert@1';
import { juntarPesos } from './transparencia_viva.ts';

Deno.test('Yahoo prevalece; manuais ficam para quem nao esta nos 10 maiores; GOOG+GOOGL somam', () => {
  const p = juntarPesos({ 'SXR8.DE': { Nvidia: 7.5, Netflix: 0.9 } },
    { 'SXR8.DE': [{ simbolo: 'NVDA', pct: 7.9 }, { simbolo: 'GOOGL', pct: 2.1 }, { simbolo: 'GOOG', pct: 1.8 }, { simbolo: 'XOM', pct: 1 }] });
  assertEquals(p['SXR8.DE'], { Nvidia: 7.9, Netflix: 0.9, Alphabet: 3.9 });
});
