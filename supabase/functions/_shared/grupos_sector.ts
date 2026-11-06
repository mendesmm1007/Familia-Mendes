// Grupos de sector do universo de pesquisa (marca "concorrente" no calendario e comparacao com o sector).
// Aprovados a 2026-11-06. Empresas novas sem grupo ficam em 'Outros' ate serem classificadas aqui.
export const GRUPOS_SECTOR: Record<string, string[]> = {
  'Semicondutores': ['NVDA', 'ASML'],
  'Software': ['MSFT', 'ORCL', 'CRM', 'ADBE'],
  'Internet e publicidade': ['GOOGL', 'META'],
  'Plataformas de consumo': ['AAPL', 'AMZN', 'MELI', 'BKNG', 'UBER', 'NFLX', 'SPOT'],
  'Pagamentos e dados financeiros': ['V', 'MA', 'SPGI', 'MCO', 'FICO'],
  'Restauração': ['MCD', 'SBUX', 'CMG', 'DPZ'],
  'Consumo de marca': ['KO', 'PEP', 'COST', 'NKE', 'MC'],
  'Industrial': ['GE'],
};

export function grupoDe(ticker: string): string {
  for (const [g, l] of Object.entries(GRUPOS_SECTOR)) if (l.includes(ticker)) return g;
  return 'Outros';
}
