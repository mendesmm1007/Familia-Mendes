// Exposicao por transparencia: uma empresa conta pelo que se tem directamente e pelo que esta
// dentro de cada ETF. Pesos aproximados das maiores empresas nos ETF da carteira (a rever na revisao anual).
export const PESOS_ETF: Record<string, Record<string, number>> = {
  'SXR8.DE': { Nvidia: 7.5, Apple: 6.5, Microsoft: 6.0, Alphabet: 4.0, Amazon: 3.8, Meta: 2.8, Netflix: 0.9 },
  'EUNL.DE': { Nvidia: 5.4, Apple: 4.7, Microsoft: 4.3, Alphabet: 2.9, Amazon: 2.7, Meta: 2.0, Netflix: 0.6 },
  'VVSM.DE': { Nvidia: 20 },
  'SEC0.DE': { Nvidia: 12 },
  'XAIX.DE': { Nvidia: 4, Alphabet: 4, Microsoft: 4, Meta: 4, Apple: 3 },
  'GOAI.DE': { Nvidia: 3, Alphabet: 2, Microsoft: 2 },
};
// Ticker do Radar (sem sufixo de bolsa) -> empresa.
export const RADAR_EMPRESA: Record<string, string> = { NVDA: 'Nvidia', GOOGL: 'Alphabet', GOOG: 'Alphabet', NFLX: 'Netflix', AAPL: 'Apple', MSFT: 'Microsoft', AMZN: 'Amazon', META: 'Meta' };
export const EMPRESA: Record<string, string> = { 'NVDA.US': 'Nvidia', 'GOOGL.US': 'Alphabet', 'NFC.DE': 'Netflix', 'AAPL.US': 'Apple', 'MSFT.US': 'Microsoft', 'AMZN.US': 'Amazon', 'META.US': 'Meta' };


// Peso (% da carteira) de cada empresa: directo + dentro dos ETF. pesos: {ticker: % da carteira}.
export function porTransparencia(pesos: Record<string, number>): Record<string, { directa: number; total: number }> {
  const out: Record<string, { directa: number; total: number }> = {};
  for (const [tk, w] of Object.entries(pesos)) {
    const emp = EMPRESA[tk];
    if (emp) { (out[emp] ??= { directa: 0, total: 0 }); out[emp].directa += w; out[emp].total += w; }
    for (const [e, pct] of Object.entries(PESOS_ETF[tk] ?? {})) { (out[e] ??= { directa: 0, total: 0 }); out[e].total += w * pct / 100; }
  }
  return out;
}

// Empresas que contam para o limite de tecnologia do plano (a Netflix conta; FICO, Visa e Mastercard nao).
export const TECH_EMPRESAS = new Set(['GOOGL', 'META', 'MSFT', 'NVDA', 'AAPL', 'ASML', 'ADBE', 'ORCL', 'NFLX', 'AMZN', 'UBER', 'SPOT', 'CRM']);
