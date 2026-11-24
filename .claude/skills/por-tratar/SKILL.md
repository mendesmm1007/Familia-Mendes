---
name: por-tratar
description: Ponto da situação da app Família Mendes num só resumo (extractos em falta, categorias a confirmar, orçamento, próximos débitos, empresas desta semana, estado dos dados, limites do plano, IRS). Usar quando o utilizador pede /por-tratar, "o que tenho por tratar" ou o ponto da situação das finanças.
---

# Por tratar

1. Na raiz do projecto, correr (só leitura, corre o código da Edge Function localmente contra a BD):
   ```bash
   set -a; source .env; set +a; SUPABASE_DB_URL=$DATABASE_URL ~/.deno/bin/deno run -A scripts/por_tratar.ts 2>/dev/null | tail -1
   ```
   A saída é um JSON numa linha. Se uma secção trouxer `erro`, dizê-lo nessa secção e seguir com as outras.

2. Escrever o resumo em PT-PT, sem emojis, por esta ordem e só com o que pede acção (secção sem nada a fazer: uma linha "em dia"):

   | Secção | Campo do JSON | O que mostrar |
   |---|---|---|
   | Fazer hoje | todas | 3 a 5 acções concretas, as mais urgentes primeiro, com a página onde se fazem |
   | Extractos | `extractos_em_falta.lista_accionavel` | Conta e mês em falta, urgentes primeiro (página `/extractos`) |
   | Categorias | `categorias_a_confirmar` | Quantas há e as 3 com mais movimentos (Finanças > Movimentos) |
   | Orçamento | `orcamento_mes`, `forecast_mes` | Categorias acima do limite (gasto/limite), as perto do limite, projecção do mês |
   | Próximos 14 dias | `proximos_debitos` | Total e os débitos maiores com data |
   | Empresas | `esta_semana_empresas` | Resultados divulgados e próximos das empresas que tens, e a leitura da rotina em 2 linhas |
   | Plano de investimento | `investimentos` | Alertas e limites excedidos, confrontados com o plano (só aportes corrigem; não sugerir vendas) |
   | Dados | `estado_dados.problemas` | Avisos e erros |
   | IRS | `irs_ano` | Avisos e imposto estimado |

3. Regras: tabelas e bullets; valores em € com vírgula decimal; não inventar dados que não estejam no JSON; não repetir números sem dizer o que fazer com eles. Não alterar nada na BD.
