# Brief: App comercial de Investimentos (multi-utilizador)

Documento para colar numa sessao do Claude Code. Objectivo: criar um produto SaaS para investidores de retalho em Portugal (XTB, Trade Republic, Degiro, Interactive Brokers e outras corretoras) a partir dos modulos de investimento da app pessoal "Familia Mendes" (este repositorio). Proposta principal: **todas as corretoras numa so carteira**, com desempenho real, exposicao (Raio-X) e analise das empresas.

## Instrucoes para o Claude Code

1. Ler tambem `docs/produto/requisitos-comuns.md` (seguranca, desempenho, qualidade, registo e pagamento): requisitos obrigatorios em todas as fases.
2. Ler este documento, o `CLAUDE.md` e `docs/paginas.md` (seccoes Investimentos e Empresas) do repositorio original.
3. Apresentar plano por fases com estimativa e esperar aprovacao antes de executar.
4. Perguntar as decisoes em aberto (secao 9) antes da fase em que sao necessarias.
5. Nunca tocar no projecto Supabase pessoal (`rwavodxbzxwvfyoxwqqn`) nem nos dados da familia Mendes. Conta Supabase, repositorio e Cloudflare Pages proprios (secao 3).
6. Nao fazer pedidos directos a SEC (EDGAR). Dados de insiders e gestores por fornecedores terceiros.
7. **Fora do ambito: tudo o que seja fiscal.** Copiar so os modulos listados na secao 2.
8. PT-PT, sem emojis, valores em centimos na BD.

## 1. Restricao regulatoria (ler primeiro)

Recomendacoes personalizadas sobre instrumentos financeiros sao consultoria para investimento e exigem autorizacao da CMVM. O produto e uma ferramenta de **informacao e calculo**:

- Permitido: carteira, desempenho, exposicao, metricas fundamentais, alertas sobre regras **definidas pelo proprio utilizador**.
- Proibido: "compra/vende X", sugestoes de realocacao geradas pela app, planos de investimento pre-definidos, rankings com indicacao de accao.
- Disclaimer visivel em todas as paginas. Validar o texto final com advogado antes do lancamento.

Por isso os modulos Plano, Realocacao, Revisao de posicoes e Coach da app pessoal **nao entram** tal como estao; so podem entrar reescritos como regras configuradas pelo utilizador.

## 2. Ambito do produto

**Entra (v1):**

| Modulo | Origem no repo actual |
|---|---|
| Importacao de extractos de corretora | XTB (`movimentos_corretora`), Trade Republic; em `routes/investimentos.ts`, `importacao.ts`. Acrescentar Degiro e Interactive Brokers |
| Carteira consolidada multi-corretora | `routes/investimentos.ts`, `custodia.ts` |
| Desempenho (rentabilidade ponderada pelo tempo e pelo dinheiro, dividendos recebidos, comparacao com indice) | `routes/desempenho.ts`, `_shared/desempenho.ts` |
| Raio-X (exposicao por pais, sector, moeda, sobreposicao de ETF) | `routes/raiox.ts`, `_shared/grupos_sector.ts` |
| Calendario e historico de dividendos | a partir dos movimentos importados |
| Alertas de regras do utilizador (peso maximo por posicao, queda, concentracao) | novo, tabela `regras_utilizador` |

**v2 (com fornecedor de dados licenciado):** ficha da empresa (`routes/fundamentais.ts`, `_shared/saude.ts`: Altman Z, Piotroski F, accruals; `tecnico.ts`, `resultados.ts`), insiders (`routes/insiders.ts`).

**Fica de fora:** qualquer funcionalidade fiscal; `xtb_plano.ts`, `routes/coach.ts`, `decisoes.ts`, `teses.ts`, `radar.ts`, `semana.ts`, `a_analisar.ts`, `objectivo.ts`, revisao trimestral. Gestao financeira mensal: ver `app-gestao-financeira.md`.

## 3. Arquitectura alvo

- Repositorio novo, so Edge Functions (Deno/TS) + frontend estatico. Sem Flask.
- Claude Haiku 4.5 para leitura de formatos novos de extracto e resumos da ficha (v2).

### Contas e custos (decidido: custo fixo zero ate haver receita)

| Servico | Configuracao | Custo |
|---|---|---|
| GitHub | Mesma organizacao Free das apps comerciais, repositorio privado desta app | 0 |
| Supabase | **Conta Supabase nova, exclusiva das apps comerciais** (a mesma da app de gestao financeira). Segundo projecto gratuito dessa conta, regiao UE | 0 (Free) |
| Frontend | **Cloudflare Pages** (Free, uso comercial permitido). **Nao usar Vercel**: o plano Hobby proibe uso comercial | 0 |
| Email | Cloudflare Email Routing para o Gmail | 0 |
| Pagamentos | Stripe, so comissao por pagamento | 0 fixo |
| IA | Anthropic por uso, controlado por quotas | residual |
| Cambios | BCE (gratuito, uso livre) | 0 |
| Precos de mercado | Yahoo Finance ate 20 utilizadores pagantes; depois Marketstack Basic (ver secao 3.1) | 0 ate 20 pagantes; ~10 USD/mes depois |

### 3.1 Fonte de precos de mercado (decidido pelo Alexandre, Nov/2026)

| Fase | Fonte |
|---|---|
| Ate 20 utilizadores pagantes | Yahoo Finance (mesma leitura da app pessoal) |
| A partir do 20.o pagante | Marketstack Basic (~9,99 USD/mes, uso comercial indicado). Confirmar antes cobertura Euronext, XETRA, LSE e ETF UCITS; se nao cobrir, Tiingo |
| Sempre | Cambios BCE; precos dos extractos como alternativa quando a fonte falhar |

Risco aceite pelo Alexandre: os termos do Yahoo nao permitem uso comercial; o risco tecnico e bloqueio dos pedidos. Google Finance nao serve (sem API e termos proibem uso comercial). Nenhum plano gratuito pesquisado (Finnhub, Alpha Vantage, FMP, Twelve Data, EODHD) autoriza uso comercial.

Requisitos de implementacao:
- Interface unica `FontePrecos` (`obterPrecos(isins)`, `obterHistorico(isin, de, ate)`) com implementacoes `yahoo` e `marketstack`; a escolha vem de configuracao (secret `FONTE_PRECOS`), sem mudanca de codigo.
- Cache global partilhada por ticker (um pedido por ticker por dia para todos os utilizadores; intraday no maximo de 15 em 15 min), para minimizar pedidos.
- Job diario conta os utilizadores com `estado_subscricao = activo`; ao chegar a 20 envia alerta por email ao Alexandre para activar o Marketstack (nao muda sozinho, porque implica criar a conta e pagar).
- Se a fonte falhar: usar o ultimo preco em cache com indicacao da data, nunca mostrar erro ao cliente.

Limites do Supabase Free a acautelar: pausa apos 7 dias sem pedidos (ping diario por GitHub Action), sem backups automaticos (`pg_dump` diario cifrado por GitHub Action), 500 MB de BD. Passar a Pro so quando as subscricoes o pagarem.

## 4. Base de dados multi-tenant

| Tabela | Campos principais |
|---|---|
| `utilizadores_perfil` | user_id, moeda base, indice de comparacao, plano, estado_subscricao, stripe_customer_id |
| `corretoras` | user_id, tipo (xtb/trade_republic/degiro/ibkr/...), moeda base, titular |
| `movimentos_corretora` | user_id, corretora_id, data, tipo (compra/venda/dividendo/juro/deposito/levantamento/taxa), ticker, isin, quantidade, preco, moeda, cambio, valor_eur_centimos |
| `posicoes` | user_id, corretora_id, isin, quantidade, custo_medio_eur_centimos (derivada dos movimentos) |
| `regras_utilizador` | user_id, tipo (peso maximo, alerta de queda, concentracao), parametros jsonb |
| Caches globais (sem user_id) | precos, cambios BCE, mapa isin->pais/sector/composicao de ETF, fundamentais e insiders (v2) |

- RLS em todas as tabelas com dados do utilizador (`user_id = auth.uid()`). Caches globais so leitura para `authenticated`.
- A Edge Function corre cada pedido com o JWT do utilizador; service role so em webhooks e jobs de cache.
- Teste automatico de isolamento entre utilizadores.

## 5. Remover o que esta fixo para a familia Mendes

- Plano aprovado (SXR8 no nucleo, limites, alvo 14%) em `_shared/xtb_plano.ts`, `revisao.ts`, `niveis.ts`: sai do produto ou passa a `regras_utilizador`.
- Contas e corretoras fixas (`trade_republic`, `bpi`, XTB): passam a tabela `corretoras`.
- Procurar: `grep -rnE "SXR8|14|trade_republic|xtb" supabase/functions/api/routes/{investimentos,raiox,desempenho,custodia}.ts supabase/functions/_shared`.

## 6. Importadores de corretora: requisitos

- Um leitor deterministico por corretora (XTB, Trade Republic, Degiro, Interactive Brokers na v1; Revolut, Trading 212, Lightyear, Freedom24 depois), com extractos reais anonimizados como testes.
- Validacao obrigatoria: posicoes reconstruidas a partir dos movimentos tem de bater com as posicoes do extracto; saldo de caixa idem. Se nao bater, a importacao e recusada (mesma regra da app pessoal).
- Conversao para EUR com cambio BCE da data de cada operacao.
- Reimportar o mesmo extracto nao duplica movimentos (chave de deduplicacao por corretora).

## 7. Funcionalidades novas

| Funcionalidade | Detalhe |
|---|---|
| Registo e onboarding | Ver `requisitos-comuns.md` secao 4; escolher corretoras; upload do historico |
| Corretoras | Degiro e Interactive Brokers na v1, restantes por pedido da beta |
| Alertas | Email quando uma regra do utilizador e ultrapassada |
| RGPD | Exportar e apagar conta |
| Landing | Foco "todas as tuas corretoras numa so carteira" |

## 8. Fases

| Fase | Conteudo | Estimativa |
|---|---|---|
| 0 | Repo, projecto Supabase (conta nova) e Cloudflare Pages; copiar modulos do ambito | 2-3 dias |
| 1 | Esquema multi-tenant, RLS, auth, teste de isolamento | 1-2 semanas |
| 2 | Importadores XTB, Trade Republic, Degiro e IBKR com validacao; cambios BCE | 2-3 semanas |
| 3 | Carteira consolidada, desempenho, Raio-X, dividendos | 2 semanas |
| 4 | Alertas de regras do utilizador | 1 semana |
| 5 | Stripe, landing, termos, disclaimer, revisao juridica | 1-2 semanas |
| 6 | Beta com 10-20 investidores | 1-2 meses |
| 7 (v2) | Ficha da empresa e insiders com fornecedor licenciado | 2 semanas |

## 9. Decisoes em aberto (perguntar ao Alexandre)

1. Nome, marca e dominio.
2. Preco final (referencia na secao 11).
3. Entidade que factura.

## 10. Fora do codigo (checklist)

- Parecer juridico sobre o enquadramento CMVM (informacao vs consultoria).
- Politica de privacidade, termos, RGPD, DPA com fornecedores.
- Licenca comercial dos dados de mercado.

## 11. Preco de referencia (pesquisa de concorrentes, Nov/2026)

Concorrentes de carteira: getquin Premium 89,99 EUR/ano; Parqet Plus ~108 EUR/ano; Delta ~54-108 USD/ano; Sharesight ~140 EUR/ano.

| Plano | Preco (IVA incluido) |
|---|---|
| Mensal | 6,99 EUR |
| Anual | 59 EUR (destacado) |
| Fundadores (primeiros 100) | 50% para sempre |

Validar na beta com a conversao trial para pago.
