// Saude financeira objectiva (so informacao, fora das regras do plano):
// Altman Z (risco de falencia), Piotroski F (0-9, melhoria ou piora face ao ano anterior) e accruals
// (quanto do lucro nao veio em dinheiro). Tudo a partir dos anos anuais do Yahoo.
import type { Ano } from './fundamentais.ts';

export interface Criterio { n: number; nome: string; ok: boolean | null }
export interface Saude {
  z: { valor: number | null; zona: 'segura' | 'cinzenta' | 'risco' | null; motivo: string | null; nota: string | null };
  f: { pontos: number | null; avaliados: number; criterios: Criterio[]; leitura: string | null };
  accruals: { valor: number | null; leitura: string | null };
  ano: string | null;
}

const div = (a?: number | null, b?: number | null) => a != null && b != null && b !== 0 ? a / b : null;

// Z original (Altman 1968) com o valor de mercado: >2,99 zona segura, 1,81-2,99 cinzenta, <1,81 risco.
export function altmanZ(a: Ano, mcapFin: number | null): Saude['z'] {
  if (a.total_activo == null || a.total_activo <= 0) return { valor: null, zona: null, motivo: 'sem balanço completo', nota: null };
  if (a.capital_proprio != null && a.capital_proprio <= 0) return { valor: null, zona: null, motivo: 'capital próprio negativo (recompras): o Z não se aplica', nota: null };
  if (a.activo_corrente == null || a.passivo_corrente == null || a.passivo_total == null || a.passivo_total <= 0 || mcapFin == null || (a.ebit == null && a.res_operacional == null) || a.receita == null)
    return { valor: null, zona: null, motivo: 'faltam rubricas do balanço', nota: null };
  const ta = a.total_activo;
  const z = 1.2 * (a.activo_corrente - a.passivo_corrente) / ta + 1.4 * (a.lucros_retidos ?? 0) / ta +
    3.3 * (a.ebit ?? a.res_operacional!) / ta + 0.6 * mcapFin / a.passivo_total + 1.0 * a.receita / ta;
  return {
    valor: z, zona: z > 2.99 ? 'segura' : z >= 1.81 ? 'cinzenta' : 'risco', motivo: null,
    nota: (a.lucros_retidos ?? 0) < 0 ? 'lucros retidos negativos (recompras e dividendos acima do lucro acumulado) baixam o Z sem ser risco' : null,
  };
}

// Piotroski F: 9 testes do ultimo ano face ao anterior; null quando falta o dado.
export function piotroski(a: Ano, b: Ano | undefined): Saude['f'] {
  const roa = (x?: Ano) => x ? div(x.res_liquido, x.total_activo) : null;
  const cmp = (x: number | null, y: number | null, f: (x: number, y: number) => boolean) => x != null && y != null ? f(x, y) : null;
  const alav = (x?: Ano) => x && x.total_activo ? (x.divida_lp ?? 0) / x.total_activo : null;
  const crit: Criterio[] = [
    { n: 1, nome: 'Lucro positivo (ROA > 0)', ok: roa(a) != null ? roa(a)! > 0 : null },
    { n: 2, nome: 'Fluxo operacional positivo', ok: a.fco != null ? a.fco > 0 : null },
    { n: 3, nome: 'Rentabilidade do activo subiu', ok: cmp(roa(a), roa(b), (x, y) => x > y) },
    { n: 4, nome: 'Fluxo operacional acima do lucro', ok: cmp(a.fco ?? null, a.res_liquido ?? null, (x, y) => x > y) },
    { n: 5, nome: 'Dívida de longo prazo desceu (face ao activo)', ok: cmp(alav(a), alav(b), (x, y) => x <= y) },
    { n: 6, nome: 'Liquidez corrente subiu', ok: cmp(div(a.activo_corrente, a.passivo_corrente), b ? div(b.activo_corrente, b.passivo_corrente) : null, (x, y) => x > y) },
    { n: 7, nome: 'Sem emissão de acções', ok: cmp(a.acoes ?? null, b?.acoes ?? null, (x, y) => x <= y * 1.005) },
    { n: 8, nome: 'Margem bruta subiu', ok: cmp(div(a.lucro_bruto, a.receita), b ? div(b.lucro_bruto, b.receita) : null, (x, y) => x > y) },
    { n: 9, nome: 'Rotação do activo subiu', ok: cmp(div(a.receita, a.total_activo), b ? div(b.receita, b.total_activo) : null, (x, y) => x > y) },
  ];
  const av = crit.filter((c) => c.ok != null);
  const pontos = av.length >= 7 ? av.filter((c) => c.ok).length : null;
  return {
    pontos, avaliados: av.length, criterios: crit,
    leitura: pontos == null ? null : pontos >= 7 ? 'forte: a maioria dos indicadores melhorou' : pontos >= 4 ? 'neutro' : 'fraco: vários indicadores pioraram',
  };
}

// Accruals de Sloan: (lucro - fluxo operacional) / activo. Negativo = o lucro e todo dinheiro.
export function accruals(a: Ano): Saude['accruals'] {
  const v = a.res_liquido != null && a.fco != null ? div(a.res_liquido - a.fco, a.total_activo) : null;
  return { valor: v, leitura: v == null ? null : v <= 0 ? 'lucro coberto pelo dinheiro que entrou' : v <= 0.1 ? 'normal' : 'lucro muito acima do dinheiro que entrou: confirmar porquê' };
}

// mcap em moeda da cotacao; fx converte moeda das contas -> moeda da cotacao.
export function saude(anos: Ano[], mcap: number | null, fx: number): Saude {
  const a = anos[anos.length - 1], b = anos[anos.length - 2];
  if (!a) return { z: { valor: null, zona: null, motivo: 'sem anos', nota: null }, f: { pontos: null, avaliados: 0, criterios: [], leitura: null }, accruals: { valor: null, leitura: null }, ano: null };
  return { z: altmanZ(a, mcap != null && fx ? mcap / fx : null), f: piotroski(a, b), accruals: accruals(a), ano: a.fim };
}
