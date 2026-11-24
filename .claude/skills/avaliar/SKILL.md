---
name: avaliar
description: Corre as avaliações da IA da app Família Mendes (categorização contra as correcções do utilizador e pesquisa em linguagem natural) e compara com a referência. Usar com /avaliar, antes e depois de mexer no classificador ou na pesquisa IA.
---

# Avaliar a IA

Na raiz do projecto (custa cêntimos no Haiku; demora 1 a 3 minutos):

```bash
set -a; source .env; set +a
SUPABASE_DB_URL=$DATABASE_URL ~/.deno/bin/deno run -A scripts/avaliacao/categorizacao.ts 100 21 2>/dev/null
SUPABASE_DB_URL=$DATABASE_URL ~/.deno/bin/deno run -A scripts/avaliacao/pesquisa.ts 2>/dev/null
```

Referência (Nov/2026): categorização com exemplos 66% (70% sem transferências a pessoas), semente 21; pesquisa 20/20.

Reportar:
- Tabela: teste, resultado, referência, diferença.
- Erros que se repetem (mesmo padrão em 2 ou mais casos) e se pedem regra nova.
- Ao testar regras novas tiradas dos erros, medir também com outra semente (ex.: `100 33`): a semente de onde se tiraram as regras dá resultados falsamente bons.
- Se a referência mudar de forma estável, actualizá-la aqui e no `CLAUDE.md`.
