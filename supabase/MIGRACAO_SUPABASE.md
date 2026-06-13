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

## Notas de portabilidade

- **Dinheiro**: cêntimos Integer na BD; EUR Float no JSON — igual ao Flask, via `money.ts`.
- **Regras de classificação** (salário só Santander, TI, pagamentos CC) portadas em `regras.ts`. Qualquer alteração tem de ser espelhada em ambos os lados enquanto coexistirem.
- **Datas**: trabalhadas como strings `YYYY-MM-DD` para evitar problemas de fuso.
- **Type-check**: `~/.deno/bin/deno check supabase/functions/api/index.ts`.
