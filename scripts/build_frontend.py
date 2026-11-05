"""Gera o frontend estático (web/) a partir dos templates Jinja, para deploy no Vercel.

Resolve a herança Jinja (base.html + blocks) sem precisar de Flask:
  - extrai title/page_title/content/scripts de cada página
  - injecta no shell do base.html, com active_page resolvido
  - inclui /app-config.js (shim que aponta os fetch /api/* para a Edge Function)

As páginas ficam estáticas; toda a lógica corre no browser contra a Supabase.
Uso: python scripts/build_frontend.py
"""
import re
import shutil
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
TPL = BASE_DIR / 'templates'
OUT = BASE_DIR / 'web'
OUT.mkdir(exist_ok=True)

base = (TPL / 'base.html').read_text(encoding='utf-8')


def bloco(texto, nome):
    m = re.search(r'\{%\s*block\s+' + nome + r'\s*%\}(.*?)\{%\s*endblock\s*%\}', texto, re.DOTALL)
    return m.group(1) if m else ''


def valor_simples(texto, nome, default=''):
    # {% block title %}X{% endblock %} numa linha
    m = re.search(r'\{%\s*block\s+' + nome + r'\s*%\}(.*?)\{%\s*endblock\s*%\}', texto, re.DOTALL)
    return (m.group(1).strip() if m else default)


# Mapa active_page -> ficheiro de saída
SAIDA = {'dashboard': 'index.html'}

paginas = [p for p in TPL.glob('*.html') if p.name != 'base.html']
gerados = []

for p in paginas:
    txt = p.read_text(encoding='utf-8')
    m_ap = re.search(r"\{%\s*set\s+active_page\s*=\s*'([^']*)'\s*%\}", txt)
    active = m_ap.group(1) if m_ap else p.stem
    title = valor_simples(txt, 'title', 'Família Mendes')
    page_title = valor_simples(txt, 'page_title', '')
    content = bloco(txt, 'content')
    scripts = bloco(txt, 'scripts')

    html = base
    # title / page_title
    html = re.sub(r'\{%\s*block\s+title\s*%\}.*?\{%\s*endblock\s*%\}', lambda _: title, html, flags=re.DOTALL)
    html = re.sub(r'\{%\s*block\s+page_title\s*%\}.*?\{%\s*endblock\s*%\}', lambda _: page_title, html, flags=re.DOTALL)
    # nav active
    def _nav(m):
        cond = m.group(1)
        return 'active' if cond == active else ''
    html = re.sub(r"\{%\s*if\s+active_page\s*==\s*'([^']*)'\s*%\}active\{%\s*endif\s*%\}", _nav, html)
    # content + scripts
    html = re.sub(r'\{%\s*block\s+content\s*%\}.*?\{%\s*endblock\s*%\}', lambda _: content, html, flags=re.DOTALL)
    html = re.sub(r'\{%\s*block\s+scripts\s*%\}.*?\{%\s*endblock\s*%\}', lambda _: scripts, html, flags=re.DOTALL)
    # incluir o shim antes de qualquer script da página (logo a seguir ao chart.js)
    html = html.replace(
        '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>\n  <script src="/app-config.js"></script>',
    )

    # base.html é auth-aware (Flask): tem Jinja que não existe no estático — resolver/limpar.
    html = re.sub(r'\{%\s*set\s+_p\s*=.*?%\}', '', html, flags=re.DOTALL)
    html = re.sub(r'\{%\s*set\s+active_page\s*=.*?%\}', '', html, flags=re.DOTALL)
    html = html.replace('{{ app_user[0]|upper }}', 'A')
    html = re.sub(r'\{\{\s*app_user\s*\}\}', 'Alexandre', html)

    html = html.replace('?v=BUILD', '?v=' + time.strftime('%Y%m%d%H%M%S'))
    nome = SAIDA.get(active, f'{active}.html')
    (OUT / nome).write_text(html, encoding='utf-8')
    gerados.append((p.name, nome, active))

    # avisar se sobrou Jinja por resolver
    resto = re.findall(r'\{%[^%]*%\}|\{\{[^}]*\}\}', html)
    if resto:
        print(f'  AVISO {nome}: Jinja por resolver: {set(resto)}')

for origem, nome, active in sorted(gerados, key=lambda x: x[1]):
    print(f'  {origem:24s} -> web/{nome:22s} (active={active})')
print(f'\n{len(gerados)} páginas geradas em {OUT}')

# Ficheiros estaticos: o web/static tem de ser sempre igual ao app/static (as correccoes
# de CSS para telemovel de Setembro nunca chegaram a producao por falta deste passo).
shutil.copytree(BASE_DIR / 'app' / 'static', OUT / 'static', dirs_exist_ok=True)

# App instalavel (PWA): manifesto e service worker.
(OUT / 'manifest.webmanifest').write_text("""{
  "name": "Família Mendes · Gestão Financeira",
  "short_name": "Família Mendes",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#F5F5F0",
  "theme_color": "#171715",
  "lang": "pt-PT",
  "icons": [
    {"src": "/static/img/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
    {"src": "/static/img/icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
    {"src": "/static/img/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
  ]
}
""", encoding='utf-8')

# Rede primeiro para as paginas (dados sempre frescos; sem rede mostra a ultima versao) e
# cache primeiro para o CSS/imagens (versionado a cada build); o contexto semanal
# (static/contexto) vai sempre a rede. A API (Supabase) e as CDN
# nunca passam pela cache.
versao = time.strftime('%Y%m%d%H%M%S')
(OUT / 'sw.js').write_text(f"""const CACHE = 'fm-{versao}';
const PRECACHE = ['/static/css/main.css', '/static/img/icons/icon-192.png'];
self.addEventListener('install', (e) => {{
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
}});
self.addEventListener('activate', (e) => {{
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
}});
self.addEventListener('fetch', (e) => {{
  const r = e.request;
  const url = new URL(r.url);
  if (r.method !== 'GET' || url.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {{
    e.respondWith(fetch(r).then((resp) => {{ const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; }})
      .catch(() => caches.match(r).then((m) => m || caches.match('/'))));
    return;
  }}
  if (url.pathname.startsWith('/static/contexto/')) {{
    e.respondWith(fetch(r, {{cache: 'no-store'}}).then((resp) => {{ const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; }}).catch(() => caches.match(r)));
    return;
  }}
  if (url.pathname.startsWith('/static/')) {{
    e.respondWith(caches.match(r).then((m) => m || fetch(r).then((resp) => {{ const c = resp.clone(); caches.open(CACHE).then((x) => x.put(r, c)); return resp; }})));
  }}
}});
""", encoding='utf-8')
print('  static/, manifest.webmanifest e sw.js actualizados')
