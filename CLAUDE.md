# Família Mendes — Gestão Financeira

App de gestão financeira pessoal/familiar (Alexandre Mendes + Ana, contas em conjunto). **Produção: Supabase Edge Functions (backend) + Vercel (frontend estático), código em GitHub privado.** Render descontinuado (Junho/2026). BD em Supabase Postgres.

## Stack

- **Produção (backend)**: Supabase Edge Functions (Deno/TypeScript) em `supabase/functions/api` — router único que espelha `/api`. Deploy auto via GitHub Action.
- **Produção (frontend)**: HTML estático gerado por `scripts/build_frontend.py` (templates Jinja → `web/`), servido pelo Vercel com auto-deploy a cada push. `web/app-config.js` aponta os fetch `/api/*` para a Edge Function.
- **Dev local**: Flask 3 + SQLAlchemy + APScheduler (mesmo código/templates; os templates são a fonte do build estático). Correr com `AUTH_DISABLED=1 python run.py`.
- **BD**: PostgreSQL 17 (Supabase, eu-west-1, Ireland) — partilhada por Edge Functions e Flask local; SQLite só em dev offline.
- **Frontend UI**: Vanilla JS + Chart.js + Lucide icons (CDN, sem build de bundler)
- **IA**: Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) — categorização, narrativa mensal, visão (fotos), pesquisa semântica, importação de extratos
- **Auth**: Supabase Auth (password grant; token `fm_token` em localStorage) em produção; HTTP Basic Auth no Flask local

## URLs e contas

| Serviço | URL | Conta |
|---|---|---|
| App online (Vercel) | https://familiamendes.vercel.app (web-six-self-60 redirecciona) | login `alexandremendes1007@gmail.com` (Supabase Auth) |
| Backend (Edge Fn) | https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api | header `apikey` + `Authorization: Bearer <token>` |
| Repo | https://github.com/mendesmm1007/Familia-Mendes | `mendesmm1007` (privado) |
| Vercel | projecto `web` (team `team_bLbtpXDFxE27Gy07s2RlbvfX`) | `mendesmm1007` |
| Supabase | dashboard project `rwavodxbzxwvfyoxwqqn` | `alexandremendes1007@gmail.com` |
| Anthropic | console.anthropic.com | `somniumprs@gmail.com` (chave reutilizada) |
| ~~Render~~ | ~~dashboard.render.com~~ | descontinuado (Junho/2026) |

⚠ **Estas contas (mendesmm1007 / alexandremendes1007) são EXCLUSIVAS deste projecto.** Outros projectos usam contas diferentes. Não confundir.

## Credenciais

Todos os secrets em `.env` local (no `.gitignore`). Em produção: secrets das Edge Functions via `supabase secrets set` (`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`; `SUPABASE_DB_URL` é injectada pelo runtime). O `SUPABASE_ACCESS_TOKEN` para deploy está como secret no GitHub (usado pelo Action). **NUNCA commitar credenciais.**

Variáveis dev (`.env`): `DATABASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `SECRET_KEY`, `AUTH_USER`, `AUTH_PASSWORD`, `PDF_PASSWORDS`.

## Comandos essenciais

```bash
# Dev local (sem auth, com SQLite)
cd "/Users/alexandremendes/Desktop/APS CLaude code/Gestao"
source .venv/bin/activate
AUTH_DISABLED=1 python run.py    # http://127.0.0.1:5050

# Dev local apontado a Postgres remoto
DATABASE_URL='postgresql://...' AUTH_DISABLED=1 python run.py

# Relatorio mensal no Flask local: corre o codigo da Edge Function via Deno
# (app/services/edge_local.py -> scripts/edge_local.ts). Precisa do Deno e do Postgres.

# Dev seguro contra o Postgres de producao: sem scheduler nem seeds de arranque,
# BD so de leitura (DevReadOnlyError) e so em 127.0.0.1 (app/dev_safety.py)
DATABASE_URL='postgresql://...' AUTH_DISABLED=1 DISABLE_BACKGROUND_JOBS=1 DEV_DB_READ_ONLY=1 HOST=127.0.0.1 python run.py

# Auditorias
python scripts/auditoria_mensal.py           # cruza KPIs/Maslow/Savings/BD direto
python scripts/categorizar_backfill.py       # IA classifica pendentes
python scripts/migrar_para_postgres.py       # SQLite → Postgres (idempotente)

# Build do frontend estático (templates -> web/) antes de commitar mudanças de UI
python scripts/build_frontend.py

# Deploy (tudo via GitHub)
git push origin main
#   -> Vercel faz auto-deploy do frontend (web/)
#   -> GitHub Action faz deploy das Edge Functions (em mudanças a supabase/functions/**)

# Deploy manual da Edge Function: o GitHub Action nao publica desde Out/2026 (secret por actualizar).
# O token (permissao edge_functions_write) esta no .env. Confirmar depois com /api/_health (actualizar a versao em index.ts).
set -a; source .env; set +a; npx --yes supabase@latest functions deploy api --project-ref rwavodxbzxwvfyoxwqqn --yes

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
templates/                       Jinja2; mobile-first; base.html auth-aware. FONTE do build estático.
app/static/css/main.css          Design system completo + media queries 1024/768/480/380
scripts/build_frontend.py        Gera web/ (HTML estático Vercel) a partir dos templates
scripts/                         Migrações + auditoria
supabase/functions/api/          Backend de produção (Deno/TS): index.ts router + routes/ + _shared/
web/                             Frontend estático servido pelo Vercel (gerado; app-config.js = shim API)
.github/workflows/               GitHub Actions (deploy-supabase.yml: deploy Edge Function)
data/financas.db                 SQLite local (NÃO no git)
.env                             Local secrets (NÃO no git)
```

## Importação de extractos (regra de garantia)

- Formatos conhecidos (Santander à ordem e crédito, Cetelem, Trade Republic, Bankinter conta e cartão, BPI ordem em Excel do BPI Net) são lidos por leitores determinísticos em `supabase/functions/api/routes/extratos_conhecidos.ts` (+ `parseCetelem` em `importacao.ts`). A IA só lê formatos novos.
- Toda a leitura passa por `interpretarExtracto` e `validarLeitura`: se não bater com as contas do próprio extracto (saldo inicial + movimentos = saldo final, saldo linha a linha, totais do resumo), a importação é recusada. Não há "importar mesmo assim".
- Antes de publicar qualquer alteração a `importacao.ts`, `extratos_conhecidos.ts` ou `templates/importar.html`: `scripts/validar_extratos.sh` tem de dar 38/38 (ou mais, com novos extractos). O hook `.githooks/pre-push` corre-o automaticamente (`git config core.hooksPath .githooks`).
- Novo formato de banco: acrescentar um leitor em `extratos_conhecidos.ts`, confirmar com `validar_extratos.sh`, e só depois publicar.
- Reconciliação BD vs extractos e auditoria de duplicados: `.venv/bin/python scripts/reconciliar_extratos.py reconciliar|duplicados`.

## Convenções de código

- **PT-PT**, sem acentos quando ASCII obrigatório (ex: HTTP headers, descritivos de regras)
- **Sem emojis em código** (excepto `Categoria.icone` que usa Unicode)
- **Sem comentários redundantes** (não explicar o "que"; só "porquê" quando não-óbvio)
- **Valores monetários**: Integer cêntimos na BD; Float EUR na UI/JSON; sempre via helpers `money.py`
- **Datas**: `date` Python (não strings); `func.to_char(col, 'YYYY-MM')` em Postgres ou `func.strftime(...)` em SQLite via helper
- **Categorização**: 3 camadas em ordem (cache → keyword → Claude); cada novo descritivo cria `RegraCategoria`
- **Avaliações da IA** (`scripts/avaliacao/`): antes e depois de mexer no classificador (`_shared/categorizador.ts`) ou na pesquisa IA (`routes/pesquisa.ts`), correr `set -a; source .env; set +a; SUPABASE_DB_URL=$DATABASE_URL ~/.deno/bin/deno run -A scripts/avaliacao/categorizacao.ts 100 <semente>` (correcções manuais como respostas certas, cada caso escondido dos exemplos; testar regras novas noutra semente) e `.../pesquisa.ts` (20 perguntas fixas). Referência Nov/2026: categorização 66% (semente 21, 70% sem transferências a pessoas); pesquisa 20/20
- **Cartões CC** (`routes/pairing.ts`, corre em cada importação das contas envolvidas):
  - Cartão Santander: pago do Santander à ordem (`PAG.CTA.CART.3100…`) ↔ `PAGAMENTO CTA_CARTÃO` no extracto do cartão.
  - Cetelem: o débito directo da mensalidade é apresentado e devolvido (o utilizador paga por transferência manual); o pagamento é `PAG SERVICOS … 20839-961591846` no Santander ↔ `PAGAMENTO POR ENT E REF` na Cetelem.
  - Cartão Bankinter: débito a 20 do mês seguinte = total exacto das compras **processadas** no mês anterior (`CARTOES BKCF - DEB. MENSAL`), ou pagamento antecipado do que já está processado (`PAG. ANTECIPADO`). Facturas construídas por mês de processamento (`transacoes.data_processamento`), cada pagamento verificado ao cêntimo.
  - Os dois lados de cada pagamento ficam emparelhados (`transferencia_par_id`), ambos em `Créditos`. A factura N é paga pelos pagamentos entre o fecho N e o seguinte; depois do último extracto do cartão contam os pagamentos "em trânsito"; o que fica por pagar e transita para a factura seguinte segue o estado dela.
- **Reconciliação**: 3 invariantes contabilísticas como guard rails (Σ pagamentos ≤ Σ utilizações; saldo+movimentos==saldo_actual; pagamentos==facturas_pagas)
- **Categorias sistema** (`sistema=True`): não apagar/renomear. São: `Transferências Internas`, `Créditos`, `Reembolsos`, `Comissões Bancárias`, `Imposto Selo Cartão`, `Ajuste de Reconciliação`, `Empréstimos`, `Transferências para Terceiros`, `Operações de Capital`
- **Receitas extraordinárias**: marcadas à mão na edição do movimento (`transacoes.extraordinaria`); ficam fora das médias, da taxa de poupança (`relatorio.ts`, `analise.ts:porMes`) e do rendimento do Objectivo; o relatório mostra-as à parte.
- **Saúde financeira** (`_shared/saude.ts`): Altman Z, Piotroski F e accruals na ficha e na revisão trimestral, só informação (fora das regras do plano). **Insiders a 12 meses** pelo Yahoo (`routes/insiders.ts`, cache `insiders_yahoo`); sem dados no Yahoo (europeias) fica a leitura da rotina.
- **Cripto e REIT**: fora do plano nesta fase (aviso no Estado dos dados).
- **Operações de Capital**: venda/compra de imóvel, amortização antecipada, dívida a familiares. Excluídas de entradas e saídas (`regras.ts` `isEntradaReal`/`isSaidaReal`) e das médias; o relatório mostra-as à parte.
- **Relatório mensal** (`routes/relatorio.ts`): séries desde `MEDIA_DESDE` (2026-06), alvo de poupança `TAXA_POUPANCA_ALVO` (30%), base por defeito média 6M. Transferências para XTB/BPI/Trade Republic contam como poupança (destino), não despesa; o investido vem dos depósitos do extracto XTB (`movimentos_corretora`). Prestação do crédito habitação novo (transferido em Out/2026): `PRESTACOES_PREVISTAS` (1.068 €) até ao primeiro débito real.
- **Salário**: SÓ entra na conta `santander`. Entradas noutras contas com nome próprio (ALEXANDRE/REFOCO/REFIRVO) = TI; com outros nomes = `Transferências` (entradas) ou `Transferências para Terceiros` (saídas)
- **Mapeamento descritivo→cartão** (em `cartoes.py`): `31005126737670011` → `credito_santander`; `CARTOES BKCF` → `bankinter_cc`

## Decisões fechadas (NÃO re-litigar)

- ✅ **Produção = Supabase Edge Functions (backend) + Vercel (frontend) + GitHub (auto-deploy)**. Render descontinuado (Junho/2026). Reverteu a decisão anterior anti-Vercel: os parsers de extratos passaram a IA (Claude) em vez de libs Python, removendo a dependência de APScheduler/uploads server-side.
- ✅ Auth produção = Supabase Auth (password grant). HTTP Basic Auth só no Flask local.
- ✅ Postgres Supabase partilhado por Edge Functions e Flask local; SQLite só dev offline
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
| `/` | **Finanças** (início): 4 cartões fixos (liquidez própria, reserva BPI, último mês fechado, próximos 30 dias) + sub-abas **Resumo** (mês actual, débitos, últimos meses, cartões) · **Movimentos** (pesquisa IA, filtros, vistas, edição) · **Orçamento** (limites, subscrições, latte factor) · **Relatório** (analítico em 12 secções: resultados vs média, rácios, ponte da poupança, mapa de desvios, preço vs volume, ritmo, comerciantes, recorrentes, oportunidades, projecção, qualidade). `/financas`, `/orcamentos` e `/relatorio-mensal` redireccionam para a sub-aba |
| `/patrimonio` | **Património · Onde estou**: património líquido, composição, evolução, contas (BPI = reserva para oportunidades), bens e dívidas; cartão **Fim da taxa fixa** (`routes/credito_revisao.ts`, `/api/patrimonio/credito-revisao`: Euribor 6M do BCE, parâmetro `euribor_6m` de reserva, prestação em 4 cenários e limiar amortizar vs investir) (`/portfolio` redirecciona) |
| `/objetivos` | **Objectivo · Para onde vou**: cartão **Marcos do capital investido** (`Projeccao.marcosCapital`: 25k a 1M e independência); cartão **O que mais move a data** (cada alavanca isolada no motor `projeccao.js`: aportes, despesa, retorno, inflação, reserva); projecção única do plano (no topo, a data da independência em intervalo pelo Monte Carlo de `analise.ts:simular`, com os pressupostos do plano), fundo de emergência, situação de partida e horizontes, FIRE, cenários a longo prazo (Monte Carlo) |
| `/investimentos` | **Investimentos**: Carteira (XTB live com preço médio + evolução; aba Plano com **Como correram as compras** (`/api/investimentos/avaliacao-compras`: cada compra face ao SXR8 aos 6 e 12 meses e hoje, em EUR); Raio-X com **Custódia por corretora** (`routes/custodia.ts`, tabela `corretoras`, limite nos Pressupostos); transparência dos ETF com os 10 maiores do Yahoo + pesos manuais (`_shared/transparencia_viva.ts`); cartão **Fecho do mês** (`routes/fecho.ts` + `_shared/fecho.ts`: rentabilidade do mês face ao MSCI World e S&P 500, contribuição de cada posição, aportes face ao plano, mudanças nas teses; cada mês fechado fica em `fechos_mensais`); cartão **Teste de stress e disciplina** em `routes/desempenho.ts` + `_shared/risco.ts`: beta 36 meses face ao SXR8 e queda estimada, acções individuais face ao mesmo dinheiro no SXR8, custo da liquidez parada) · **Raio-X** (`app/static/js/raiox.js` + `/api/investimentos/raiox`, `routes/raiox.ts`: score 0-100 em 4 eixos (limites do plano, concentração sectorial, qualidade e preço das individuais), exposição por sector (Yahoo, cache semanal em `perfil_activos`) e região (acções pelo país; ETF por `REGIOES_ETF` em `_shared/transparencia.ts`, aproximado e datado), pontos a melhorar, simulação "e se eu comprar X", exportar PDF) · Plano (no topo, **Revisão de posições** pelas 5 regras de venda, `_shared/revisao.ts`, tabela posição × regra; regras em `docs/plano_investimento.json`, `scripts/plano.py`) · Realocação |
| `/pesquisa` | **Pesquisa**: Empresas com 3 vistas (`app/static/js/fundamentais.js`): **Tabela de análise** (rácios com cor por célula; múltiplos face à mediana histórica da própria empresa, qualidade com limites fixos), **Comparar** (até 4 empresas por ano) e a secção **Números** + **DCF invertido** da ficha (crescimento do FCF que o preço exige para o `retorno_alvo` do plano; só verificação, o valor justo segue a JF). Dados de `/api/investimentos/fundamentais` (`routes/fundamentais.ts` + `_shared/fundamentais.ts`, Yahoo fundamentals-timeseries, sem SEC): o Yahoo só dá 4 anos, por isso cada exercício fica em `fundamentais_anuais` e o histórico cresce; `fundamentais_ttm` refresca a cada 6 dias (`?forcar=1` força). Topo da aba: **Esta semana** (`app/static/js/semana.js`, `/api/investimentos/semana` em `routes/semana.ts`: resultados divulgados, próximos 7 dias, mudanças de preço/qualidade, gestores e compras de administradores nas tuas empresas, mais a leitura semanal da rotina, chave `semanal`), **A analisar** (`routes/a_analisar.ts`, `/api/investimentos/a-analisar`: pedido de estudo de uma empresa fora do universo com primeira leitura numérica do Yahoo; a rotina junta o texto (passo 2c); "Juntar ao universo" grava em `radar_empresas`, e o `GET` da rotina passa a ler o universo da BD), vista **Mapa** (mapa de calor 1s/1m/3m/12m por grupo de sector, por peso ou em grelha, `/api/investimentos/mapa`), **Próximos resultados** (calendário até hoje+28 dias, por semana; marcas tenho/acompanho/concorrente pelos grupos de `_shared/grupos_sector.ts`) e, na ficha, **Últimos resultados** (`app/static/js/resultados.js`, `/api/investimentos/resultados`, `routes/resultados.ts` + `_shared/resultados.ts`): trimestres do Yahoo acumulados em `fundamentais_trimestrais`, datas/estimativas/EPS real vs estimado pelo `quoteSummary` (cookie + crumb; reserva: eventos da rotina e última divulgação + 3 meses), estimativa da receita guardada antes de cada divulgação em `resultados_estimativas`, valuation no dia seguinte à divulgação em `resultados_estado`; guidance, segmentos, SWOT e conclusão escritos pela rotina na chave `resultados` (passo 2b do `ROTINA.md`; junta por trimestre, 8 mais recentes). **Fase 2** (`_shared/avaliacao.ts`, calculada em `routes/fundamentais.ts:avaliar`): score de qualidade 0-100 (crescimento, rentabilidade, solidez, accionista), categoria de preço em 5 níveis (desconto face ao valor justo com a regra prudente 50%, múltiplos face à mediana própria 25% e ao sector 25%), PEG e consenso de analistas do `quoteSummary`; registo diário em `pesquisa_historico` ("o que mudou desde a semana passada"); vista **Radar** (qualidade × preço, em dispersão ou matriz 3×3) e painel **Glossário**. Vista Lista: contexto do dinheiro, lista com pesquisa (nome, ticker ou sector, tecla `/`) e filtros, agrupada por preço face ao valor; a análise completa da empresa escolhida aparece ao lado (no telemóvel, substitui a lista), `/pesquisa#ob-TICKER`; a ficha tem a secção Contexto (gestores mundiais, eventos, receita por região, riscos geopolíticos), lida de `/api/investimentos/contexto` (tabela `contexto_dados`; reserva em `app/static/contexto/*.json`). Quem escreve é a rotina semanal do Claude Code na nuvem (`trig_011cUnS1cZTLGiBY4VycjPMp`, domingos 07:00 Lisboa, sem repositório nem conectores), que lê e grava em `/_rotina/contexto` com o cabeçalho `X-Rotina-Token` (secret `CONTEXTO_TOKEN` no Supabase e no `.env`), segundo `docs/contexto/ROTINA.md` (sem pedidos à SEC, leitura automática por rever). Depois de mudar o procedimento ou a lista de gestores: `.venv/bin/python scripts/contexto.py enviar` (`--fontes` para substituir a lista de gestores); `baixar` copia a última leitura para os ficheiros de reserva; `docs/watchlist/*.json`, `scripts/watchlist.py`) · Investidores e Temas (`docs/investidores`, `scripts/investidores.py`) · Documentos Workolic. Fichas novas: o utilizador envia a análise (PDF, texto ou vídeo) e a ficha é montada a partir desse conteúdo. Valores intrínsecos de terceiros (tabela JF Quality/Dividend Growth e Holygrail/Workolic) em `docs/valores_intrinsecos_jf.json` e `docs/valores_intrinsecos_workolic.json`, carregados com `scripts/valores_intrinsecos.py`; o valor justo das fichas segue a tabela da JF. `?tab=fichas`/`radar`, `/noticias` e `/workolic` redireccionam |
| | JS/CSS partilhado por Investimentos, Objectivo e Pesquisa: `app/static/js/investir.js`, `app/static/css/investir.css` (o build põe `?v=` de versão) |
| `/extractos` | **Extractos** (Dados & Config): o que falta importar (buracos, atrasados, a chegar) + grelha mês × banco com a % dos dias coberta pelos períodos dos extractos (`/api/extractos/cobertura`); marcar meses sem movimentos. Importar mostra só o resumo com ligação |
| `/revisao` | **Revisão** anual e trimestral (`objetivos.revisao_<ano>` e `revisao_<ano>-T<n>`). **Trimestral** em 8 passos: dados, valores justos (Workolic de 3 em 3 meses), o trimestre em números (fechos mensais), posições com regras e Z/F, **teses e checklist** por posição (`routes/teses.ts`, tabela `teses_posicoes`, preenchidas pelo utilizador), fechar ciclos (subscrições, liquidez parada), marcos do capital, notas. **Anual** (Nov-Dez) em 7 passos: dados em dia, valores justos, "comprarias hoje?" por posição, limites do plano, o ano em números, decisões para o ano, o plano. Estado em `objetivos.revisao_<ano>` (`routes/revisao_anual.ts`); passo a passo ou página única |
| `/pressupostos` | **Estado dos dados** no topo (`routes/dados.ts`, `/api/dados/estado`: rotina, Yahoo, valores justos e fichas, parâmetros, desdobramentos depois da primeira compra, produtos alavancados; faixa de aviso nas páginas de investimento) e **Pressupostos**: parâmetros editáveis com fonte e data (`_shared/parametros.ts`, `/api/parametros`, gravados em `objetivos.parametros`): retornos e volatilidades por classe, inflação de reserva, crescimento terminal do DCF, choque do teste de stress, pesos do score e da categoria de preço. Aviso quando passam 12 meses |
| `/auditoria` | Event store + time-travel saldo + replay |
| `/historico` | Importações |
| `/categorias` | Editar categorias |
| `/importar` | Upload PDFs/CSVs/XLS |

## Quando o utilizador pede algo, fluxo padrão

1. Identificar página/serviço afectado (procurar por nome do componente em CLAUDE.md ou grep)
2. Ler APENAS os ficheiros relevantes (não fazer audit completo)
3. Editar com mudanças mínimas. Mudanças de backend → `supabase/functions/`; mudanças de UI → `templates/` (e correr `python scripts/build_frontend.py` para regenerar `web/`)
4. Testar local: `lsof -i :5050 -t | xargs -r kill -9; sleep 2; AUTH_DISABLED=1 python run.py &`; Edge Functions: `~/.deno/bin/deno check supabase/functions/api/index.ts`
5. `git push origin main` → Vercel auto-deploy (frontend) + GitHub Action (Edge Functions)
6. Validar online: `https://web-six-self-60.vercel.app` (login) e `curl` à Edge Function com `apikey`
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
