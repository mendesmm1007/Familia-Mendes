// Cotações via Yahoo Finance (API pública v8 chart) — porto de market_data.py.
// Em Deno não há yfinance; usamos fetch directo. Cache best-effort em memória do isolate.

const XTB_TO_YAHOO: Record<string, string> = {
  'NVDA.US': 'NVDA', 'GOOGL.US': 'GOOGL', 'AAPL.US': 'AAPL', 'MSFT.US': 'MSFT',
  'AMZN.US': 'AMZN', 'TSLA.US': 'TSLA', 'META.US': 'META', 'IMAE.NL': 'IMAE.AS', 'GALP.PT': 'GALP.LS',
};

export function yahooSymbol(ticker: string, override?: string | null): string {
  if (override) return override;
  if (XTB_TO_YAHOO[ticker]) return XTB_TO_YAHOO[ticker];
  return ticker.endsWith('.US') ? ticker.slice(0, -3) : ticker;
}

interface Chart { ts: number[]; closes: number[]; marketState: string; regiao: string; regularPrice: number | null }

// O endpoint chart do Yahoo deixou de trazer meta.marketState; o horario da
// sessao (currentTradingPeriod) continua a vir e e por bolsa.
// deno-lint-ignore no-explicit-any
function estadoSessao(meta: any): string {
  if (meta?.marketState) return String(meta.marketState).toUpperCase();
  const p = meta?.currentTradingPeriod;
  const agora = Date.now() / 1000;
  const dentro = (x: { start?: number; end?: number } | undefined) => !!x && (x.start ?? 0) <= agora && agora < (x.end ?? 0);
  if (dentro(p?.regular)) return 'REGULAR';
  if (dentro(p?.pre)) return 'PRE';
  if (dentro(p?.post)) return 'POST';
  return 'CLOSED';
}

const _cache = new Map<string, { data: Chart; at: number }>();
const TTL_MS = 120_000;

async function fetchChart(symbol: string, range: string, interval = '1d'): Promise<Chart | null> {
  const key = `${symbol}|${range}|${interval}`;
  const c = _cache.get(key);
  if (c && Date.now() - c.at < TTL_MS) return c.data;
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
    const resp = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!resp.ok) return null;
    const j = await resp.json();
    const r = j?.chart?.result?.[0];
    if (!r) return null;
    const ts: number[] = r.timestamp ?? [];
    const rawCloses: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
    const tsClean: number[] = [], closes: number[] = [];
    for (let i = 0; i < rawCloses.length; i++) {
      if (rawCloses[i] !== null && rawCloses[i] !== undefined) { tsClean.push(ts[i]); closes.push(rawCloses[i] as number); }
    }
    // Bolsa de Londres: cotacoes em pence (GBp/GBX). Converte para libras para nao multiplicar valores por 100.
    const pence = /^(GBp|GBX)$/.test(String(r.meta?.currency ?? ''));
    if (pence) for (let i = 0; i < closes.length; i++) closes[i] = closes[i] / 100;
    const data: Chart = {
      ts: tsClean, closes,
      marketState: estadoSessao(r.meta),
      regiao: String(r.meta?.exchangeTimezoneName ?? '').startsWith('America') ? 'us' : 'eu',
      regularPrice: r.meta?.regularMarketPrice != null ? r.meta.regularMarketPrice / (pence ? 100 : 1) : null,
    };
    _cache.set(key, { data, at: Date.now() });
    return data;
  } catch (_) {
    return null;
  }
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PrecoInfo {
  preco: number; preco_anterior: number; variacao_dia_val: number; variacao_dia_pct: number;
  data_fecho: string; mercado_aberto: boolean; estado_mercado: string; regiao: string;
}

// tickers: lista de {ticker, yahoo_ticker?}. Devolve {ticker: PrecoInfo}.
export async function obterPrecos(tickers: { ticker: string; yahoo_ticker?: string | null }[]): Promise<Record<string, PrecoInfo>> {
  const out: Record<string, PrecoInfo> = {};
  await Promise.all(tickers.map(async (t) => {
    const sym = yahooSymbol(t.ticker, t.yahoo_ticker);
    const ch = await fetchChart(sym, '10d');
    if (!ch || ch.closes.length < 1) return;
    const ultimo = ch.closes[ch.closes.length - 1];
    const anterior = ch.closes.length >= 2 ? ch.closes[ch.closes.length - 2] : ultimo;
    const varVal = ultimo - anterior;
    const varPct = anterior ? varVal / anterior * 100 : 0;
    out[t.ticker] = {
      preco: r4(ultimo), preco_anterior: r4(anterior),
      variacao_dia_val: r4(varVal), variacao_dia_pct: r2(varPct),
      data_fecho: new Date(ch.ts[ch.ts.length - 1] * 1000).toISOString().slice(0, 10),
      mercado_aberto: ch.marketState === 'REGULAR', estado_mercado: ch.marketState, regiao: ch.regiao,
    };
  }));
  return out;
}

// Fechos de fim de mês {'YYYY-MM': close} via barras mensais. Para reconstruir histórico.
export async function obterFechosMensais(symbol: string, range = '5y'): Promise<Record<string, number>> {
  const ch = await fetchChart(symbol, range, '1mo');
  const out: Record<string, number> = {};
  if (!ch) return out;
  for (let i = 0; i < ch.ts.length; i++) {
    const d = new Date(ch.ts[i] * 1000);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out[key] = ch.closes[i];
  }
  return out;
}

// Fechos diarios ordenados [{d: 'YYYY-MM-DD', c}], para avaliar posicoes e cambios numa data exacta.
export async function obterFechosDiarios(symbol: string, range = '5y'): Promise<{ d: string; c: number }[]> {
  const ch = await fetchChart(symbol, range, '1d');
  if (!ch) return [];
  return ch.ts.map((t, i) => ({ d: new Date(t * 1000).toISOString().slice(0, 10), c: ch.closes[i] }));
}

export async function obterTaxaCambio(): Promise<number> {
  const ch = await fetchChart('EURUSD=X', '5d');
  if (ch && ch.closes.length) return ch.closes[ch.closes.length - 1];
  return 1.0;
}

export async function obterVariacaoPeriodos(tickers: { ticker: string; yahoo_ticker?: string | null }[]): Promise<Record<string, Record<string, number | null>>> {
  const out: Record<string, Record<string, number | null>> = {};
  await Promise.all(tickers.map(async (t) => {
    const sym = yahooSymbol(t.ticker, t.yahoo_ticker);
    // 2y: com '1y' o primeiro fecho cai depois da data de ha 365 dias e a variacao anual ficava vazia.
    const ch = await fetchChart(sym, '2y');
    if (!ch || ch.closes.length === 0) { out[t.ticker] = {}; return; }
    const atual = ch.closes[ch.closes.length - 1];
    const hoje = ch.ts[ch.ts.length - 1];
    const dias = (n: number) => hoje - n * 86400;
    const refs: [string, number][] = [['1w', dias(7)], ['1m', dias(30)], ['3m', dias(90)], ['1y', dias(365)]];
    const res: Record<string, number | null> = {};
    for (const [label, refTs] of refs) {
      let precoRef: number | null = null;
      for (let i = ch.ts.length - 1; i >= 0; i--) {
        if (ch.ts[i] <= refTs) { precoRef = ch.closes[i]; break; }
      }
      res[label] = precoRef ? r2((atual - precoRef) / precoRef * 100) : null;
    }
    out[t.ticker] = res;
  }));
  return out;
}

// Desdobramentos (splits) desde uma data, pelos eventos do Yahoo. Os precos do Yahoo ja vem ajustados;
// as quantidades das compras na XTB nao: um desdobramento depois da primeira compra exige ajuste manual.
export async function obterDesdobramentos(symbol: string): Promise<{ data: string; razao: string; factor: number }[]> {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10y&interval=1mo&events=splits`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return [];
    const s = (await r.json())?.chart?.result?.[0]?.events?.splits ?? {};
    return Object.values(s as Record<string, { date: number; numerator: number; denominator: number; splitRatio: string }>)
      .map((x) => ({ data: new Date(x.date * 1000).toISOString().slice(0, 10), razao: x.splitRatio, factor: x.denominator ? x.numerator / x.denominator : 1 }))
      .sort((a, b) => a.data < b.data ? -1 : 1);
  } catch (_) { return []; }
}
