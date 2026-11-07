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
export function porTransparencia(pesos: Record<string, number>, pesosEtf: Record<string, Record<string, number>> = PESOS_ETF): Record<string, { directa: number; total: number }> {
  const out: Record<string, { directa: number; total: number }> = {};
  for (const [tk, w] of Object.entries(pesos)) {
    const emp = EMPRESA[tk];
    if (emp) { (out[emp] ??= { directa: 0, total: 0 }); out[emp].directa += w; out[emp].total += w; }
    for (const [e, pct] of Object.entries(pesosEtf[tk] ?? {})) { (out[e] ??= { directa: 0, total: 0 }); out[e].total += w * pct / 100; }
  }
  return out;
}

// Empresas que contam para o limite de tecnologia do plano (a Netflix conta; FICO, Visa e Mastercard nao).
export const TECH_EMPRESAS = new Set(['GOOGL', 'META', 'MSFT', 'NVDA', 'AAPL', 'ASML', 'ADBE', 'ORCL', 'NFLX', 'AMZN', 'UBER', 'SPOT', 'CRM']);

// Ticker da XTB (NVDA.US, NFC.DE) -> ticker do Radar (NVDA, NFLX).
export function tickerRadar(ticker: string): string {
  const emp = EMPRESA[ticker];
  if (emp) { const r = Object.entries(RADAR_EMPRESA).find(([, n]) => n === emp); if (r) return r[0]; }
  return ticker.replace(/\.[A-Z]{1,3}$/, '');
}

// Peso de tecnologia de um activo: o perfil do ETF quando existe; numa accao, 1 se estiver na lista do plano.
export function techDoActivo(ticker: string, perfil?: { tech: number }): number {
  return perfil?.tech ?? (TECH_EMPRESAS.has(tickerRadar(ticker)) ? 1 : 0);
}

// Regiao aproximada dos ETF por indice (a rever na revisao anual; fonte: composicao publicada dos indices, Nov/2026).
export const REGIOES_ETF_DATA = '2026-11';
export const REGIOES_ETF: Record<string, Record<string, number>> = {
  'SXR8.DE': { EUA: 100 },
  'EUNL.DE': { EUA: 72, Europa: 15, 'Ásia': 6, Outros: 7 },
  'EXUS.DE': { Europa: 57, 'Ásia': 24, Outros: 19 },
  'IMAE.NL': { Europa: 100 },
  'VVSM.DE': { EUA: 78, 'Ásia': 13, Europa: 9 },
  'SEC0.DE': { EUA: 74, 'Ásia': 18, Europa: 8 },
  'XAIX.DE': { EUA: 85, 'Ásia': 8, Europa: 7 },
  'GOAI.DE': { EUA: 74, 'Ásia': 16, Europa: 10 },
};
