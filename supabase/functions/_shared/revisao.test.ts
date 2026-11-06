import { assertEquals } from 'jsr:@std/assert@1';
import { avaliarPosicao, trimestresEmQueda, type Entrada } from './revisao.ts';

const base: Entrada = {
  ticker: 'X', peso_directo: 5, peso_transparencia: 5, score: 80, preco: 0, categoria: 'neutra', roic: 0.2, var_acoes: -0.01,
  anos: [{ fim: '2023-12-31', receita: 100, margem_op: 0.3, fcf_acao: 1 }, { fim: '2024-12-31', receita: 110, margem_op: 0.3, fcf_acao: 1.1 }, { fim: '2025-12-31', receita: 120, margem_op: 0.31, fcf_acao: 1.2 }],
  trimestres: [], veredicto: null, tem_ficha: true, limite_directo: 12, limite_empresa: 10,
};

Deno.test('sem sinais: manter (tese fica como pergunta)', () => {
  const r = avaliarPosicao(base, [], false);
  assertEquals(r.resultado, 'Manter');
  assertEquals(r.regras[0].estado, 'pergunta');
});

Deno.test('deterioracao: um sinal isolado e atencao, dois aplicam-se', () => {
  assertEquals(avaliarPosicao({ ...base, roic: 0.08 }, [], false).regras[1].estado, 'atencao');
  const r = avaliarPosicao({ ...base, roic: 0.08, var_acoes: 0.03 }, [], false);
  assertEquals(r.regras[1].estado, 'aplica');
  assertEquals(r.resultado, 'Rever');
});

Deno.test('trimestres seguidos abaixo do ano anterior', () => {
  const t = [{ fim: '2025-03-31', receita: 10 }, { fim: '2025-06-30', receita: 10 }, { fim: '2026-03-31', receita: 9 }, { fim: '2026-06-30', receita: 9 }];
  assertEquals(trimestresEmQueda(t), 2);
});

Deno.test('peso directo acima de 12% aplica-se; alternativa melhor respeita a tecnologia', () => {
  assertEquals(avaliarPosicao({ ...base, peso_directo: 13, peso_transparencia: 15 }, [], false).regras[3].estado, 'aplica');
  const c = [{ t: 'Y', nome: 'Y', score: 85, preco: 2, categoria: 'muito barata', desconto: 0.35, tech: true }];
  assertEquals(avaliarPosicao(base, c, false).regras[4].estado, 'atencao');
  assertEquals(avaliarPosicao(base, c, true).regras[4].estado, 'ok');
});
