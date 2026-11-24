# Brief: App comercial de Investimentos e IRS (multi-utilizador)

Documento para colar numa sessao do Claude Code. Objectivo: criar um produto SaaS para investidores de retalho em Portugal (XTB, Trade Republic e outras corretoras) a partir dos modulos de investimento da app pessoal "Familia Mendes" (este repositorio). Proposta principal: carteira consolidada e IRS do ano calculado (Anexo J e G) sem folhas de calculo.

## Instrucoes para o Claude Code

1. Ler tambem `docs/produto/requisitos-comuns.md` (seguranca, desempenho e qualidade): requisitos obrigatorios em todas as fases.
1. Ler este documento, o `CLAUDE.md` e `docs/paginas.md` (seccoes Investimentos e Empresas) do repositorio original.
2. Apresentar plano por fases com estimativa e esperar aprovacao antes de executar.
3. Perguntar as decisoes em aberto (secao 9) antes da fase em que sao necessarias.
4. Nunca tocar no projecto Supabase pessoal (`rwavodxbzxwvfyoxwqqn`) nem nos dados da familia Mendes. Conta Supabase, repositorio e Cloudflare Pages proprios (secao 3).
5. Nao fazer pedidos directos a SEC (EDGAR). Dados de insiders e gestores por fornecedores terceiros.
6. PT-PT, sem emojis, valores em centimos na BD.

## 1. Restricao regulatoria (ler primeiro)

Recomendacoes personalizadas sobre instrumentos financeiros sao consultoria para investimento e exigem autorizacao da CMVM. O produto e uma ferramenta de **informacao e calculo**:

- Permitido: carteira, desempenho, exposicao, metricas fundamentais, calculo de IRS, alertas sobre regras **definidas pelo proprio utilizador**.
- Proibido: "compra/vende X", sugestoes de realocacao geradas pela app, planos de investimento pre-definidos, rankings com indicacao de accao.
- Disclaimer visivel em todas as paginas. Validar o texto final com advogado antes do lancamento.

Por isso os modulos Plano, Realocacao, Revisao de posicoes e Coach da app pessoal **nao entram** tal como estao; so podem entrar reescritos como regras configuradas pelo utilizador.

## 2. Ambito do produto

**Entra (v1):**

| Modulo | Origem no repo actual |
|---|---|
| Importacao de extractos de corretora | XTB (`movimentos_corretora`), Trade Republic; em `routes/investimentos.ts`, `importacao.ts` |
| Carteira consolidada e desempenho | `routes/investimentos.ts`, `desempenho.ts`, `_shared/desempenho.ts`, `custodia.ts` |
| Raio-X (exposicao por pais, sector, moeda, sobreposicao de ETF) | `routes/raiox.ts`, `_shared/grupos_sector.ts` |
| IRS do ano | `routes/irs.ts`: mais-valias FIFO por lote, dividendos por pais com credito de imposto, juros, englobamento vs taxa liberatoria |
| Ficha da empresa (fundamentais, saude, tecnico, resultados) | `routes/fundamentais.ts`, `_shared/saude.ts` (Altman Z, Piotroski F, accruals), `tecnico.ts`, `resultados.ts` |
| Insiders | `routes/insiders.ts` (Yahoo, cache) |
| Precos e mercado | `_shared/market_data.ts` |

**Fica de fora ou so depois de reescrito (secao 1):** `xtb_plano.ts`, `routes/coach.ts`, `decisoes.ts`, `teses.ts`, `radar.ts`, `semana.ts`, `a_analisar.ts`, `objectivo.ts`, revisao trimestral. Gestao financeira mensal: ver `app-gestao-financeira.md`.

## 3. Arquitectura alvo

- Repositorio novo, so Edge Functions (Deno/TS) + frontend estatico. Sem Flask.
- Claude Haiku 4.5 para leitura de formatos novos de extracto e resumos da ficha.

### Contas e custos (decidido: custo fixo zero ate haver receita)

| Servico | Configuracao | Custo |
|---|---|---|
| GitHub | Mesma organizacao Free das apps comerciais, repositorio privado desta app | 0 |
| Supabase | **Conta Supabase nova, exclusiva das apps comerciais** (a mesma da app de gestao financeira). Segundo projecto gratuito dessa conta, regiao UE | 0 (Free) |
| Frontend | **Cloudflare Pages** (Free, uso comercial permitido). **Nao usar Vercel**: o plano Hobby proibe uso comercial | 0 |
| Email | Cloudflare Email Routing para o Gmail | 0 |
| Pagamentos | Stripe, so comissao por pagamento | 0 fixo |
| IA | Anthropic por uso, controlado por quotas | residual |
| Dados de mercado | **Nenhum na v1**: a v1 vive dos extractos da corretora e do IRS (cambios BCE sao gratuitos). Ficha da empresa so quando houver receita para um fornecedor com licenca comercial (o Yahoo nao permite uso comercial; avaliar FMP, EODHD, Twelve Data) | 0 |

Limites do Supabase Free a acautelar: pausa apos 7 dias sem pedidos (ping diario por GitHub Action), sem backups automaticos (`pg_dump` diario cifrado por GitHub Action), 500 MB de BD. Passar a Pro so quando as subscricoes o pagarem.

## 4. Base de dados multi-tenant

| Tabela | Campos principais |
|---|---|
| `utilizadores_perfil` | user_id, residencia fiscal (PT continente/Acores/Madeira), opcao englobamento, plano, estado_subscricao, stripe_customer_id |
| `corretoras` | user_id, tipo (xtb/trade_republic/ibkr/degiro/...), moeda base, titular |
| `movimentos_corretora` | user_id, corretora_id, data, tipo (compra/venda/dividendo/juro/deposito/levantamento/taxa/imposto), ticker, isin, quantidade, preco, moeda, cambio, valor_eur_centimos, imposto_retido_centimos, pais_fonte |
| `lotes` | user_id, isin, data_aquisicao, quantidade_restante, custo_eur_centimos (FIFO) |
| `regras_utilizador` | user_id, tipo (peso maximo, alerta de queda, etc.), parametros jsonb |
| Caches globais (sem user_id) | precos, fundamentais, insiders, cambios BCE, mapa isin->pais/sector |

- RLS em todas as tabelas com dados do utilizador (`user_id = auth.uid()`). Caches globais so leitura para `authenticated`.
- A Edge Function corre cada pedido com o JWT do utilizador; service role so em webhooks e jobs de cache.
- Teste automatico de isolamento entre utilizadores.

## 5. Remover o que esta fixo para a familia Mendes

- Plano aprovado (SXR8 no nucleo, limites, alvo 14%) em `_shared/xtb_plano.ts`, `revisao.ts`, `niveis.ts`: sai do produto ou passa a `regras_utilizador`.
- Taxa marginal fixa de 25% em `irs.ts`: passa a calculo pelos escaloes do ano com rendimento indicado pelo utilizador.
- Contas e corretoras fixas (`trade_republic`, `bpi`, XTB): passam a tabela `corretoras`.
- Procurar: `grep -rnE "SXR8|14|0\.25|trade_republic|xtb" supabase/functions/api/routes/{investimentos,irs,raiox,desempenho}.ts supabase/functions/_shared`.

## 6. IRS: requisitos

- Mais-valias FIFO por lote em EUR, cambio BCE da data de cada operacao.
- Dividendos e juros por pais da fonte, imposto retido e credito por dupla tributacao (limites das convencoes).
- Simulacao taxa liberatoria 28% vs englobamento, com escaloes do ano.
- Exportar quadros prontos para o Anexo J (8A, 9.2A, 9.2B) e Anexo G quando aplicavel, com o codigo de pais.
- Bateria de testes com casos reais anonimizados e valores confirmados por contabilista.
- Tabelas fiscais versionadas por ano.

## 7. Funcionalidades novas

| Funcionalidade | Detalhe |
|---|---|
| Registo e onboarding | Supabase Auth; escolher corretoras; upload do extracto anual e historico |
| Corretoras novas | Interactive Brokers, Degiro, Revolut, Lightyear, Freedom24 (por prioridade da beta) |
| Pagamentos | Stripe; modelo a decidir (subscricao ou pagamento anual na epoca do IRS) |
| RGPD | exportar e apagar conta |
| Landing | foco "IRS da XTB e Trade Republic em minutos" |

## 8. Fases

| Fase | Conteudo | Estimativa |
|---|---|---|
| 0 | Repo, projecto Supabase (conta nova) e Cloudflare Pages; copiar modulos do ambito | 2-3 dias |
| 1 | Esquema multi-tenant, RLS, auth, teste de isolamento | 1-2 semanas |
| 2 | Importadores XTB e Trade Republic genericos, lotes FIFO, cambios BCE | 2 semanas |
| 3 | IRS completo com testes validados por contabilista | 2-3 semanas |
| 4 | Carteira e Raio-X a partir dos extractos; ficha da empresa so com fornecedor licenciado (quando houver receita) | 2 semanas |
| 5 | Stripe, landing, termos, disclaimer, revisao juridica | 1-2 semanas |
| 6 | Beta com 10-20 investidores antes da epoca do IRS (Abril-Junho) | 1-2 meses |

## 9. Decisoes em aberto (perguntar ao Alexandre)

1. Nome, marca e dominio.
2. Modelo de preco: subscricao mensal ou pagamento anual por declaracao.
3. Quando passar a fornecedor de dados de mercado pago (so com receita).
4. Entidade que factura.
5. Parceria com contabilista para validar os calculos e servir de canal de venda.
6. Lancar so com IRS (v0 mais rapida) ou ja com carteira e ficha.

## 10. Fora do codigo (checklist)

- Parecer juridico sobre o enquadramento CMVM (informacao vs consultoria).
- Politica de privacidade, termos, RGPD, DPA com fornecedores.
- Licenca comercial dos dados de mercado.
- Disclaimer: o calculo de IRS e indicativo; responsabilidade da declaracao e do contribuinte.
