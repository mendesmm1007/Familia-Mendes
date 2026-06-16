"""Gera o frontend estático (web/) a partir dos templates Jinja, para deploy no Vercel.

Resolve a herança Jinja (base.html + blocks) sem precisar de Flask:
  - extrai title/page_title/content/scripts de cada página
  - injecta no shell do base.html, com active_page resolvido
  - inclui /app-config.js (shim que aponta os fetch /api/* para a Edge Function)

As páginas ficam estáticas; toda a lógica corre no browser contra a Supabase.
Uso: python scripts/build_frontend.py
"""
import re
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
