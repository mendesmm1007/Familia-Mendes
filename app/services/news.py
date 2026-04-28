"""Serviço de notícias via RSS feeds gratuitos."""
import feedparser
from datetime import datetime
import threading

# Mapeamento ticker → termos de pesquisa (nomes de empresas, índices, setores)
TICKER_KEYWORDS = {
    'NVDA.US': ['nvidia', 'nvda', 'jensen huang'],
    'NVDA': ['nvidia', 'nvda', 'jensen huang'],
    'GOOGL.US': ['google', 'alphabet', 'googl'],
    'GOOGL': ['google', 'alphabet', 'googl'],
    'AAPL.US': ['apple', 'aapl', 'iphone'],
    'AAPL': ['apple', 'aapl', 'iphone'],
    'MSFT.US': ['microsoft', 'msft', 'azure'],
    'MSFT': ['microsoft', 'msft', 'azure'],
    'AMZN.US': ['amazon', 'amzn', 'aws'],
    'AMZN': ['amazon', 'amzn', 'aws'],
    'TSLA.US': ['tesla', 'tsla', 'elon musk'],
    'TSLA': ['tesla', 'tsla', 'elon musk'],
    'META.US': ['meta', 'facebook', 'zuckerberg', 'instagram', 'whatsapp'],
    'META': ['meta', 'facebook', 'zuckerberg', 'instagram', 'whatsapp'],
    # ETFs — pesquisar por índices/setores/termos subjacentes
    'SXR8.DE': ['s&p 500', 's&p500', 'sp500', 'wall street', 'us stock', 'us market', 'dow jones', 'stock market', 'rally', 'sell-off', 'bear market', 'bull market', 'fed ', 'federal reserve', 'interest rate', 'inflation', 'recession', 'tariff'],
    'EUNL.DE': ['msci world', 'global stock', 'world index', 'global market', 'stock market', 'emerging market', 'fed ', 'federal reserve', 'interest rate', 'inflation', 'recession', 'tariff'],
    'VVSM.DE': ['small cap', 'small-cap', 'russell', 'mid cap'],
    'GOAI.DE': ['artificial intelligence', ' ai ', 'ai-', 'openai', 'chatgpt', 'machine learning', 'deep learning', 'generative ai'],
    'XAIX.DE': ['artificial intelligence', ' ai ', 'ai-', 'openai', 'chatgpt', 'machine learning', 'generative ai'],
    'EXUS.DE': ['s&p 500', 'us stock', 'us market', 'wall street', 'dow jones', 'stock market'],
    'SEC0.DE': ['cyber security', 'cybersecurity', 'security stock', 'data breach', 'hacking'],
    'IMAE.NL': ['euro stoxx', 'eurostoxx', 'european stock', 'europe market', 'ecb', 'european central'],
    'IMAE.AS': ['euro stoxx', 'eurostoxx', 'european stock', 'europe market', 'ecb', 'european central'],
    # Índices comuns
    '^GSPC': ['s&p 500', 's&p500', 'wall street'],
    '^IXIC': ['nasdaq', 'tech stock'],
    '^STOXX50E': ['euro stoxx', 'eurostoxx', 'european market'],
    'BTC-USD': ['bitcoin', 'btc', 'crypto'],
    'EURUSD=X': ['eur/usd', 'euro dollar', 'forex'],
}

_news_cache = {
    'noticias': [],
    'indices': {},
    'ultima_atualizacao': None,
}
_news_lock = threading.Lock()

# RSS feeds gratuitos
RSS_FEEDS = [
    ('Yahoo Finance', 'https://finance.yahoo.com/news/rssindex'),
    ('Yahoo Finance Markets', 'https://finance.yahoo.com/rss/topfinstories'),
    ('Reuters Business', 'https://www.reutersagency.com/feed/?best-topics=business-finance&post_type=best'),
    ('Investing.com', 'https://www.investing.com/rss/news.rss'),
    ('Investing.com Stocks', 'https://www.investing.com/rss/news_301.rss'),
    ('CNBC Markets', 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839069'),
    ('MarketWatch', 'https://feeds.marketwatch.com/marketwatch/topstories/'),
]


def invalidar_cache():
    """Invalida o cache de notícias para forçar nova busca."""
    with _news_lock:
        _news_cache['ultima_atualizacao'] = None


def _match_noticia(noticia, tickers):
    """Verifica se uma notícia é relevante para os tickers dados."""
    import re
    texto = (' ' + noticia.get('titulo', '') + ' ' + noticia.get('resumo', '') + ' ').lower()
    for t in tickers:
        # Verificar mapeamento de keywords
        keywords = TICKER_KEYWORDS.get(t, [])
        for kw in keywords:
            if kw.startswith(' ') or kw.endswith(' '):
                # Keywords com espaços — usar word boundary
                pattern = r'\b' + re.escape(kw.strip()) + r'\b'
                if re.search(pattern, texto):
                    return True
            elif kw in texto:
                return True
        # Fallback: ticker sem sufixo (NVDA, GOOGL, etc.)
        base = t.split('.')[0].lower()
        if len(base) >= 3 and re.search(r'\b' + re.escape(base) + r'\b', texto):
            return True
    return False


def obter_noticias(tickers=None, limite=20, force_refresh=False):
    """Obtém notícias dos RSS feeds. Filtra por tickers se fornecidos."""
    with _news_lock:
        if not force_refresh and _news_cache['ultima_atualizacao']:
            age = (datetime.utcnow() - _news_cache['ultima_atualizacao']).total_seconds()
            if age < 300 and _news_cache['noticias']:  # cache 5 min
                noticias = _news_cache['noticias']
                if tickers:
                    noticias = [n for n in noticias if _match_noticia(n, tickers)]
                return noticias[:limite]

    noticias = []
    for fonte, url in RSS_FEEDS:
        try:
            feed = feedparser.parse(url)
            for entry in feed.entries[:15]:
                pub_date = None
                if hasattr(entry, 'published_parsed') and entry.published_parsed:
                    pub_date = datetime(*entry.published_parsed[:6]).isoformat()

                noticias.append({
                    'titulo': entry.get('title', ''),
                    'resumo': entry.get('summary', '')[:200] if entry.get('summary') else '',
                    'url': entry.get('link', ''),
                    'fonte': fonte,
                    'data': pub_date,
                })
        except Exception:
            continue

    # Remover duplicados (mesmo título de feeds diferentes)
    vistos = set()
    unicas = []
    for n in noticias:
        chave = n.get('titulo', '').strip().lower()[:80]
        if chave not in vistos:
            vistos.add(chave)
            unicas.append(n)
    noticias = unicas

    # Ordenar por data (mais recentes primeiro)
    noticias.sort(key=lambda n: n.get('data', '') or '', reverse=True)

    with _news_lock:
        _news_cache['noticias'] = noticias
        _news_cache['ultima_atualizacao'] = datetime.utcnow()

    if tickers:
        filtradas = [n for n in noticias if _match_noticia(n, tickers)]
        return filtradas[:limite]

    return noticias[:limite]


def obter_indices():
    """Obtém dados de índices principais via yfinance."""
    from .market_data import obter_precos

    indices = {
        '^GSPC': 'S&P 500',
        '^IXIC': 'Nasdaq',
        '^STOXX50E': 'Eurostoxx 50',
        'PSI20.LS': 'PSI 20',
        'EURUSD=X': 'EUR/USD',
        'BTC-USD': 'Bitcoin',
    }

    resultado = []
    try:
        import yfinance as yf
        tickers_list = list(indices.keys())
        data = yf.download(tickers_list, period='2d', group_by='ticker', progress=False)

        for yt, nome in indices.items():
            try:
                if len(tickers_list) == 1:
                    closes = data['Close'].dropna()
                else:
                    closes = data[yt]['Close'].dropna()

                if len(closes) >= 1:
                    preco = float(closes.iloc[-1])
                    preco_ant = float(closes.iloc[-2]) if len(closes) > 1 else preco
                    var = ((preco - preco_ant) / preco_ant * 100) if preco_ant else 0

                    resultado.append({
                        'ticker': yt,
                        'nome': nome,
                        'preco': round(preco, 2),
                        'variacao': round(var, 2),
                    })
            except (KeyError, IndexError):
                pass
    except Exception:
        pass

    return resultado
