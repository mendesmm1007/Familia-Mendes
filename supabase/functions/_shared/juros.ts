// Juros das contas remuneradas: calculados ao dia sobre o saldo e pagos no inicio do mes seguinte
// (Trade Republic). Taxas brutas anuais com data de entrada em vigor.
export interface Taxa { desde: string; taxa_pct: number }
export interface Mov { data: string; valor: number; descricao: string }
export interface MesJuros {
  mes: string; dias: number; saldo_medio: number; bruto: number; liquido: number; recebido: number | null; em_curso: boolean;
}

// Descritivo dos juros recebidos: "Juros Trade Republic" (manual) ou "Interest payment" (extracto). Serve em JS e no ~* do Postgres.
export const JUROS_RECEBIDOS = '^(juros|interest)';
const RE_JUROS = new RegExp(JUROS_RECEBIDOS, 'i');

const r2 = (n: number) => Math.round(n * 100) / 100;
const maisDias = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function taxaEm(taxas: Taxa[], data: string): number {
  return [...taxas].sort((a, b) => a.desde.localeCompare(b.desde)).filter((t) => t.desde <= data).slice(-1)[0]?.taxa_pct ?? 0;
}

// Substitui a taxa com a mesma data ou acrescenta-a ao historico.
export function juntarTaxa(taxas: Taxa[], nova: Taxa): Taxa[] {
  return [...taxas.filter((t) => t.desde !== nova.desde), nova].sort((a, b) => a.desde.localeCompare(b.desde));
}

// Um registo por mes desde a primeira taxa conhecida ate hoje (inclusive). `saldo` e o saldo actual em EUR.
export function jurosPorMes(saldo: number, movs: Mov[], taxas: Taxa[], hoje: string, irsPct: number): MesJuros[] {
  const inicio = taxas.map((t) => t.desde).sort()[0];
  if (!inicio || inicio > hoje) return [];
  const porDia = new Map<string, number>();
  for (const m of movs) porDia.set(m.data, (porDia.get(m.data) ?? 0) + m.valor);
  // Saldo no fim da vespera do inicio, recuando a partir do saldo actual.
  let s = saldo - movs.filter((m) => m.data >= inicio).reduce((a, m) => a + m.valor, 0);
  const meses = new Map<string, { dias: number; soma: number; bruto: number }>();
  for (let d = inicio; d <= hoje; d = maisDias(d, 1)) {
    s += porDia.get(d) ?? 0;
    const k = d.slice(0, 7);
    const m = meses.get(k) ?? meses.set(k, { dias: 0, soma: 0, bruto: 0 }).get(k)!;
    m.dias++;
    m.soma += s;
    m.bruto += Math.max(0, s) * taxaEm(taxas, d) / 100 / 365;
  }
  return [...meses.entries()].map(([mes, m]) => {
    const seguinte = maisDias(`${mes}-28`, 4).slice(0, 7);
    const pagos = movs.filter((x) => x.data.slice(0, 7) === seguinte && x.valor > 0 && RE_JUROS.test(x.descricao));
    return {
      mes, dias: m.dias, saldo_medio: r2(m.soma / m.dias), bruto: r2(m.bruto), liquido: r2(m.bruto * (1 - irsPct / 100)),
      recebido: pagos.length ? r2(pagos.reduce((a, x) => a + x.valor, 0)) : null, em_curso: mes === hoje.slice(0, 7),
    };
  });
}

// Transferencias entre as proprias contas de reserva (valor simetrico, ate 4 dias): nao mexem no total da reserva.
export function semTransferenciasInternas<T extends { conta: string; data: string; valor: number }>(movs: T[]): T[] {
  const fora = new Set<T>();
  for (const a of movs.filter((m) => m.valor < 0)) {
    const b = movs.find((m) => !fora.has(m) && m.conta !== a.conta && m.valor === -a.valor &&
      Math.abs(Date.parse(m.data) - Date.parse(a.data)) <= 4 * 86400000);
    if (b) { fora.add(a); fora.add(b); }
  }
  return movs.filter((m) => !fora.has(m));
}
