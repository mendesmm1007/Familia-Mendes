"""Serviço de cotações via Yahoo Finance."""
import yfinance as yf
from datetime import datetime, date, timedelta
import threading

# Mapeamento de tickers XTB → Yahoo Finance
XTB_TO_YAHOO = {
    'NVDA.US': 'NVDA',
    'GOOGL.US': 'GOOGL',
    'AAPL.US': 'AAPL',
    'MSFT.US': 'MSFT',
    'AMZN.US': 'AMZN',
    'TSLA.US': 'TSLA',
    'META.US': 'META',
    'IMAE.NL': 'IMAE.AS',
}

_cache = {
    'precos': {},
    'historico': {},
    'ultima_atualizacao': None,
    'eurusd': 1.0,
    'eurusd_ts': None,
    'mercado_aberto': 'CLOSED',
}
_lock = threading.Lock()
CACHE_TTL = 120  # segundos de validade do cache


def _yahoo_ticker(xtb_ticker, db_override=None):
    """Converte ticker XTB para Yahoo Finance. Usa override da DB se disponível."""
    if db_override:
        return db_override
    if xtb_ticker in XTB_TO_YAHOO:
        return XTB_TO_YAHOO[xtb_ticker]
    return xtb_ticker[:-3] if xtb_ticker.endswith('.US') else xtb_ticker


def _mercado_aberto():
    """Verifica o estado real do mercado via yfinance (contempla feriados)."""
    try:
        ticker = yf.Ticker("^GSPC")
        state = ticker.info.get("marketState", "CLOSED")
        # Valores possíveis: REGULAR, CLOSED, PRE, POST, PREPRE, POSTPOST
        return state.upper()
    except Exception:
        # Fallback: verificar apenas fim de semana
        agora = datetime.utcnow()
        if agora.weekday() >= 5:
            return "CLOSED"
        return "CLOSED"


def obter_precos(tickers):
    """Obtém últimos preços de fecho para os tickers. Usa cache de 2 minutos."""
    if not tickers:
        return {}

    # Verificar cache
    with _lock:
        if _cache['ultima_atualizacao']:
            age = (datetime.utcnow() - datetime.fromisoformat(_cache['ultima_atualizacao'])).total_seconds()
            if age < CACHE_TTL and all(_yahoo_ticker(t) != t or t in _cache['precos'] for t in tickers):
                cached = {t: _cache['precos'][t] for t in tickers if t in _cache['precos']}
                if len(cached) == len(tickers):
                    return cached

    yahoo_tickers = [_yahoo_ticker(t) for t in tickers]
    yahoo_to_xtb = {_yahoo_ticker(t): t for t in tickers}

    resultado = {}
    estado_mercado = _mercado_aberto()

    try:
        # Buscar dados dos últimos 10 dias para garantir que temos 2 dias de trading
        data = yf.download(yahoo_tickers, period='10d', group_by='ticker', progress=False)

        if len(yahoo_tickers) == 1:
            yt = yahoo_tickers[0]
            xt = yahoo_to_xtb[yt]
            closes = data['Close'].dropna()
            if len(closes) >= 1:
                resultado[xt] = _extrair_precos(closes, estado_mercado)
        else:
            for yt in yahoo_tickers:
                xt = yahoo_to_xtb[yt]
                try:
                    closes = data[yt]['Close'].dropna()
                    if len(closes) >= 1:
                        resultado[xt] = _extrair_precos(closes, estado_mercado)
                except (KeyError, IndexError):
                    pass
    except Exception as e:
        print(f'Erro ao obter preços: {e}')

    with _lock:
        _cache['precos'].update(resultado)
        _cache['ultima_atualizacao'] = datetime.utcnow().isoformat()
        _cache['mercado_aberto'] = estado_mercado

    return resultado


def _extrair_precos(closes, estado_mercado):
    """Extrai preço de fecho e variação a partir da série de preços."""
    ultimo_fecho = float(closes.iloc[-1])
    data_ultimo = closes.index[-1].strftime('%Y-%m-%d')

    # Preço de fecho anterior (penúltimo dia de trading)
    if len(closes) >= 2:
        fecho_anterior = float(closes.iloc[-2])
    else:
        fecho_anterior = ultimo_fecho

    # Variação entre últimos dois dias de trading
    var_val = ultimo_fecho - fecho_anterior
    var_pct = (var_val / fecho_anterior * 100) if fecho_anterior else 0

    # estado_mercado: "REGULAR", "CLOSED", "PRE", "POST", etc.
    mercado_aberto = estado_mercado == 'REGULAR'
    return {
        'preco': round(ultimo_fecho, 4),
        'preco_anterior': round(fecho_anterior, 4),
        'variacao_dia_val': round(var_val, 4),
        'variacao_dia_pct': round(var_pct, 2),
        'data_fecho': data_ultimo,
        'mercado_aberto': mercado_aberto,
        'estado_mercado': estado_mercado,
    }


def obter_variacao_periodos(tickers):
    """Obtém variação semanal, mensal e anual dos ativos. Usa cache."""
    if not tickers:
        return {}

    # Verificar cache
    with _lock:
        cached = {t: _cache['historico'][t] for t in tickers if t in _cache['historico']}
        if len(cached) == len(tickers) and _cache['ultima_atualizacao']:
            age = (datetime.utcnow() - datetime.fromisoformat(_cache['ultima_atualizacao'])).total_seconds()
            if age < CACHE_TTL * 5:  # 10 min para histórico
                return cached

    yahoo_tickers = [_yahoo_ticker(t) for t in tickers]
    yahoo_to_xtb = {_yahoo_ticker(t): t for t in tickers}

    resultado = {}

    try:
        data = yf.download(yahoo_tickers, period='1y', group_by='ticker', progress=False)

        if data.empty:
            return resultado

        hoje_idx = data.index[-1]

        # Datas de referência
        ref_1w = hoje_idx - timedelta(days=7)
        ref_1m = hoje_idx - timedelta(days=30)
        ref_3m = hoje_idx - timedelta(days=90)
        ref_1y = hoje_idx - timedelta(days=365)

        if len(yahoo_tickers) == 1:
            yt = yahoo_tickers[0]
            xt = yahoo_to_xtb[yt]
            closes = data['Close'].dropna()
            resultado[xt] = _calc_periodos(closes, ref_1w, ref_1m, ref_3m, ref_1y)
        else:
            for yt in yahoo_tickers:
                xt = yahoo_to_xtb[yt]
                try:
                    closes = data[yt]['Close'].dropna()
                    resultado[xt] = _calc_periodos(closes, ref_1w, ref_1m, ref_3m, ref_1y)
                except (KeyError, IndexError):
                    pass
    except Exception:
        pass

    with _lock:
        _cache['historico'].update(resultado)

    return resultado


def _calc_periodos(closes, ref_1w, ref_1m, ref_3m, ref_1y):
    """Calcula variação % para cada período."""
    if len(closes) == 0:
        return {}

    preco_atual = float(closes.iloc[-1])
    result = {}

    for label, ref_date in [('1w', ref_1w), ('1m', ref_1m), ('3m', ref_3m), ('1y', ref_1y)]:
        subset = closes[closes.index <= ref_date]
        if len(subset) > 0:
            preco_ref = float(subset.iloc[-1])
            var = ((preco_atual - preco_ref) / preco_ref) * 100
            result[label] = round(var, 2)
        else:
            result[label] = None

    return result


def obter_fechos_mensais(yahoo_symbol, period='5y'):
    """Fechos de fim de mes {'YYYY-MM': close} via barras mensais yfinance."""
    try:
        hist = yf.Ticker(yahoo_symbol).history(period=period, interval='1mo')
        out = {}
        for idx, row in hist.iterrows():
            close = row.get('Close')
            if close is None or close != close:  # NaN
                continue
            out[idx.strftime('%Y-%m')] = float(close)
        return out
    except Exception:
        return {}


def obter_taxa_cambio():
    """Obtém taxa EUR/USD atual. Cache de 10 min."""
    with _lock:
        if _cache['eurusd_ts']:
            age = (datetime.utcnow() - _cache['eurusd_ts']).total_seconds()
            if age < 600:
                return _cache['eurusd']
    try:
        ticker = yf.Ticker('EURUSD=X')
        hist = ticker.history(period='2d')
        if len(hist) > 0:
            rate = float(hist['Close'].iloc[-1])
            with _lock:
                _cache['eurusd'] = rate
                _cache['eurusd_ts'] = datetime.utcnow()
            return rate
    except Exception:
        pass
    return _cache['eurusd']
