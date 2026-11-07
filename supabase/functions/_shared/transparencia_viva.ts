// Pesos das empresas dentro dos ETF: os 10 maiores do Yahoo (guardados em perfil_activos.holdings, com data)
// prevalecem; os pesos manuais de PESOS_ETF continuam a contar as empresas que nao estao nesses 10.
import { sql } from './db.ts';
import { PESOS_ETF, RADAR_EMPRESA } from './transparencia.ts';

export function juntarPesos(manual: Record<string, Record<string, number>>, yahoo: Record<string, { simbolo: string; pct: number }[]>): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const etf of new Set([...Object.keys(manual), ...Object.keys(yahoo)])) {
    const y: Record<string, number> = {};
    for (const h of yahoo[etf] ?? []) {
      const emp = RADAR_EMPRESA[h.simbolo.replace(/\..*$/, '').toUpperCase()];
      if (emp) y[emp] = Math.round(((y[emp] ?? 0) + h.pct) * 100) / 100;
    }
    out[etf] = { ...(manual[etf] ?? {}), ...y };
  }
  return out;
}

export async function pesosEtfActuais(): Promise<{ pesos: Record<string, Record<string, number>>; datas: Record<string, string> }> {
  const rows = await sql<{ simbolo: string; dados: { holdings?: { simbolo: string; pct: number }[]; data?: string } }[]>`
    SELECT simbolo, dados FROM perfil_activos WHERE dados ? 'holdings'`.catch(() => []);
  const y = Object.fromEntries(rows.map((r) => [r.simbolo, r.dados.holdings ?? []]));
  return { pesos: juntarPesos(PESOS_ETF, y), datas: Object.fromEntries(rows.map((r) => [r.simbolo, r.dados.data ?? ''])) };
}
