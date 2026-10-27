// A empregada e paga em numerario: no balanco de cada mes financeiro assume-se um valor fixo
// em "Empregada", lancado no ultimo dia do mes e tirado aos "Levantamentos". Os movimentos do
// banco ficam intactos e o total gasto do mes nao muda; so a reparticao por categoria muda.
import { sql } from './db.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroSeguinte } from './periodo.ts';

export const EMPREGADA_MENSAL_CENTIMOS = 6400;
export const EMPREGADA_DESDE = '2026-01';

export interface CatsEmpregada { empregada: { id: number; nome: string; cor: string }; levantamentos: { id: number; nome: string; cor: string } }

export async function catsEmpregada(): Promise<CatsEmpregada | null> {
  const rows = await sql<{ id: number; nome: string; cor: string }[]>`
    SELECT id, nome, cor FROM categorias WHERE tipo = 'saida' AND nome IN ('Empregada', 'Levantamentos')`;
  const empregada = rows.find((r) => r.nome === 'Empregada');
  const levantamentos = rows.find((r) => r.nome === 'Levantamentos');
  return empregada && levantamentos ? { empregada, levantamentos } : null;
}

function diaAnterior(isoStr: string): string {
  return new Date(Date.parse(isoStr + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
}

// Quantos meses financeiros tem o ultimo dia em [ini, fim).
export function mesesComEmpregada(ini: string, fim: string): number {
  if (fim <= ini) return 0;
  let n = 0;
  for (let m = mesFinanceiroRotulo(ini); m <= mesFinanceiroRotulo(diaAnterior(fim)); m = mesFinanceiroSeguinte(m)) {
    if (m < EMPREGADA_DESDE) continue;
    const ultimo = diaAnterior(mesFinanceiroBounds(m)[1]);
    if (ultimo >= ini && ultimo < fim) n += 1;
  }
  return n;
}

// Passa `valor` de uma chave para a outra num mapa de totais por categoria (mesmo sinal do mapa).
export function moverParaEmpregada<K>(mapa: Map<K, number>, levantamentos: K, empregada: K, valor: number): void {
  if (!valor) return;
  mapa.set(empregada, (mapa.get(empregada) ?? 0) + valor);
  mapa.set(levantamentos, (mapa.get(levantamentos) ?? 0) - valor);
}
