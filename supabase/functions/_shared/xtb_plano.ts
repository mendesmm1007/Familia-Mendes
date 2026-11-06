import { sql } from './db.ts';

// Caixa por investir dentro do Plano de Investimento da XTB (conta EUR). A XTB nao o mostra
// nos fundos livres: conta como carteira e sai da liquidez. saldos_corretora guarda o caixa total.
export async function caixaPlanoXtb(): Promise<number> {
  try {
    const [r] = await sql<{ v: number }[]>`
      SELECT coalesce(sum(valor), 0)::float8 AS v FROM movimentos_corretora WHERE corretora = 'xtb' AND moeda = 'EUR' AND produto = 'plano'`;
    return Math.round(Math.max(0, Number(r?.v ?? 0)) * 100) / 100;
  } catch {
    return 0;
  }
}
