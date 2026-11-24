# Requisitos comuns: seguranca, desempenho e qualidade comercial

Aplica-se as duas apps comerciais (`app-gestao-financeira.md` e `app-investimentos.md`). Estes requisitos sao **obrigatorios**: nenhuma fase fica concluida sem cumprir os pontos que lhe dizem respeito. Restricao: custo fixo zero (so servicos gratuitos) ate haver receita.

## 1. Seguranca

As apps guardam extractos bancarios e carteiras de investimento. Uma fuga de dados acaba com o produto. Principio: defesa em profundidade (cada camada assume que a anterior falhou).

### 1.1 Autenticacao e contas

| Medida | Detalhe |
|---|---|
| Supabase Auth | Password minima de 12 caracteres, verificacao contra passwords vazadas (HaveIBeenPwned, incluido no Auth), confirmacao de email obrigatoria |
| MFA (TOTP) | Disponivel para todos; obrigatorio para contas de administracao |
| Sessoes | Access token curto (1 h) com refresh token rotativo e deteccao de reutilizacao; terminar sessao em todos os dispositivos |
| Armazenamento do token | Nunca em `localStorage` (vulneravel a XSS): sessao do supabase-js em memoria + refresh em cookie `HttpOnly; Secure; SameSite=Strict` via endpoint proprio |
| Anti-bots | Cloudflare Turnstile (gratis) no registo, login e recuperacao de password |
| Brute force | Limite de tentativas por IP e por email (Supabase Auth rate limits + tabela propria); bloqueio progressivo |
| Enumeracao | Mensagens iguais para "email nao existe" e "password errada"; recuperacao responde sempre "se existir, enviamos email" |
| Alertas ao utilizador | Email em login de novo dispositivo, mudanca de password, mudanca de email, exportacao de dados |

### 1.2 Autorizacao e base de dados

| Medida | Detalhe |
|---|---|
| RLS em todas as tabelas | `ENABLE` + `FORCE ROW LEVEL SECURITY`; nenhuma tabela publica sem politica. Verificar com `get_advisors` do Supabase (zero avisos de seguranca) |
| Pedidos com o JWT do utilizador | A Edge Function nunca usa service role para dados de utilizador. Service role so em webhooks Stripe e jobs, isolada em modulo proprio |
| Privilegio minimo | Roles Postgres separados (app, jobs, leitura de backups); revogar `PUBLIC` em schemas; funcoes `SECURITY DEFINER` so quando inevitavel, com `search_path` fixo |
| Queries parametrizadas | Proibido concatenar SQL. Inputs validados com esquemas (Zod) em todos os endpoints |
| IDs | UUID v4 (nunca IDs sequenciais expostos) |
| Teste de isolamento | Suite automatica: utilizador A tenta ler/alterar/apagar recursos do B em todos os endpoints. Corre em cada push; falha bloqueia o deploy |
| Dados sensiveis cifrados | IBAN, NIF e nomes de terceiros cifrados na coluna (pgsodium/Vault ou AES-GCM na Edge Function com chave em secret) |
| Minimizacao | So guardar o que a app usa. PDFs apagados apos leitura validada. Logs sem dados financeiros nem pessoais |

### 1.3 Edge Functions (API)

| Medida | Detalhe |
|---|---|
| CORS | So o dominio da app (nunca `*`) |
| Rate limiting | Por utilizador e por IP, com limites mais apertados em importacao, IA e auth. Resposta 429 |
| Tamanho e tipo de upload | Limite de tamanho; validar o tipo pelo conteudo (magic bytes), nao pela extensao; rejeitar PDFs com JavaScript ou ficheiros embutidos |
| Erros | Mensagens genericas ao cliente; detalhe so nos logs internos (sem stack traces para fora) |
| Secrets | So em `supabase secrets`; nunca no frontend nem no git. Rotacao documentada. `gitleaks` no pre-commit e no CI |
| Webhooks Stripe | Verificar assinatura; idempotencia por `event.id` |

### 1.4 IA (prompt injection)

Os extractos e descritivos sao texto controlado por terceiros e podem conter instrucoes maliciosas.

- O texto do documento vai sempre como dado, delimitado, nunca como instrucao.
- A IA nao tem ferramentas nem acesso a BD: so devolve JSON validado por esquema.
- O resultado passa sempre por `validarLeitura` (contas do extracto tem de bater) antes de gravar.
- Quotas por utilizador para impedir abuso de custo.

### 1.5 Frontend

| Medida | Detalhe |
|---|---|
| Content Security Policy estrita | `default-src 'self'`; sem `unsafe-inline` nem `unsafe-eval`; scripts com hash/nonce; `frame-ancestors 'none'` |
| Sem CDNs externos em runtime | Chart.js, Lucide e restantes libs servidas pelo proprio dominio, com versao fixa (evita ataque via CDN) |
| Cabecalhos | HSTS (preload), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` restritiva, `Cross-Origin-Opener-Policy: same-origin` (ficheiro `_headers` do Cloudflare Pages) |
| XSS | Nunca `innerHTML` com dados do utilizador; usar `textContent` ou escape central. Descritivos bancarios tratados como hostis |
| Dependencias | Minimas; `npm audit`/Dependabot activos; lockfile commitado |

### 1.6 Infraestrutura e operacao

| Medida | Detalhe |
|---|---|
| Cloudflare | Proxy activo, WAF gratuito com regras geridas, protecao DDoS, Bot Fight Mode, TLS 1.2+ |
| GitHub | Organizacao com 2FA obrigatorio; `main` protegida (so via PR com CI verde); secret scanning e push protection activos; Dependabot |
| Contas dos servicos | 2FA em Supabase, Cloudflare, GitHub, Stripe, Anthropic, email do produto; codigos de recuperacao guardados offline |
| Backups | `pg_dump` diario cifrado (GitHub Action), retencao 30 dias, teste de restauro mensal |
| Auditoria | Log de eventos de seguranca (logins, falhas, exportacoes, alteracoes de conta) consultavel pelo dono |
| Monitorizacao | Sentry Free com scrubbing de dados pessoais; alerta em picos de 401/403/429 |
| Plano de incidente | Documento curto: conter, revogar chaves, avaliar, notificar CNPD em 72 h e utilizadores afectados (RGPD art. 33-34) |

### 1.7 Verificacao antes de cada lancamento

- `get_advisors` (seguranca e desempenho) do Supabase sem avisos.
- Suite de isolamento verde.
- OWASP ZAP (gratis) em modo baseline contra o ambiente de staging.
- Mozilla Observatory e securityheaders.com com nota A+.
- Revisao `/security-review` do Claude Code nas alteracoes.
- Checklist OWASP ASVS nivel 2 (secoes de auth, sessao, acesso, validacao, dados).

## 2. Desempenho e fluidez

Objectivo: a app abre e responde como uma app nativa, tambem em telemovel com rede movel.

### 2.1 Metas (medidas em telemovel medio, 4G)

| Metrica | Meta |
|---|---|
| Lighthouse (performance, acessibilidade, boas praticas) | 95+ em todas as paginas |
| LCP | < 1,5 s |
| INP (resposta a toques) | < 100 ms |
| CLS | < 0,05 |
| Resposta da API (p95) | < 300 ms leituras, < 800 ms escritas (excepto IA e importacao) |
| JS inicial | < 100 KB comprimido por pagina |

### 2.2 Frontend

| Medida | Detalhe |
|---|---|
| App shell + PWA | Instalavel no telemovel; Service Worker com cache do shell e dos assets; arranque instantaneo na segunda visita |
| Stale-while-revalidate | Mostrar logo os ultimos dados guardados (IndexedDB) e actualizar em fundo |
| UI optimista | Categorizar, editar, confirmar: actualiza o ecra no imediato e sincroniza; reverte com aviso se falhar |
| Navegacao | Transicoes sem recarregar a pagina (View Transitions API); prefetch dos dados da pagina seguinte ao passar/tocar no link |
| Esqueletos | Skeleton screens em vez de spinners; reservar espaco (zero saltos de layout) |
| Listas grandes | Virtualizacao dos movimentos (so renderiza o visivel); paginacao por cursor |
| Graficos | Carregar Chart.js so quando o grafico entra no ecra; dados agregados no servidor |
| Assets | Minificacao e hash no nome (cache imutavel 1 ano); fontes do sistema ou uma fonte subset com `font-display: swap`; imagens AVIF/WebP |
| Trabalho pesado | Parsing local e calculos longos num Web Worker (nunca bloquear o ecra) |
| Animacoes | So `transform`/`opacity`, 60 fps; respeitar `prefers-reduced-motion` |

### 2.3 Backend e base de dados

| Medida | Detalhe |
|---|---|
| Indices | Em `agregado_id`/`user_id` + data em todas as tabelas grandes; validar planos com `EXPLAIN ANALYZE` e com `get_advisors` (desempenho) |
| Agregados pre-calculados | Totais mensais, por categoria e saldos em tabelas de resumo actualizadas na importacao (nao recalcular a cada pedido) |
| Menos pedidos | Um endpoint por ecra que devolve tudo o que o ecra precisa |
| Sem N+1 | Queries com joins/CTE; proibido query dentro de ciclo |
| Pool de ligacoes | Supavisor (pooler do Supabase) em modo transaction |
| Cache HTTP | `ETag` + `304` nas leituras; cache no edge do Cloudflare para dados publicos (cambios, metadados de tickers) |
| IA fora do caminho critico | Categorizacao e narrativa em segundo plano; o ecra nunca espera pela IA. Respostas da IA em streaming quando visiveis |
| Importacao | Feedback progressivo (a ler, a validar, a categorizar) e processamento em fundo |
| Arranque frio | Edge Function enxuta (imports so do necessario); ping de aquecimento |

### 2.4 Verificacao

- Lighthouse CI no GitHub Action em cada PR; falha se abaixo das metas.
- Teste de carga simples (k6, gratis) com 200 utilizadores simultaneos antes do lancamento.
- Dados de teste realistas (3 anos de movimentos por agregado) para medir com volume.

## 3. Qualidade comercial

| Area | Requisito |
|---|---|
| Acessibilidade | WCAG 2.2 AA: contraste, navegacao por teclado, leitores de ecra, alvos de toque >= 44 px |
| Mobile-first | Desenhado para telemovel primeiro; testado em iOS Safari e Android Chrome |
| Modo escuro | Automatico pelo sistema e alternavel |
| Offline | Consulta dos ultimos dados sem rede; aviso claro de modo offline |
| Estados vazios | Cada ecra com orientacao para o primeiro passo (nunca ecra em branco) |
| Erros | Mensagens em PT-PT claras, com accao sugerida |
| Testes | Unitarios nos calculos (dinheiro, desempenho, pairing), E2E com Playwright nos fluxos principais (registo, importacao, pagamento) |
| CI/CD | GitHub Actions: lint, tipos, testes, isolamento, Lighthouse, gitleaks; deploy so com tudo verde; ambiente de staging separado (branch de preview do Cloudflare Pages) |
| Observabilidade | Analytics sem cookies e respeitador de privacidade (Cloudflare Web Analytics, gratis); sem trackers de terceiros |
| Legal na app | Termos, privacidade, cookies (so essenciais, logo sem banner), disclaimers visiveis |

## 4. Aquisicao, registo, pagamento e login

**Decidido: tudo separado por app.** Cada app tem o seu site publico, dominio, projecto Supabase Auth, conta/produto Stripe e login. Quem comprar as duas cria duas contas. Sem SSO nem pacote conjunto na v1.

### 4.1 Percurso do cliente

```
Site publico (dominio.pt) -> Registo (app.dominio.pt/registo) -> confirma email
  -> App em trial (14 dias, sem cartao) -> Subscrever (Stripe Checkout)
  -> webhook Stripe activa a conta -> App (cliente pago)
```

### 4.2 Pecas

| Peca | Detalhe |
|---|---|
| Site publico | Cloudflare Pages no dominio principal: proposta de valor, funcionalidades, precos, FAQ, termos, privacidade, botao "Experimentar gratis". Estatico, Lighthouse 100 |
| App | Subdominio `app.` (Cloudflare Pages separado), com `/registo`, `/login`, `/recuperar` |
| Registo | Email + password + Turnstile; confirmacao obrigatoria; ao confirmar cria agregado/perfil com `estado = trial`, `trial_ate = hoje + 14` |
| Pagamento | Stripe Checkout (pagina do Stripe, dados do cartao nunca passam pela app). Metodos: cartao e MB Way; Multibanco so no plano anual |
| Activacao | Webhook assinado (`checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated/deleted`) actualiza `estado_subscricao` e `pago_ate`; idempotente por `event.id` |
| Gestao | Botao "Gerir subscricao" abre o Stripe Customer Portal (cartao, facturas, cancelar) |
| Login | Email + password, MFA opcional, recuperacao por email; requisitos da secao 1.1 |

### 4.3 Estados e acesso

| Estado | Acesso |
|---|---|
| `trial` | Completo; aviso dos dias restantes; emails aos 7, 2 e 0 dias |
| `activo` | Completo |
| `pagamento_falhado` | Completo durante 7 dias (Stripe tenta novamente e envia emails) |
| `expirado` / `cancelado` | So leitura e exportacao. Dados mantidos 90 dias, aviso, depois eliminacao (RGPD) |

O estado e verificado no servidor (Edge Function + politica RLS que bloqueia escritas fora de `trial`/`activo`), nunca so no browser.

### 4.4 Facturacao

Em Portugal a factura tem de sair de programa certificado pela AT. Ligar o Stripe (webhook `invoice.paid`) a um programa certificado com plano gratuito ou de entrada (ex.: InvoiceXpress, Moloni) ou acordar com o contabilista. **Confirmar com o contabilista antes de cobrar o primeiro cliente.** IVA: 23% (continente) em servicos digitais a particulares em PT; clientes noutros paises da UE seguem o regime OSS.
