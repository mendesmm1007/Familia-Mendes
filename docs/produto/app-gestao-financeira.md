# Brief: App comercial de Gestao Financeira Mensal (multi-utilizador)

Documento para colar numa sessao do Claude Code. Objectivo: criar um produto SaaS de gestao financeira familiar a partir da app pessoal "Familia Mendes" (este repositorio), vendido por subscricao em Portugal.

## Instrucoes para o Claude Code

1. Ler tambem `docs/produto/requisitos-comuns.md` (seguranca, desempenho e qualidade): requisitos obrigatorios em todas as fases.
1. Ler este documento, o `CLAUDE.md` e `docs/paginas.md` do repositorio original.
2. Apresentar plano por fases com estimativa e esperar aprovacao antes de executar.
3. Perguntar as decisoes em aberto (secao 9) antes da fase em que sao necessarias.
4. Nunca tocar no projecto Supabase pessoal (`rwavodxbzxwvfyoxwqqn`) nem nos dados da familia Mendes. O produto usa conta Supabase, repositorio e Cloudflare Pages proprios (secao 2).
5. PT-PT, sem emojis, valores em centimos na BD.

## 1. Ambito do produto

**Entra (v1):**

| Modulo | Origem no repo actual |
|---|---|
| Resumo mensal e movimentos | `routes/financas.ts`, `dashboard.ts`, `transacoes.ts`, `templates/dashboard.html` |
| Importacao de extractos validada | `routes/importacao.ts`, `extratos_conhecidos.ts`, `templates/importar.html`, `scripts/validar_extratos.sh` |
| Categorizacao (cache, keyword, IA) | `_shared/categorizador.ts`, `routes/categorias.ts` |
| Cartoes de credito e emparelhamento | `routes/cartoes.ts`, `pairing.ts`, `transferencias.ts` |
| Orcamento | `routes/orcamentos.ts` |
| Relatorio mensal e narrativa IA | `routes/relatorio.ts`, `narrativa.ts` |
| Previsao e proximos debitos | `routes/forecast.ts` |
| Subscricoes, anomalias, agrupamentos | `routes/agrupamentos.ts`, `comportamento.ts` |
| Extractos em falta | `routes/extras.ts`, `templates/extractos.html` |
| Pesquisa em linguagem natural | `routes/pesquisa.ts` (parte de movimentos) |
| Historico e auditoria | `_shared/event_store.ts`, `routes/auditoria.ts` |

**Fica de fora:** investimentos, pesquisa de empresas, objectivo/FIRE, patrimonio detalhado, casa, credito, revisao trimestral. Ver `app-investimentos.md`.

## 2. Arquitectura alvo

- Repositorio novo (copia limpa deste, so com os modulos acima). Sem Flask: so Edge Functions (Deno/TS) + frontend estatico.
- Claude Haiku 4.5 para categorizacao, narrativa e leitura de formatos novos.

### Contas e custos (decidido: custo fixo zero ate haver receita)

| Servico | Configuracao | Custo |
|---|---|---|
| GitHub | Organizacao Free nova (dona: conta `mendesmm1007`), repositorio privado desta app | 0 |
| Supabase | **Conta Supabase nova, exclusiva das apps comerciais** (email do produto). Um projecto para esta app, regiao UE. A outra app (investimentos) usa o segundo projecto gratuito da mesma conta | 0 (Free) |
| Frontend | **Cloudflare Pages** (Free, uso comercial permitido), deploy automatico a partir do GitHub. **Nao usar Vercel**: o plano Hobby proibe uso comercial | 0 |
| Email | Cloudflare Email Routing para o Gmail | 0 |
| Pagamentos | Stripe, so comissao por pagamento | 0 fixo |
| IA | Anthropic por uso, controlado por quotas | residual |
| Dominio | `*.pages.dev` na beta; dominio proprio opcional | 0 a ~10 EUR/ano |

Limites do Supabase Free a acautelar:
- Pausa apos 7 dias sem pedidos: job agendado (GitHub Action) faz um pedido diario ao `_health`.
- Sem backups automaticos: GitHub Action diario com `pg_dump` cifrado para armazenamento privado.
- 500 MB de BD e 1 GB de storage: PDFs apagados apos leitura; monitorizar tamanho.
- Passar a Supabase Pro so quando as subscricoes o pagarem.

## 3. Base de dados multi-tenant

**Novas tabelas:**

| Tabela | Campos principais |
|---|---|
| `agregados` | id, nome, plano (trial/mensal/anual), estado_subscricao, stripe_customer_id, criado_em, configuracao (jsonb) |
| `membros` | agregado_id, user_id (auth.users), papel (dono/membro), convidado_em |
| `contas` | agregado_id, chave, banco, tipo (ordem/cartao/poupanca), titulares, recebe_salario (bool), ordem |
| `regras_descritivo_globais` | descritivo normalizado, categoria sistema, contagem de confirmacoes (cache anonima partilhada) |
| `uso_ia` | agregado_id, mes, importacoes, chamadas_ia, tokens |

**Alteracoes:**

- `agregado_id NOT NULL` + indice em todas as tabelas de dados: transacoes, saldos, categorias (as nao sistema), regras_categoria, orcamentos, facturas_cartao, eventos, importacoes, narrativas, parametros.
- Categorias sistema comuns a todos (`agregado_id NULL`); categorias personalizadas por agregado.
- `RegraCategoria` por agregado, alimentando a cache global anonima so com descritivos de comerciantes (nunca nomes de pessoas nem IBAN).

**Seguranca (obrigatorio):**

- RLS activo em todas as tabelas: `agregado_id IN (SELECT agregado_id FROM membros WHERE user_id = auth.uid())`.
- A Edge Function deixa de usar `SUPABASE_DB_URL` com permissoes totais. Cada pedido corre com o JWT do utilizador (`SET LOCAL role authenticated` + `request.jwt.claims`, ou cliente Supabase com o token). Acesso com service role so em webhooks e jobs, com `agregado_id` explicito.
- Teste automatico de isolamento: utilizador A nunca le, altera ou apaga dados do B, em todos os endpoints.

## 4. Remover o que esta fixo para a familia Mendes

Levantamento feito a 2026-11-24 (confirmar com grep antes de mexer):

| Ficheiro | O que esta fixo | Passa a |
|---|---|---|
| `routes/relatorio.ts:17-30` | `MEDIA_DESDE`, `TAXA_POUPANCA_ALVO` (30%), `CONTAS_ORDEM`, `PRESTACOES_PREVISTAS` (1.068 EUR) | configuracao do agregado |
| `routes/pairing.ts:23-27` | regex com o numero do cartao Santander e a referencia Cetelem; lista de contas | deteccao por padrao do banco + valor + data; contas do agregado |
| `routes/transferencias.ts:16` | `CONTAS_PROPRIAS` | tabela `contas` |
| `routes/analise.ts:38`, `cartoes.ts:71`, `forecast.ts:176` | contas `santander`/`bankinter` | tabela `contas` (tipo ordem) |
| `routes/importacao.ts:712`, `extras.ts:167,210` | lista fixa de contas | tabela `contas` |
| `_shared/regras.ts` | salario so na conta `santander`; nomes ALEXANDRE/REFOCO/REFIRVO como transferencia interna | `contas.recebe_salario` + nomes dos titulares do agregado |
| seeds e categorias | categorias da familia (ex.: Credito Casa) | conjunto base generico + personalizadas |

Procurar ainda: `grep -rnE "santander|bankinter|ALEXANDRE|ANA|2026-0" supabase/functions`.

## 5. Funcionalidades novas

| Funcionalidade | Detalhe |
|---|---|
| Registo | email + password, confirmacao de email, recuperacao de password (Supabase Auth) |
| Onboarding | criar agregado, escolher bancos e contas, indicar conta do salario e titulares, primeiro upload guiado |
| Convidar membro | convite por email para o conjuge partilhar o agregado |
| Pagamentos | Stripe Checkout + Customer Portal; trial 14 dias; webhook actualiza `estado_subscricao`; acesso so leitura quando expira |
| Quotas de IA | limite mensal de importacoes e chamadas IA por plano (`uso_ia`) |
| Definicoes | contas, alvo de poupanca, prestacoes previstas, categorias |
| RGPD | exportar todos os dados (CSV/JSON) e apagar conta (cascata total) |
| Retencao | PDFs apagados do storage logo apos a leitura validada |
| Landing page | proposta de valor, precos, FAQ, termos, privacidade |

## 6. Bancos a suportar

Ja existem: Santander (ordem e credito), Bankinter (conta e cartao), Cetelem, Trade Republic, BPI (Excel).

Acrescentar por prioridade de quota de mercado: CGD, Millennium BCP, Novo Banco, Credito Agricola, ActivoBank, Revolut, Moey. Cada leitor so entra com extractos reais anonimizados e `validar_extratos.sh` verde. Formatos desconhecidos continuam a ir para a IA, sempre com `validarLeitura` (recusa se as contas nao baterem).

PSD2 (ligacao automatica aos bancos) fica fora da v1.

## 7. Operacao

- Sentry Free (erros) na Edge Function e no frontend.
- Email transaccional: emails do Supabase Auth na beta; Resend Free (3.000/mes) para convites e avisos.
- Monitor de custo da IA por agregado.
- Backup diario por GitHub Action e teste de restauro.

## 8. Fases

| Fase | Conteudo | Estimativa |
|---|---|---|
| 0 | Repo, projecto Supabase (conta nova) e Cloudflare Pages; copiar modulos do ambito | 2-3 dias |
| 1 | Esquema multi-tenant, RLS, auth com registo, teste de isolamento | 1-2 semanas |
| 2 | Remover valores fixos (secao 4), pairing generico, configuracao por agregado | 2-3 semanas |
| 3 | Onboarding, convites, Stripe, quotas, exportar/apagar | 1-2 semanas |
| 4 | Landing, termos, privacidade, Sentry, emails | 1 semana |
| 5 | Beta fechado com 5-10 familias, novos bancos conforme pedidos | 1 mes |

## 9. Decisoes em aberto (perguntar ao Alexandre)

1. Nome e marca do produto; dominio.
2. Preco (mensal/anual) e limites por plano.
3. Entidade que factura (empresa nova, Somnium ou actividade individual).
4. Manter ou nao a pesquisa em linguagem natural na v1 (custo IA).
5. Quais bancos novos primeiro (depende dos beta testers).

## 10. Fora do codigo (checklist)

- Politica de privacidade, termos de servico, registo de tratamentos RGPD.
- DPA com Supabase, Anthropic, Cloudflare, Stripe, Resend.
- Facturacao com IVA de servicos digitais.
- Aviso: a app e informativa, nao e aconselhamento financeiro.

## 11. Preco de referencia (pesquisa de concorrentes, Nov/2026)

Concorrentes em PT: Boonzi desde 2,99 EUR/mes; Spendee ~2,99 EUR/mes; Wallet 3,49-5,99 EUR/mes; Toshl ~3,99 EUR/mes; Dabox gratis para clientes CGD. Varios tem ligacao automatica aos bancos (Salt Edge), que esta app nao tem na v1: prioridade alta para a v2 (confirmar se o GoCardless Bank Account Data mantem plano gratuito).

| Plano | Preco (IVA incluido) |
|---|---|
| Mensal | 3,99 EUR por agregado (casal incluido) |
| Anual | 35 EUR (destacado) |
| Fundadores (primeiros 100) | 50% para sempre |

Validar na beta com a conversao trial para pago.
