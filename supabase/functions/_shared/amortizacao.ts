// Amortizacao de creditos pelo metodo frances (prestacao constante).
// Taxa fixa ate `fim_taxa_fixa` (YYYY-MM); depois recalcula a prestacao com `taxa_variavel_pct`
// sobre o capital em divida e o prazo que falta.

export interface DetalhesCredito {
  taxa_pct: number;
  prazo_meses: number;
  fim_taxa_fixa?: string | null;
  taxa_variavel_pct?: number | null;
  spread_pct?: number | null;
  indexante?: string | null;
  prestacao?: number | null;
  seguros?: Record<string, number> | null;
  finalidade?: string | null;
  // Credito que substituiu outro do mesmo valor (refinanciamento da casa): conta antes do inicio.
  substitui_anterior?: boolean | null;
}

export interface Credito { capital: number; inicio: string; d: DetalhesCredito }

export interface Mes { n: number; mes: string; taxa_pct: number; prestacao: number; juros: number; capital: number; saldo: number }

export function prestacaoFrancesa(capital: number, taxaPct: number, meses: number): number {
  if (meses <= 0) return capital;
  const r = taxaPct / 100 / 12;
  return r === 0 ? capital / meses : capital * r / (1 - Math.pow(1 + r, -meses));
}

function somaMeses(ym: string, n: number): string {
  const [a, m] = ym.split('-').map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
}

export function creditoValido(d: unknown): d is DetalhesCredito {
  const x = d as DetalhesCredito | null;
  return !!x && Number(x.taxa_pct) >= 0 && Number(x.prazo_meses) > 0;
}

// Plano completo: a prestacao n vence no mes `inicio + n`.
export function plano(c: Credito): Mes[] {
  const d = c.d, ini = c.inicio.slice(0, 7);
  const fixa = Number(d.taxa_pct), variavel = Number(d.taxa_variavel_pct ?? d.taxa_pct);
  let saldo = c.capital, taxaActual = fixa;
  let prest = Number(d.prestacao) > 0 ? Number(d.prestacao) : prestacaoFrancesa(c.capital, fixa, d.prazo_meses);
  const out: Mes[] = [];
  for (let n = 1; n <= d.prazo_meses && saldo > 0.005; n++) {
    const mes = somaMeses(ini, n);
    const taxa = d.fim_taxa_fixa && mes > d.fim_taxa_fixa ? variavel : fixa;
    if (taxa !== taxaActual) { prest = prestacaoFrancesa(saldo, taxa, d.prazo_meses - n + 1); taxaActual = taxa; }
    const juros = saldo * taxa / 100 / 12;
    const capital = Math.min(saldo, n === d.prazo_meses ? saldo : prest - juros);
    saldo -= capital;
    out.push({ n, mes, taxa_pct: taxa, prestacao: juros + capital, juros, capital, saldo: Math.max(0, saldo) });
  }
  return out;
}

// Capital em divida no fim de um mes (YYYY-MM). Antes do inicio conta o capital inicial.
export function saldoNoMes(c: Credito, ym: string, p = plano(c)): number {
  let s = c.capital;
  for (const m of p) { if (m.mes > ym) break; s = m.saldo; }
  return s;
}

// Data de vencimento da prestacao: o dia do inicio do contrato em cada mes (limitado a 28).
function vencimento(c: Credito, mes: string): string {
  const dia = Math.min(28, Number(c.inicio.slice(8, 10)) || 1);
  return `${mes}-${String(dia).padStart(2, '0')}`;
}

// Resumo numa data (YYYY-MM-DD): so conta as prestacoes ja vencidas.
export function resumo(c: Credito, hoje: string) {
  const p = plano(c);
  const pagas = p.filter((m) => vencimento(c, m.mes) <= hoje);
  const saldo = pagas.length ? pagas[pagas.length - 1].saldo : c.capital;
  const prox = p.filter((m) => vencimento(c, m.mes) > hoje).slice(0, 12);
  const atual = prox[0] ?? p[p.length - 1];
  const seguros = Object.values(c.d.seguros ?? {}).reduce((s, v) => s + Number(v || 0), 0);
  return {
    saldo,
    taxa_actual_pct: atual?.taxa_pct ?? Number(c.d.taxa_pct),
    prestacao: atual?.prestacao ?? 0,
    juros_mes: atual?.juros ?? 0,
    capital_mes: atual?.capital ?? 0,
    juros_12m: prox.reduce((s, m) => s + m.juros, 0),
    capital_12m: prox.reduce((s, m) => s + m.capital, 0),
    seguros_mes: seguros,
    fim: p.length ? p[p.length - 1].mes : null,
    plano: p,
  };
}
