#!/usr/bin/env python3
"""Gera um PDF unico com a estrutura + codigo-fonte completo da app Familia Mendes.

Monta um HTML auto-contido e converte para PDF via headless Chrome.
Nao inclui segredos: salta .env, data/, .venv. config.py so le env vars (sem valores).
"""
import html
import os
import re
import subprocess
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML_OUT = os.path.join(RAIZ, "docs", "Estrutura-Familia-Mendes.html")
PDF_OUT = os.path.join(RAIZ, "docs", "Estrutura-Familia-Mendes.pdf")
DATA = "2026-06-05"

# Ordem dos ficheiros de codigo: (titulo da seccao, [caminhos relativos])
SECCOES_CODIGO = [
    ("Backend nucleo", [
        "run.py",
        "app/__init__.py",
        "app/config.py",
        "app/models.py",
    ]),
    ("Rotas (app/routes)", [
        "app/routes/__init__.py",
        "app/routes/api.py",
        "app/routes/dashboard.py",
        "app/routes/financas.py",
        "app/routes/investimentos.py",
        "app/routes/orcamentos.py",
        "app/routes/checklist.py",
        "app/routes/auditoria.py",
        "app/routes/portfolio.py",
        "app/routes/historico.py",
        "app/routes/categorias.py",
        "app/routes/importar.py",
        "app/routes/noticias.py",
    ]),
    ("Servicos (app/services)", [
        "app/services/__init__.py",
        "app/services/money.py",
        "app/services/seed.py",
        "app/services/categorizador_ia.py",
        "app/services/narrativa.py",
        "app/services/visao_transacoes.py",
        "app/services/pesquisa_semantica.py",
        "app/services/maslow.py",
        "app/services/latte_factor.py",
        "app/services/forecast.py",
        "app/services/anomalias.py",
        "app/services/savings_rate.py",
        "app/services/subscricoes.py",
        "app/services/agrupamentos.py",
        "app/services/reconciliacao.py",
        "app/services/cartoes.py",
        "app/services/event_store.py",
        "app/services/checklist_extratos.py",
        "app/services/orcamentos.py",
        "app/services/scheduler.py",
        "app/services/market_data.py",
        "app/services/news.py",
        "app/services/parsers/__init__.py",
    ]),
    ("Frontend (templates + CSS)", [
        "templates/base.html",
        "templates/dashboard.html",
        "templates/financas.html",
        "templates/investimentos.html",
        "templates/orcamentos.html",
        "templates/checklist.html",
        "templates/auditoria.html",
        "templates/portfolio.html",
        "templates/historico.html",
        "templates/categorias.html",
        "templates/importar.html",
        "templates/noticias.html",
        "app/static/css/main.css",
    ]),
    ("Configuracao do projecto", [
        "requirements.txt",
        "Procfile",
        "render.yaml",
    ]),
    ("Apendice: scripts (migracoes e auditorias)", [
        "scripts/auditoria_mensal.py",
        "scripts/auditoria_corrigir.py",
        "scripts/categorizar_backfill.py",
        "scripts/backfill_completo.py",
        "scripts/corrigir_categorias_e_pairing.py",
        "scripts/recategorizar_transferencias_internas.py",
        "scripts/migrar_para_postgres.py",
        "scripts/migrate_fase1.py",
        "scripts/migrate_fase234.py",
        "scripts/migrate_fase5.py",
        "scripts/migrate_fase6.py",
        "scripts/importar_cetelem_marco_2026.py",
        "scripts/refazer_facturas_cetelem_marco_2026.py",
    ]),
]

# Padroes de seguranca: se algum valor real aparecer, abortar.
PADROES_SEGREDO = [
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"postgres(?:ql)?://[^\s\"']*:[^\s\"'@]+@"),
    re.compile(r"ghp_[A-Za-z0-9]{20,}"),
]


def slug(texto):
    return re.sub(r"[^a-z0-9]+", "-", texto.lower()).strip("-")


def ler(caminho):
    p = os.path.join(RAIZ, caminho)
    if not os.path.exists(p):
        return None
    with open(p, "r", encoding="utf-8", errors="replace") as f:
        return f.read()


def bloco_codigo(conteudo):
    linhas = conteudo.split("\n")
    if linhas and linhas[-1] == "":
        linhas = linhas[:-1]
    largura = len(str(len(linhas))) if linhas else 1
    out = []
    for i, ln in enumerate(linhas, 1):
        num = str(i).rjust(largura)
        out.append(
            '<span class="ln">{}</span>{}'.format(num, html.escape(ln) or "&nbsp;")
        )
    return '<pre class="code">' + "\n".join(out) + "</pre>"


def linguagem(caminho):
    if caminho.endswith(".py"):
        return "Python"
    if caminho.endswith(".html"):
        return "HTML / Jinja2"
    if caminho.endswith(".css"):
        return "CSS"
    if caminho.endswith((".yaml", ".yml")):
        return "YAML"
    if caminho.endswith(".txt"):
        return "Texto"
    return "Ficheiro"


CSS = """
* { box-sizing: border-box; }
body { font-family: -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #1a1a2e;
       font-size: 11px; line-height: 1.5; margin: 0; }
h1 { font-size: 22px; color: #1e1b4b; border-bottom: 3px solid #6366f1; padding-bottom: 6px;
     margin: 0 0 14px; }
h2 { font-size: 16px; color: #312e81; margin: 26px 0 10px; border-bottom: 1px solid #c7d2fe;
     padding-bottom: 4px; }
h3 { font-size: 13px; color: #4338ca; margin: 18px 0 6px; }
p { margin: 6px 0; }
code { font-family: ui-monospace, Menlo, monospace; background: #eef2ff; padding: 1px 4px;
       border-radius: 3px; font-size: 9.5px; color: #3730a3; }
table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 9.5px; }
th { background: #1e1b4b; color: #fff; text-align: left; padding: 5px 7px; }
td { border: 1px solid #d4d4e8; padding: 4px 7px; vertical-align: top; }
tr:nth-child(even) td { background: #f5f6fc; }
thead { display: table-header-group; }
ul { margin: 6px 0; padding-left: 20px; }
li { margin: 2px 0; }
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center;
         text-align: center; page-break-after: always; }
.cover .title { font-size: 34px; font-weight: 800; color: #1e1b4b; margin-bottom: 8px; }
.cover .sub { font-size: 15px; color: #6366f1; margin-bottom: 40px; }
.cover .meta { font-size: 12px; color: #555; line-height: 1.9; }
.warn { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 10px 14px;
        border-radius: 6px; margin: 16px auto; max-width: 80%; font-size: 11px; }
.toc { page-break-after: always; }
.toc a { color: #312e81; text-decoration: none; }
.toc ol { font-size: 12px; line-height: 2; }
.file { page-break-before: always; }
.file-head { background: #312e81; color: #fff; padding: 7px 10px; border-radius: 5px 5px 0 0;
             font-family: ui-monospace, Menlo, monospace; font-size: 12px; font-weight: 700;
             margin-top: 18px; }
.file-lang { float: right; font-weight: 400; opacity: .8; font-size: 10px; }
pre.code { font-family: ui-monospace, Menlo, monospace; font-size: 8.6px; line-height: 1.4;
           background: #fbfbfe; border: 1px solid #e0e0f0; border-top: none; margin: 0 0 6px;
           padding: 8px 10px; white-space: pre-wrap; word-break: break-word;
           border-radius: 0 0 5px 5px; }
pre.code .ln { display: inline-block; width: 30px; color: #b0b0c8; user-select: none;
               margin-right: 10px; text-align: right; border-right: 1px solid #e8e8f4;
               padding-right: 6px; }
.section-intro { page-break-before: always; }
.missing { color: #991b1b; font-style: italic; }
.note { background: #f0fdf4; border-left: 4px solid #22c55e; padding: 8px 12px; margin: 10px 0;
        font-size: 10px; }
"""


# ---------- Parte 1: Arquitectura (conteudo curado) ----------

ARQ = r"""
<div class="section-intro">
<h1 id="parte1">Parte 1 &middot; Visao geral e arquitectura</h1>

<h2 id="produto">1.1 O que e a aplicacao</h2>
<p><strong>Familia Mendes</strong> e uma aplicacao web (Flask) de gestao financeira pessoal/familiar.
Importa extractos bancarios e de corretora (PDF/CSV/XLS), categoriza transaccoes com IA,
reconcilia saldos, gere facturas de cartao de credito, e produz analise financeira avancada
(piramide de Maslow, taxa de poupanca, latte factor, forecast, anomalias, narrativa mensal por IA).
Mesma base de codigo corre em SQLite (dev) e PostgreSQL (producao).</p>

<h2 id="stack">1.2 Stack tecnica</h2>
<table>
<thead><tr><th>Camada</th><th>Tecnologia</th></tr></thead>
<tbody>
<tr><td>Backend</td><td>Flask 3 + SQLAlchemy + APScheduler</td></tr>
<tr><td>Base de dados</td><td>PostgreSQL 17 (producao, Supabase) / SQLite (dev). Helper <code>is_postgres()</code>; mesmo codigo</td></tr>
<tr><td>Frontend</td><td>HTML + Jinja2 + Vanilla JS + Chart.js + Lucide icons (CDN, sem build step)</td></tr>
<tr><td>IA</td><td>Claude Haiku 4.5 (<code>claude-haiku-4-5-20251001</code>): categorizacao, narrativa, visao (fotos), pesquisa semantica</td></tr>
<tr><td>Autenticacao</td><td>HTTP Basic Auth (flask-httpauth), 1 utilizador</td></tr>
<tr><td>WSGI producao</td><td>gunicorn (2 workers / 4 threads / timeout 120s)</td></tr>
<tr><td>Dados de mercado</td><td>yfinance (Yahoo Finance) + feedparser (RSS de noticias)</td></tr>
<tr><td>Parsing</td><td>pdfplumber (PDF), pandas + openpyxl (CSV/XLS)</td></tr>
</tbody>
</table>

<h2 id="arvore">1.3 Arvore de ficheiros</h2>
<pre class="code">
app/
  __init__.py            create_app(); HTTP Basic Auth se AUTH_USER+AUTH_PASSWORD; /healthz publico
  config.py              DATABASE_URL com fallback SQLite; is_postgres(); le env vars
  models.py              16 tabelas; SaldoConta.saldo_centimos Integer; FK ciclica transacoes<->facturas_cartao
  routes/
    api.py               Todos os endpoints REST (~66 endpoints, ~2000 linhas)
    *.py                 1 blueprint por pagina (servem so HTML)
  services/
    money.py             eur_to_centimos / centimos_to_eur (Decimal ROUND_HALF_UP)
    seed.py              CONTAS_CONHECIDAS, CATEGORIAS_SISTEMA
    categorizador_ia.py  cache RegraCategoria -> keyword -> Claude (3 camadas)
    narrativa.py         Narrativa mensal Claude; cache por hash de contexto
    visao_transacoes.py  Claude Vision; foto -> lista de transaccoes
    pesquisa_semantica.py  Linguagem natural -> filtros
    maslow.py            5 camadas de Maslow + racio Hedonico/Utilitario
    latte_factor.py      Micro-compras x 30 anos a 7%
    forecast.py          Burn rate + recorrencias + calendario de debitos
    anomalias.py         Z-score por categoria
    savings_rate.py      % rendimento poupado + serie 12M
    subscricoes.py       Subscricoes activas + esquecidas
    agrupamentos.py      Por comerciante / dia-semana / forma-pagamento
    reconciliacao.py     3 eixos: temporal / cruzado / historico
    cartoes.py           FacturaCartao + pairing FIFO conta-corrente
    event_store.py       emit / apply / replay / saldo_em_data (time-travel)
    checklist_extratos.py  Detecta extractos em falta
    orcamentos.py        Orcamentos mensais + semaforo + sugestao media 3M
    scheduler.py         APScheduler: precos (5 min) + noticias (30 min)
    market_data.py       Cotacoes Yahoo Finance (cache 120s)
    news.py              Feed de noticias RSS (cache 5 min)
    parsers/__init__.py  Santander, Bankinter, Cetelem, Trade Republic, XTB
templates/               Jinja2; mobile-first; base.html com sidebar auth-aware
app/static/css/main.css  Design system + media queries (1024/768/480/380)
scripts/                 Migracoes + auditorias one-off
</pre>

<h2 id="modelo">1.4 Modelo de dados (16 tabelas)</h2>
<p>Convencao monetaria: valores em <strong>centimos</strong> (Integer) na BD; EUR (Float) na UI/JSON;
conversao sempre via <code>services/money.py</code>. Excepcao: dados de mercado (<code>TransacaoInvestimento</code>,
<code>PrecoMercado</code>, <code>SaldoCorretora</code>) usam Float em valor real.</p>

<h3>transacoes &mdash; <code>Transacao</code></h3>
<table><thead><tr><th>Coluna</th><th>Tipo</th><th>Notas</th></tr></thead><tbody>
<tr><td>id</td><td>Integer</td><td>PK</td></tr>
<tr><td>data</td><td>Date</td><td>not null, index</td></tr>
<tr><td>descricao</td><td>String(300)</td><td>not null</td></tr>
<tr><td>valor</td><td>Integer</td><td>centimos (+ entrada / - saida)</td></tr>
<tr><td>categoria_id</td><td>Integer</td><td>FK categorias.id, nullable</td></tr>
<tr><td>conta</td><td>String(30)</td><td>not null, default manual, index</td></tr>
<tr><td>notas</td><td>Text</td><td>nullable</td></tr>
<tr><td>importada</td><td>Boolean</td><td>default False</td></tr>
<tr><td>importacao_id</td><td>Integer</td><td>FK importacoes.id (SET NULL)</td></tr>
<tr><td>tipo</td><td>String(15)</td><td>normal | ajuste</td></tr>
<tr><td>factura_cartao_id</td><td>Integer</td><td>FK facturas_cartao.id (SET NULL)</td></tr>
<tr><td>criada_em</td><td>DateTime</td><td>default utcnow</td></tr>
</tbody></table>

<h3>facturas_cartao &mdash; <code>FacturaCartao</code></h3>
<table><thead><tr><th>Coluna</th><th>Tipo</th><th>Notas</th></tr></thead><tbody>
<tr><td>id</td><td>Integer</td><td>PK</td></tr>
<tr><td>cartao</td><td>String(30)</td><td>not null, index</td></tr>
<tr><td>data_fecho</td><td>Date</td><td>not null, index</td></tr>
<tr><td>data_debito</td><td>Date</td><td>nullable</td></tr>
<tr><td>valor_centimos</td><td>Integer</td><td>default 0</td></tr>
<tr><td>valor_pago_centimos</td><td>Integer</td><td>default 0 (permite parciais)</td></tr>
<tr><td>estado</td><td>String(20)</td><td>aberta | fechada | parcialmente_paga | paga</td></tr>
<tr><td>transacao_pagamento_id</td><td>Integer</td><td>FK transacoes.id (SET NULL)</td></tr>
<tr><td>importacao_id</td><td>Integer</td><td>FK importacoes.id (SET NULL)</td></tr>
<tr><td>criada_em</td><td>DateTime</td><td>default utcnow</td></tr>
</tbody></table>
<div class="note"><strong>FK ciclica:</strong> <code>Transacao.factura_cartao_id</code> &rarr; <code>facturas_cartao.id</code>
(utilizacoes pertencem a uma factura) e <code>FacturaCartao.transacao_pagamento_id</code> &rarr; <code>transacoes.id</code>
(o pagamento da factura na conta a ordem). A relacao <code>FacturaCartao.transacoes</code> desambigua via
<code>foreign_keys='Transacao.factura_cartao_id'</code>. Ambas as FK usam <code>ondelete=SET NULL</code>.</div>

<h3>Restantes 14 tabelas (resumo)</h3>
<table><thead><tr><th>Tabela</th><th>Modelo</th><th>Funcao</th></tr></thead><tbody>
<tr><td>categorias</td><td>Categoria</td><td>nome, tipo (entrada/saida), cor, icone (Unicode), sistema, fixa, camada_maslow (1-5), peso_hedonico (0-1)</td></tr>
<tr><td>narrativas_mensais</td><td>NarrativaMensal</td><td>cache da narrativa Claude por ano_mes (unique); texto, modelo, custo_usd, contexto_hash</td></tr>
<tr><td>orcamentos_categoria</td><td>OrcamentoCategoria</td><td>limite_centimos por (ano_mes, categoria_id) unique</td></tr>
<tr><td>regras_categoria</td><td>RegraCategoria</td><td>padrao_norm (unique) -> categoria_id; origem, confianca, vezes_aplicada</td></tr>
<tr><td>snapshots_saldo</td><td>SnapshotSaldo</td><td>saldo por conta/data; origem (extracto/manual/reconciliacao)</td></tr>
<tr><td>eventos_financeiros</td><td>EventoFinanceiro</td><td>event store append-only; tipo, payload_json, hash_payload (unique); replay/time-travel</td></tr>
<tr><td>ativos</td><td>Ativo</td><td>ticker (unique), nome, tipo, moeda, yahoo_ticker</td></tr>
<tr><td>transacoes_investimento</td><td>TransacaoInvestimento</td><td>FK ativos.id; compra/venda, quantidade, preco_unitario, comissao (Float)</td></tr>
<tr><td>precos_mercado</td><td>PrecoMercado</td><td>FK ativos.id; preco_fecho por data (Float)</td></tr>
<tr><td>saldos_conta</td><td>SaldoConta</td><td>conta (unique); saldo_centimos = fonte da verdade; tipo asset/credit</td></tr>
<tr><td>saldos_corretora</td><td>SaldoCorretora</td><td>dinheiro nao investido (EUR/USD), Float</td></tr>
<tr><td>importacoes</td><td>Importacao</td><td>nome_ficheiro, tipo, banco, hash_ficheiro (unique = idempotencia)</td></tr>
<tr><td>noticias</td><td>Noticia</td><td>titulo, resumo, fonte, url, ativos_relacionados (JSON)</td></tr>
<tr><td>resumos_diarios</td><td>ResumoDiario</td><td>data (unique), resumo_ia, ativos_incluidos (JSON)</td></tr>
</tbody></table>

<h2 id="endpoints">1.5 Endpoints REST (blueprint api, prefixo /api)</h2>
<table><thead><tr><th>Metodo</th><th>Path</th><th>Descricao</th></tr></thead><tbody>
<tr><td>GET</td><td>/api/categorias</td><td>Lista categorias por tipo e nome</td></tr>
<tr><td>POST</td><td>/api/categorias</td><td>Cria categoria</td></tr>
<tr><td>PUT</td><td>/api/categorias/&lt;id&gt;</td><td>Edita nome/cor/icone</td></tr>
<tr><td>DELETE</td><td>/api/categorias/&lt;id&gt;</td><td>Apaga (bloqueia se tiver transaccoes)</td></tr>
<tr><td>POST</td><td>/api/recategorizar</td><td>Re-categoriza sem-categoria via regras</td></tr>
<tr><td>GET</td><td>/api/transacoes</td><td>Lista paginada + filtros + totais</td></tr>
<tr><td>GET</td><td>/api/transacoes/exportar</td><td>Exporta CSV</td></tr>
<tr><td>POST</td><td>/api/transacoes</td><td>Cria transaccao manual</td></tr>
<tr><td>GET</td><td>/api/transacoes/&lt;id&gt;</td><td>Devolve transaccao por ID</td></tr>
<tr><td>PUT</td><td>/api/transacoes/&lt;id&gt;</td><td>Edita; recalcula factura; emite evento</td></tr>
<tr><td>DELETE</td><td>/api/transacoes/&lt;id&gt;</td><td>Apaga; recalcula factura; emite evento</td></tr>
<tr><td>GET</td><td>/api/dashboard/patrimonio</td><td>Patrimonio liquido (activos - passivos)</td></tr>
<tr><td>GET</td><td>/api/dashboard/patrimonio-mensal</td><td>Evolucao do patrimonio mes a mes</td></tr>
<tr><td>GET</td><td>/api/dashboard/kpis</td><td>KPIs entradas/saidas/saldo/variacao</td></tr>
<tr><td>GET</td><td>/api/dashboard/saldo-mensal</td><td>Serie mensal entradas/saidas/saldo</td></tr>
<tr><td>GET</td><td>/api/dashboard/gastos-categoria</td><td>Gastos do mes por categoria</td></tr>
<tr><td>GET</td><td>/api/dashboard/ultimas-transacoes</td><td>Ultimas N transaccoes</td></tr>
<tr><td>GET</td><td>/api/dashboard/insights</td><td>Insights: poupanca, top gastos, tendencias</td></tr>
<tr><td>GET</td><td>/api/dashboard/liquidez</td><td>Liquidez real (cartoes.liquidez_real)</td></tr>
<tr><td>POST</td><td>/api/importar/extrato</td><td>Parse de extrato (preview); valida duplicado</td></tr>
<tr><td>POST</td><td>/api/importar/confirmar</td><td>Grava transaccoes + saldo + snapshot; reconcilia; cria factura CC</td></tr>
<tr><td>POST</td><td>/api/importar/xtb</td><td>Parse XTB (preview)</td></tr>
<tr><td>POST</td><td>/api/importar/xtb/confirmar</td><td>Grava investimentos; cria/atualiza ativos</td></tr>
<tr><td>POST</td><td>/api/investimentos/saldo</td><td>Atualiza saldo da corretora</td></tr>
<tr><td>GET</td><td>/api/importacoes</td><td>Lista importacoes</td></tr>
<tr><td>DELETE</td><td>/api/importacoes/&lt;id&gt;</td><td>Apaga importacao + transaccoes</td></tr>
<tr><td>GET</td><td>/api/checklist-importacoes</td><td>Checklist de extratos por mes/ano</td></tr>
<tr><td>GET</td><td>/api/ativos</td><td>Lista ativos</td></tr>
<tr><td>PUT</td><td>/api/ativos/&lt;id&gt;</td><td>Edita ativo</td></tr>
<tr><td>GET</td><td>/api/investimentos/carteira</td><td>Estado da carteira (qtd, preco medio)</td></tr>
<tr><td>GET</td><td>/api/investimentos/transacoes</td><td>Lista de transaccoes de investimento</td></tr>
<tr><td>GET</td><td>/api/investimentos/precos</td><td>Precos live + P&amp;L, variacoes, CAGR</td></tr>
<tr><td>GET</td><td>/api/noticias/feed</td><td>Feed de noticias</td></tr>
<tr><td>GET</td><td>/api/noticias/indices</td><td>Cotacoes de indices</td></tr>
<tr><td>POST</td><td>/api/noticias/resumo</td><td>Resumo de mercado (Claude)</td></tr>
<tr><td>GET</td><td>/api/reconciliacao/saude</td><td>Saude global da reconciliacao</td></tr>
<tr><td>GET</td><td>/api/reconciliacao/&lt;conta&gt;</td><td>Reconciliacao de uma conta</td></tr>
<tr><td>POST</td><td>/api/reconciliacao/ajuste</td><td>Cria ajuste manual; emite evento</td></tr>
<tr><td>GET</td><td>/api/cartoes/facturas</td><td>Lista facturas de cartao</td></tr>
<tr><td>GET</td><td>/api/cartoes/pendentes</td><td>Cartoes em uso / utilizacoes pendentes</td></tr>
<tr><td>POST</td><td>/api/cartoes/pairing</td><td>Pairing manual pagamento-factura</td></tr>
<tr><td>POST</td><td>/api/cartoes/pairing/automatico</td><td>Pairing automatico FIFO</td></tr>
<tr><td>GET</td><td>/api/eventos</td><td>Lista eventos do event store</td></tr>
<tr><td>POST</td><td>/api/eventos/replay</td><td>Replay de todos os eventos</td></tr>
<tr><td>GET</td><td>/api/saldo/&lt;conta&gt;</td><td>Saldo numa data (time-travel)</td></tr>
<tr><td>POST</td><td>/api/categorizar/auto</td><td>Categoriza pendentes via IA</td></tr>
<tr><td>POST</td><td>/api/categorizar/regra</td><td>Cria regra manual; emite evento</td></tr>
<tr><td>GET</td><td>/api/regras-categoria</td><td>Lista regras (top 500 por uso)</td></tr>
<tr><td>GET</td><td>/api/orcamento/&lt;ano_mes&gt;</td><td>Consumo de orcamento do mes</td></tr>
<tr><td>POST</td><td>/api/orcamento</td><td>Define limite; emite evento</td></tr>
<tr><td>GET</td><td>/api/orcamento/sugerir</td><td>Propoe orcamentos por media N meses</td></tr>
<tr><td>GET</td><td>/api/forecast/mes-actual</td><td>Burn rate / projeccao do mes</td></tr>
<tr><td>GET</td><td>/api/calendario-debitos</td><td>Calendario de debitos previstos</td></tr>
<tr><td>GET</td><td>/api/recorrencias</td><td>Recorrencias detectadas</td></tr>
<tr><td>GET</td><td>/api/anomalias</td><td>Anomalias por categoria (z-score)</td></tr>
<tr><td>GET</td><td>/api/savings-rate</td><td>Taxa de poupanca (+ serie 12M)</td></tr>
<tr><td>GET</td><td>/api/subscricoes</td><td>Subscricoes activas e esquecidas</td></tr>
<tr><td>GET</td><td>/api/checklist/extratos-em-falta</td><td>Resumo de extratos em falta</td></tr>
<tr><td>POST</td><td>/api/importar/foto/preview</td><td>Claude Vision: imagem -> transaccoes (preview)</td></tr>
<tr><td>POST</td><td>/api/importar/foto/confirmar</td><td>Grava transaccoes da foto; auto-categoriza</td></tr>
<tr><td>GET</td><td>/api/maslow</td><td>Piramide de Maslow do periodo</td></tr>
<tr><td>GET</td><td>/api/latte-factor</td><td>Micro-compras recorrentes</td></tr>
<tr><td>GET</td><td>/api/narrativa-mes</td><td>Narrativa Claude do mes (cache)</td></tr>
<tr><td>POST</td><td>/api/pesquisa/semantica</td><td>Linguagem natural -> filtros</td></tr>
<tr><td>GET</td><td>/api/categorias/resumo-mes/&lt;ano_mes&gt;</td><td>Despesas por categoria enriquecidas</td></tr>
<tr><td>GET</td><td>/api/transacoes/agrupado</td><td>Agrupa por comerciante/dia/forma</td></tr>
<tr><td>GET</td><td>/api/categoria/&lt;id&gt;/drilldown</td><td>Drilldown de categoria no periodo</td></tr>
<tr><td>POST</td><td>/api/transacoes/recategorizar-bulk</td><td>Recategoriza em lote + aprende regra</td></tr>
</tbody></table>

<h2 id="paginas">1.6 Paginas (blueprints HTML)</h2>
<table><thead><tr><th>Path</th><th>Template</th><th>Funcao</th></tr></thead><tbody>
<tr><td>/</td><td>dashboard.html</td><td>Liquidez, patrimonio, cartoes, mes actual, calendario, savings, anomalias, subscricoes</td></tr>
<tr><td>/financas</td><td>financas.html</td><td>Maslow, H/U, Latte, narrativa; 5 vistas; pesquisa semantica IA</td></tr>
<tr><td>/investimentos</td><td>investimentos.html</td><td>Carteira XTB live + calculadora de projeccoes</td></tr>
<tr><td>/orcamentos</td><td>orcamentos.html</td><td>Orcamentos mensais com semaforo + sugestao 3M</td></tr>
<tr><td>/checklist</td><td>checklist.html</td><td>Foto IA (Vision) + extratos em falta + grelha mes x conta</td></tr>
<tr><td>/auditoria</td><td>auditoria.html</td><td>Event store + time-travel saldo + replay</td></tr>
<tr><td>/portfolio</td><td>portfolio.html</td><td>Visao consolidada do portfolio</td></tr>
<tr><td>/historico</td><td>historico.html</td><td>Importacoes</td></tr>
<tr><td>/categorias</td><td>categorias.html</td><td>Editar categorias</td></tr>
<tr><td>/importar</td><td>importar.html</td><td>Upload PDFs/CSVs/XLS</td></tr>
<tr><td>/noticias</td><td>noticias.html</td><td>Feed de noticias + indices</td></tr>
</tbody></table>

<h2 id="parsers">1.7 Parsers de importacao (parsers/__init__.py)</h2>
<p>Dois dispatchers de entrada: <code>parse_extrato(ficheiro, banco)</code> e <code>parse_xtb(ficheiro)</code>.</p>
<table><thead><tr><th>Fonte</th><th>Formatos</th><th>Funcao interna</th></tr></thead><tbody>
<tr><td>Santander (a ordem)</td><td>PDF / CSV / XLS</td><td>_parse_santander_pdf / _parse_santander</td></tr>
<tr><td>Santander Credito (cartao CC)</td><td>PDF / CSV</td><td>_parse_santander_cc_pdf</td></tr>
<tr><td>Bankinter (a ordem e CC)</td><td>CSV / XLS</td><td>_parse_bankinter</td></tr>
<tr><td>Cetelem (cartao)</td><td>PDF / CSV / XLS</td><td>_parse_cetelem_pdf / _parse_cetelem</td></tr>
<tr><td>Trade Republic</td><td>PDF</td><td>_parse_trade_republic_pdf</td></tr>
<tr><td>XTB (corretora)</td><td>XLSX / CSV / PDF</td><td>_parse_xtb_xlsx / _parse_xtb_csv / _parse_xtb_pdf</td></tr>
</tbody></table>
<p>PDFs abertos com <code>_open_pdf</code> (tenta passwords de <code>Config.PDF_PASSWORDS</code>). Auto-deteccao do banco
em PDF via texto da 1.a pagina. Auxiliares de parsing de valores/datas PT.</p>

<h2 id="servicos">1.8 Catalogo de servicos</h2>
<table><thead><tr><th>Servico</th><th>Funcao</th><th>Dependencias externas</th></tr></thead><tbody>
<tr><td>money.py</td><td>Conversao centimos&harr;EUR (Decimal ROUND_HALF_UP); fmt_eur</td><td>stdlib</td></tr>
<tr><td>seed.py</td><td>Categorias de sistema (protegidas) e contas conhecidas</td><td>&mdash;</td></tr>
<tr><td>categorizador_ia.py</td><td>3 camadas: cache regra -> keyword -> Claude; aprende RegraCategoria</td><td>Claude Haiku 4.5</td></tr>
<tr><td>narrativa.py</td><td>Narrativa mensal accionavel; cache por hash de contexto</td><td>Claude Haiku 4.5</td></tr>
<tr><td>visao_transacoes.py</td><td>Imagem -> transaccoes JSON; deteccao de duplicados</td><td>Claude Vision</td></tr>
<tr><td>pesquisa_semantica.py</td><td>Query PT-PT -> filtros estruturados</td><td>Claude Haiku 4.5</td></tr>
<tr><td>maslow.py</td><td>Piramide de Maslow (5 camadas) + racio H/U</td><td>&mdash;</td></tr>
<tr><td>latte_factor.py</td><td>Micro-compras x 10/20/30 anos a 7%</td><td>&mdash;</td></tr>
<tr><td>forecast.py</td><td>Burn rate, recorrencias, calendario de debitos</td><td>&mdash;</td></tr>
<tr><td>anomalias.py</td><td>Z-score por categoria (z&ge;2, &gt;30 EUR)</td><td>&mdash;</td></tr>
<tr><td>savings_rate.py</td><td>% poupanca + medias 3M/12M + serie</td><td>&mdash;</td></tr>
<tr><td>subscricoes.py</td><td>Subscricoes activas e esquecidas</td><td>&mdash;</td></tr>
<tr><td>agrupamentos.py</td><td>Por comerciante / dia-semana / forma-pagamento</td><td>&mdash;</td></tr>
<tr><td>reconciliacao.py</td><td>3 eixos: temporal / cruzado / historico; ajustes</td><td>&mdash;</td></tr>
<tr><td>cartoes.py</td><td>Facturas CC + pairing FIFO conta-corrente; liquidez real</td><td>&mdash;</td></tr>
<tr><td>event_store.py</td><td>emit/apply/replay; saldo_em_data (time-travel)</td><td>&mdash;</td></tr>
<tr><td>checklist_extratos.py</td><td>Detecta extratos em falta (bloco continuo)</td><td>&mdash;</td></tr>
<tr><td>orcamentos.py</td><td>Orcamentos com semaforo + sugestao por media</td><td>&mdash;</td></tr>
<tr><td>scheduler.py</td><td>APScheduler: precos (5min) + noticias (30min)</td><td>APScheduler</td></tr>
<tr><td>market_data.py</td><td>Cotacoes Yahoo (cache 120s, lock)</td><td>yfinance</td></tr>
<tr><td>news.py</td><td>Feed RSS (cache 5min) + indices</td><td>feedparser, yfinance</td></tr>
</tbody></table>

<h2 id="convencoes">1.9 Convencoes e invariantes</h2>
<ul>
<li><strong>Dinheiro:</strong> Integer centimos na BD; Float EUR na UI; sempre via <code>money.py</code>.</li>
<li><strong>Datas:</strong> objectos <code>date</code> Python; <code>func.to_char</code> (Postgres) / <code>func.strftime</code> (SQLite) por helper.</li>
<li><strong>Categorizacao:</strong> 3 camadas em ordem; cada novo descritivo cria <code>RegraCategoria</code>.</li>
<li><strong>Cartoes CC:</strong> pairing FIFO conta-corrente; nunca match exacto de valor; <code>valor_pago_centimos</code> permite parciais.</li>
<li><strong>Reconciliacao:</strong> 3 invariantes contabilisticas (&Sigma; pagamentos &le; &Sigma; utilizacoes; saldo+movimentos == saldo_actual; pagamentos == facturas_pagas).</li>
<li><strong>Event sourcing:</strong> endpoints de escrita chamam <code>emit(...)</code>; suporta replay e saldo time-travel.</li>
<li><strong>Categorias de sistema</strong> (<code>sistema=True</code>): nao apagar/renomear.</li>
<li><strong>Idempotencia:</strong> importacoes deduplicadas por <code>hash_ficheiro</code> (unique).</li>
</ul>

<div class="note"><strong>Configuracao por ambiente:</strong> a app le tudo de variaveis de ambiente
(<code>DATABASE_URL</code>, <code>ANTHROPIC_API_KEY</code>, <code>ANTHROPIC_MODEL</code>, <code>SECRET_KEY</code>,
<code>AUTH_USER</code>, <code>AUTH_PASSWORD</code>, <code>PDF_PASSWORDS</code>). <strong>Nenhum valor real foi incluido neste documento.</strong>
O leitor deve fornecer o seu proprio <code>.env</code>. O modelo Claude efectivo esta hardcoded como Haiku 4.5 nos servicos.</div>
</div>
"""


def construir_html():
    partes = []
    partes.append(
        "<!DOCTYPE html><html lang='pt'><head><meta charset='utf-8'>"
        "<title>Estrutura - Familia Mendes</title><style>" + CSS + "</style></head><body>"
    )

    # Capa
    partes.append(
        "<div class='cover'>"
        "<div class='title'>Familia Mendes</div>"
        "<div class='sub'>Gestao Financeira &middot; Estrutura e Codigo-Fonte</div>"
        "<div class='meta'>Aplicacao web Flask de gestao financeira pessoal<br>"
        "Documento tecnico de handoff<br>"
        "Autor: Alexandre Mendes<br>Data: " + DATA + "</div>"
        "<div class='warn'>Documento confidencial. Todas as credenciais, chaves de API e "
        "passwords foram excluidas. A configuracao e lida de variaveis de ambiente "
        "(ficheiro <code>.env</code> nao incluido).</div>"
        "</div>"
    )

    # Indice
    toc = ["<div class='toc'><h1>Indice</h1><ol>"]
    toc.append("<li><a href='#parte1'>Parte 1 &mdash; Visao geral e arquitectura</a><ol>")
    for t, a in [
        ("produto", "1.1 O que e a aplicacao"),
        ("stack", "1.2 Stack tecnica"),
        ("arvore", "1.3 Arvore de ficheiros"),
        ("modelo", "1.4 Modelo de dados"),
        ("endpoints", "1.5 Endpoints REST"),
        ("paginas", "1.6 Paginas"),
        ("parsers", "1.7 Parsers de importacao"),
        ("servicos", "1.8 Catalogo de servicos"),
        ("convencoes", "1.9 Convencoes e invariantes"),
    ]:
        toc.append("<li><a href='#{}'>{}</a></li>".format(t, a))
    toc.append("</ol></li>")
    toc.append("<li><a href='#parte2'>Parte 2 &mdash; Codigo-fonte completo</a><ol>")
    for titulo, _ in SECCOES_CODIGO:
        toc.append("<li><a href='#sec-{}'>{}</a></li>".format(slug(titulo), html.escape(titulo)))
    toc.append("</ol></li></ol></div>")
    partes.append("".join(toc))

    # Parte 1
    partes.append(ARQ)

    # Parte 2 (codigo)
    partes.append("<div class='section-intro'><h1 id='parte2'>Parte 2 &middot; Codigo-fonte completo</h1>"
                  "<p>Cada ficheiro e apresentado integralmente, com numeracao de linha, na ordem de leitura "
                  "recomendada. Total de ficheiros incluidos abaixo.</p></div>")

    em_falta = []
    incluidos = 0
    for titulo, ficheiros in SECCOES_CODIGO:
        partes.append("<h2 id='sec-{}' class='section-intro'>{}</h2>".format(slug(titulo), html.escape(titulo)))
        for caminho in ficheiros:
            conteudo = ler(caminho)
            if conteudo is None:
                em_falta.append(caminho)
                partes.append("<div class='file'><div class='file-head'>{}</div>"
                              "<p class='missing'>Ficheiro nao encontrado, omitido.</p></div>".format(html.escape(caminho)))
                continue
            for pad in PADROES_SEGREDO:
                if pad.search(conteudo):
                    print("ERRO SEGURANCA: padrao de segredo encontrado em", caminho, file=sys.stderr)
                    sys.exit(2)
            incluidos += 1
            partes.append(
                "<div class='file'><div class='file-head'>{}"
                "<span class='file-lang'>{}</span></div>{}</div>".format(
                    html.escape(caminho), linguagem(caminho), bloco_codigo(conteudo)
                )
            )

    partes.append("</body></html>")
    print("Ficheiros incluidos:", incluidos)
    if em_falta:
        print("Em falta (omitidos):", ", ".join(em_falta))
    return "".join(partes)


def main():
    doc = construir_html()
    with open(HTML_OUT, "w", encoding="utf-8") as f:
        f.write(doc)
    print("HTML escrito:", HTML_OUT, "(", len(doc), "bytes )")

    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    cmd = [
        chrome, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
        "--no-sandbox",
        "--print-to-pdf=" + PDF_OUT,
        "file://" + HTML_OUT,
    ]
    print("A converter para PDF...")
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if not os.path.exists(PDF_OUT):
        print("FALHOU. stderr:", res.stderr[-2000:], file=sys.stderr)
        sys.exit(1)
    print("PDF criado:", PDF_OUT, "(", os.path.getsize(PDF_OUT), "bytes )")


if __name__ == "__main__":
    main()
