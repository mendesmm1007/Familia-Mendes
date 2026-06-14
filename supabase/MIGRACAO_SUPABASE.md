# Migração Render → Supabase Edge Functions + Vercel

Reescrita do backend Flask/Python para **Supabase Edge Functions (Deno/TypeScript)**,
com o frontend a ser servido pelo **Vercel**. A base de dados (Supabase Postgres) **não muda**.

> Esta migração é feita **por fases**, cada uma testável. O backend Render
> mantém-se a funcionar até o novo backend estar completo (cutover só no fim).

---

## Arquitectura alvo

```
Browser
  │
  ▼
Vercel  (HTML estático + JS + Chart.js)   ← frontend
  │  fetch(BASE_API + '/dashboard/kpis' ...)
  ▼
Supabase Edge Function "api"  (Deno/TS)    ← backend REST (espelha /api do Flask)
  │
  ▼
Supabase Postgres  (já existente)          ← dados (inalterado)
```

`BASE_API` = `https://<project-ref>.supabase.co/functions/v1/api`

---

## Estado da migração

### ✅ Fase 1 — Fundação + 1º lote (FEITO)
Camada partilhada e endpoints portados fielmente do Python:

| Ficheiro | Conteúdo |
|---|---|
| `functions/_shared/db.ts` | Cliente Postgres (postgres.js) tipado |
| `functions/_shared/money.ts` | `eurToCentimos` / `centimosToEur` (= money.py) |
| `functions/_shared/regras.ts` | `isEntradaReal`/`isSaidaReal`/TI/cartões CC (= api.py) |
| `functions/_shared/{cors,http}.ts` | CORS, respostas JSON, bounds de mês |
| `functions/api/index.ts` | Router único por (método, path) |
| `functions/api/routes/categorias.ts` | GET/POST/PUT/DELETE categorias |
| `functions/api/routes/dashboard.ts` | kpis, saldo-mensal, gastos-categoria, ultimas-transacoes |
| `functions/api/routes/networth_fire.ts` | networth, objetivos, fundo-emergência, fire, monte-carlo |
| `functions/api/routes/coach.ts` | Coach IA (Claude via fetch + fallback heurístico) |

### ⏳ Fases seguintes (por fazer)
2. **Restantes endpoints de leitura**: dashboard/patrimonio, patrimonio-mensal, insights, financas (Maslow, latte factor, savings-rate, agrupamentos, anomalias, subscrições, forecast), investimentos, orçamentos, checklist, auditoria/event-store, reconciliação, cartões.
3. **Importação**: parsing de extractos via **Claude** (PDF/foto → transacções) em vez dos parsers Python — decisão tomada por ser a única via realista em Deno.
4. **Scheduler**: preços/notícias via **pg_cron** (Supabase) em vez de APScheduler.
5. **Auth**: migrar de HTTP Basic para Supabase Auth.
6. **Frontend Vercel**: converter os templates Jinja2 em HTML estático que aponta para `BASE_API`.
7. **Cutover**: desligar o Render.

---

## Pré-requisitos (o que preciso de ti)

1. **Instalar o Supabase CLI** (uma vez):
   ```bash
   brew install supabase/tap/supabase
   ```
2. **Autenticar e ligar ao projecto**:
   ```bash
   supabase login                       # abre o browser
   supabase link --project-ref rwavodxbzxwvfyoxwqqn
   ```
3. **Definir os secrets das Edge Functions** (a função precisa deles em produção):
   ```bash
   supabase secrets set ANTHROPIC_API_KEY=<a tua chave>
   supabase secrets set ANTHROPIC_MODEL=claude-haiku-4-5-20251001
   # SUPABASE_DB_URL é injectada automaticamente pelo runtime — não precisas definir.
   ```

> O Deno já está instalado localmente (em `~/.deno/bin/deno`) e o type-check passa.

---

## Deploy

```bash
supabase functions deploy api
```

Depois testar:
```bash
BASE=https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api
curl "$BASE/categorias"
curl "$BASE/dashboard/kpis?mes=2026-06"
curl "$BASE/networth"
curl "$BASE/fire"
curl "$BASE/coach"
```

## Testar localmente (opcional, precisa de Docker)

```bash
supabase start                          # sobe Postgres + runtime local
supabase functions serve api --env-file .env
# noutra shell:
curl "http://localhost:54321/functions/v1/api/categorias"
```

---

## Ingestão automática de extractos via Gmail (gmail-sync)

Função separada `gmail-sync` que lê o Gmail por OAuth2, deteta emails de bancos com
extractos em anexo, parseia-os com a IA (reutiliza `_shared/extracao_ia.ts`) e enche a
fila `importacoes_pendentes` para revisão manual em `/importar`. Nunca importa directo.

Setup:

1. **Migrações BD** (criam `gmail_oauth`, `importacoes_pendentes` e o cron):
   ```bash
   supabase db push     # aplica supabase/migrations/0001_* e 0002_*
   ```
2. **Google Cloud Console**: criar projecto, activar **Gmail API**, OAuth consent screen
   *External* em modo *Production* (não-verificada serve para uso pessoal; em *Testing* o
   refresh_token expira em 7 dias). Criar **OAuth client ID → Web application** com redirect
   URI `https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/gmail-sync/callback`.
   Scope usado: `gmail.modify` (necessário para o label `processado`).
3. **Secrets** (no projecto, partilhados pelas funções):
   ```bash
   supabase secrets set GOOGLE_CLIENT_ID=<...>
   supabase secrets set GOOGLE_CLIENT_SECRET=<...>
   supabase secrets set GOOGLE_REDIRECT_URI=https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/gmail-sync/callback
   supabase secrets set CRON_SECRET=<gerar forte>
   # E no Vault, para o pg_cron usar no header:
   #   SELECT vault.create_secret('<o mesmo CRON_SECRET>', 'CRON_SECRET');
   ```
4. **Deploy**:
   ```bash
   supabase functions deploy api
   supabase functions deploy gmail-sync
   ```
5. **Ligar**: em `/importar`, botão "Ligar Gmail" → consentir com `alexandremendes1007@gmail.com`.
6. **Correr o poller à mão** (o cron fá-lo de 30 em 30 min):
   ```bash
   curl -X POST https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/gmail-sync/run \
     -H "x-cron-secret: <CRON_SECRET>"
   ```

Notas: anexos protegidos por password ou >12 MB ficam em `estado='erro'` na fila (importar à
mão pelo fluxo normal). Os remetentes vigiados estão em `REMETENTES` no `gmail-sync/index.ts`.

## Notas de portabilidade

- **Dinheiro**: cêntimos Integer na BD; EUR Float no JSON — igual ao Flask, via `money.ts`.
- **Regras de classificação** (salário só Santander, TI, pagamentos CC) portadas em `regras.ts`. Qualquer alteração tem de ser espelhada em ambos os lados enquanto coexistirem.
- **Datas**: trabalhadas como strings `YYYY-MM-DD` para evitar problemas de fuso.
- **Type-check**: `~/.deno/bin/deno check supabase/functions/api/index.ts`.
