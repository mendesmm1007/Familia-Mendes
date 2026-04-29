# Família Mendes — Gestão Financeira

App Flask de gestão financeira pessoal/familiar (Alexandre Mendes + Sara). Deploy online em Render free, BD em Supabase Postgres, código em GitHub privado.

## Stack

- **Backend**: Flask 3 + SQLAlchemy + APScheduler
- **BD**: PostgreSQL 17 (Supabase, eu-west-1, Ireland) em produção; SQLite local em dev — mesmo código, diferença só no `DATABASE_URL`
- **Frontend**: HTML + Vanilla JS + Chart.js + Lucide icons (CDN, sem build)
- **IA**: Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) — categorização, narrativa mensal, visão (fotos), pesquisa semântica
- **Auth**: HTTP Basic Auth (flask-httpauth) — 1 utilizador
- **WSGI prod**: gunicorn 2 workers / 4 threads / timeout 120s

## URLs e contas

| Serviço | URL | Conta |
|---|---|---|
| App online | https://familia-mendes.onrender.com | user `alexandre` |
| Repo | https://github.com/mendesmm1007/Familia-Mendes | `mendesmm1007` (privado) |
| Render | dashboard.render.com | `alexandremendes1007@gmail.com` |
| Supabase | dashboard project `rwavodxbzxwvfyoxwqqn` | `alexandremendes1007@gmail.com` |
| Anthropic | console.anthropic.com | `somniumprs@gmail.com` (chave reutilizada) |

⚠ **Estas contas (mendesmm1007 / alexandremendes1007) são EXCLUSIVAS deste projecto.** Outros projectos usam contas diferentes. Não confundir.

## Credenciais

Todos os secrets em `.env` local (no `.gitignore`). Em produção, env vars do Render. **NUNCA commitar credenciais.**

Variáveis: `DATABASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `SECRET_KEY`, `AUTH_USER`, `AUTH_PASSWORD`, `PDF_PASSWORDS`, `PYTHON_VERSION`.

## Comandos essenciais

```bash
# Dev local (sem auth, com SQLite)
cd "/Users/alexandremendes/Desktop/Claude Code/Gestao"
source .venv/bin/activate
AUTH_DISABLED=1 python run.py    # http://127.0.0.1:5050

# Dev local apontado a Postgres remoto
DATABASE_URL='postgresql://...' AUTH_DISABLED=1 python run.py

# Auditorias
python scripts/auditoria_mensal.py           # cruza KPIs/Maslow/Savings/BD direto
python scripts/categorizar_backfill.py       # IA classifica pendentes
python scripts/migrar_para_postgres.py       # SQLite → Postgres (idempotente)

# Deploy
git push origin main    # Render faz redeploy automático em ~3 min

# Push c/ token (se necessário)
git push https://mendesmm1007:GHP_TOKEN@github.com/mendesmm1007/Familia-Mendes.git main
```

## Arquitectura

```
app/
├── models.py                    16 tabelas; SaldoConta.saldo_centimos é Integer; FK cíclica transacoes↔facturas_cartao
├── config.py                    DATABASE_URL com fallback SQLite; is_postgres() helper
├── __init__.py                  create_app(); HTTPBasicAuth se AUTH_USER+AUTH_PASSWORD definidos; /healthz público
├── routes/
│   ├── api.py                   Gigante. Todos os endpoints REST. ~2000 linhas.
│   └── *.py                     Routes por página (servem só HTML).
├── services/
│   ├── money.py                 eur_to_centimos / centimos_to_eur com Decimal ROUND_HALF_UP
│   ├── seed.py                  CONTAS_CONHECIDAS, CATEGORIAS_SISTEMA
│   ├── categorizador_ia.py      cache RegraCategoria → keyword → Claude (3 camadas)
│   ├── narrativa.py             Cache mensal por hash de contexto
│   ├── visao_transacoes.py      Claude Vision; foto → lista transacções
│   ├── pesquisa_semantica.py    NL → filtros Postgres
│   ├── maslow.py                5 camadas + rácio H/U
│   ├── latte_factor.py          Micro-compras × 30Y a 7%
│   ├── forecast.py              Burn rate + recorrências + calendário
│   ├── anomalias.py             Z-score por categoria
│   ├── savings_rate.py          % rendimento poupado + série 12M
│   ├── subscricoes.py           Activas + esquecidas
│   ├── agrupamentos.py          Por comerciante/dia-semana/forma-pagamento
│   ├── reconciliacao.py         3 eixos: temporal/cruzado/histórico
│   ├── cartoes.py               FacturaCartao + pairing FIFO conta-corrente
│   ├── event_store.py           emit / apply / replay / saldo_em_data (time-travel)
│   ├── checklist_extratos.py    Detecta extractos em falta (bloco contínuo)
│   └── parsers/                 Santander, Bankinter, Cetelem, Trade Republic, XTB
templates/                       Jinja2; mobile-first; base.html tem auth-aware sidebar
app/static/css/main.css          Design system completo + media queries 1024/768/480/380
scripts/                         Migrações + auditoria
data/financas.db                 SQLite local (NÃO no git)
.env                             Local secrets (NÃO no git)
render.yaml                      Blueprint Render
Procfile                         gunicorn config
```

## Convenções de código

- **PT-PT**, sem acentos quando ASCII obrigatório (ex: HTTP headers, descritivos de regras)
- **Sem emojis em código** (excepto `Categoria.icone` que usa Unicode)
- **Sem comentários redundantes** (não explicar o "que"; só "porquê" quando não-óbvio)
- **Valores monetários**: Integer cêntimos na BD; Float EUR na UI/JSON; sempre via helpers `money.py`
- **Datas**: `date` Python (não strings); `func.to_char(col, 'YYYY-MM')` em Postgres ou `func.strftime(...)` em SQLite via helper
- **Categorização**: 3 camadas em ordem (cache → keyword → Claude); cada novo descritivo cria `RegraCategoria`
- **Cartões CC**: pairing FIFO conta-corrente; nunca match exacto valor; `valor_pago_centimos` permite parciais
- **Reconciliação**: 3 invariantes contabilísticas como guard rails (Σ pagamentos ≤ Σ utilizações; saldo+movimentos==saldo_actual; pagamentos==facturas_pagas)
- **Categorias sistema** (`sistema=True`): não apagar/renomear. São: `Transferências Internas`, `Créditos`, `Reembolsos`, `Comissões Bancárias`, `Imposto Selo Cartão`, `Ajuste de Reconciliação`, `Empréstimos`, `Transferências para Terceiros`
- **Salário**: SÓ entra na conta `santander`. Entradas noutras contas com nome próprio (ALEXANDRE/REFOCO/REFIRVO) = TI; com outros nomes = `Transferências` (entradas) ou `Transferências para Terceiros` (saídas)
- **Mapeamento descritivo→cartão** (em `cartoes.py`): `31005126737670011` → `credito_santander`; `CARTOES BKCF` → `bankinter_cc`

## Decisões fechadas (NÃO re-litigar)

- ❌ Vercel/Netlify (serverless incompatível com APScheduler/uploads/Claude Vision >10s)
- ✅ Render Free com spin-down 15min — aceite
- ✅ HTTP Basic Auth (não Flask-Login com sessão)
- ✅ Postgres prod / SQLite dev — mesmo código
- ✅ Claude Haiku 4.5 (não Sonnet) para classificação e narrativa
- ✅ Categoria nova "Empréstimos" para amortizações de capital BKCF (não confundir com cartão)
- ✅ Rácio H/U ideal classe média PT: 15-25%

## Estado dos dados (Abril/2026)

- ~484 transacções (Dez/2025 a Abr/2026)
- ~99 regras de categorização aprendidas
- 6 facturas de cartão (3 Santander CC, 2 Cetelem, 1 Bankinter CC)
- 539 eventos no event store
- 17 orçamentos definidos (Abr/2026)
- 2 narrativas Claude geradas (Mar e Abr 2026)

## Páginas da app

| URL | Função |
|---|---|
| `/` | Dashboard — Liquidez Real, Património, Cartões, Mês actual, Calendário 30d, Savings, Anomalias, Subscrições |
| `/financas` | Pirâmide Maslow, H/U, Latte Factor, Narrativa Claude; 5 vistas (temporal/categoria/comerciante/forma/dia-semana); pesquisa semântica IA |
| `/investimentos` | Carteira XTB live + Calculadora de projeções (Maslow, Monte Carlo, benchmarks PT) |
| `/orcamentos` | Orçamentos mensais com semáforo + sugestão média 3M |
| `/checklist` | **Foto IA** (Claude Vision) + extractos em falta + grelha mês×conta |
| `/auditoria` | Event store + time-travel saldo + replay |
| `/portfolio` | Visão consolidada portfolio |
| `/historico` | Importações |
| `/categorias` | Editar categorias |
| `/importar` | Upload PDFs/CSVs/XLS |

## Quando o utilizador pede algo, fluxo padrão

1. Identificar página/serviço afectado (procurar por nome do componente em CLAUDE.md ou grep)
2. Ler APENAS os ficheiros relevantes (não fazer audit completo)
3. Editar com mudanças mínimas
4. Testar local: `lsof -i :5050 -t | xargs -r kill -9; sleep 2; AUTH_DISABLED=1 python run.py &`
5. `git push origin main` → Render redeploy automático em ~3 min
6. Validar online com `curl -u "alexandre:..."`
7. Reportar de forma concisa

## Skills Claude Code disponíveis (invocáveis quando relevante)

- `update-config` — alterar settings.json do harness
- `keybindings-help` — atalhos teclado
- `simplify` — rever código alterado em busca de simplificações
- `loop` — correr prompt em intervalo
- `schedule` — cron de agentes remotos
- `claude-api` — apps que usam SDK Anthropic

## Idioma + tom

Português europeu (PT-PT), formal mas directo. Sem rodeios. Sem "Claro!", "Com certeza", "Excelente!". Tabelas e bullets para informação densa. Linguagem técnica com explicações curtas onde necessário.
