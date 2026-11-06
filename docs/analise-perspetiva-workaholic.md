# Análise da app na perspectiva "Workaholic"

Data: 2026-11-06. Base: `main` no commit `8cbba72` (depois das Fases 1 a 6 e do MVP Ser Riquinho), `docs/plano_investimento.json` v2 e a memória do projecto. Segunda perspectiva, complementar a [analise-perspetiva-ser-riquinho.md](analise-perspetiva-ser-riquinho.md). Nada foi alterado no código para este relatório.

## 1. Resumo executivo

1. **Não faz sentido replicar o "Holy Grail".** A app já usa o resultado dele como fonte: os valores intrínsecos Workolic estão em `docs/valores_intrinsecos_workolic.json`, a regra prudente aplica-se quando divergem mais de 25% da JF, e os PDFs ficam arquivados em `routes/workolic.ts`. O motor de avaliação continua fora; a app guarda e compara o que esse motor produz.
2. **Muito do que esta perspectiva pede já existe**, construído nesta ronda:
   - múltiplos face à mediana própria e ao sector, DCF invertido, ROIC e diluição;
   - calendário de resultados e EPS real face ao estimado;
   - exposição por sector e região;
   - teste de stress;
   - alerta de CFD;
   - parâmetros com fonte e data.
3. **Viável com os dados gratuitos que já entram (Yahoo):**
   - Altman Z, Piotroski F e accruals;
   - transparência dos ETF actualizada sozinha (os 10 maiores);
   - sensibilidade do DCF invertido;
   - histórico de "promessa vs entrega".
4. **Lacunas de robustez de dados**: não há detecção de desdobramentos (splits) nem guarda para GBX/GBp. Os pesos dos ETF e as regiões estão escritos no código.
5. **Lacunas familiares**: receitas extraordinárias não marcadas (distorcem as médias), sem registo de custódia por corretora, sem cenários Euribor para a revisão de 10/2029.
6. **Fora de âmbito**: valor justo multi-modelo, Monte Carlo de avaliação, métricas de REIT, CDS e yields de obrigações das empresas, índices de sentimento, rankings entre utilizadores e fiscalidade cripto. Ou exigem dados pagos, ou não se aplicam à carteira.

## 2. Mapa da app e dos dados (Fase 1)

### 2.1 Módulos relevantes para esta perspectiva

| Área | Ficheiros |
|---|---|
| Avaliação de empresas | `_shared/fundamentais.ts` (`calcular`, `crescimentoImplicito`, `valorDcf`), `_shared/avaliacao.ts` (`scoreQualidade`, `categoriaPreco`, `medianasSector`, `peg`), `routes/fundamentais.ts` (`avaliar`, `valoresJustos`) |
| Resultados e analistas | `_shared/resultados.ts` (`lerTrimestres`, `lerCalendario`, `quoteSummary`, `resumoTrimestre`), `routes/resultados.ts` |
| Valor intrínseco de terceiros | `objetivos.valores_intrinsecos` (JF e Workolic, `scripts/valores_intrinsecos.py`), fichas em `acoes_observacao` (`routes/observacao.ts`), arquivo Workolic (`routes/workolic.ts`) |
| Contexto e insiders | `routes/contexto.ts` + rotina semanal (`docs/contexto/ROTINA.md`): gestores, insiders 90 dias, riscos, eventos, guidance, SWOT |
| Carteira e exposição | `routes/desempenho.ts`, `routes/raiox.ts`, `_shared/transparencia.ts` (`PESOS_ETF`, `REGIOES_ETF`, `techDoActivo`), `_shared/risco.ts` (beta, custo da liquidez) |
| Revisão e decisões | `_shared/revisao.ts` (5 regras), `routes/decisoes.ts` (diário, 72 horas) |
| Orçamento e créditos | `routes/relatorio.ts`, `routes/financas.ts`, `_shared/regras.ts` (`isEntradaReal`), `_shared/amortizacao.ts` (`plano`) |
| Parâmetros | `_shared/parametros.ts` (página Pressupostos), `objetivos.plano_investimento`, `objetivos.patrimonio_config` (`balanco.ts:CONFIG_PADRAO`) |

### 2.2 Modelo de dados de activos e cotações

- **`ativos`**: `ticker` no formato da XTB (`NVDA.US`, `NFC.DE`), `moeda` (USD/EUR) e `yahoo_ticker` opcional. Mapeamentos em `market_data.ts:XTB_TO_YAHOO` e `transparencia.ts:EMPRESA` / `tickerRadar` (por exemplo, NFC.DE é a Netflix).
- **`transacoes_investimento`**: compra, venda e dividendo, com quantidade, preço e comissão. A posição é calculada a custo médio (`investimentos.ts:posicao`), sem lotes.
- **`movimentos_corretora`**: fluxos de caixa da XTB com sinal (depósito, compra, juros, imposto, dividendo, transferência).
- **Cotações**: não são guardadas. Lêem-se do Yahoo (`market_data.ts:fetchChart`) com cache de 2 minutos, em dados diários, mensais e de 10 dias.
- **Fundamentais guardados**:

  | Tabela | Conteúdo |
  |---|---|
  | `fundamentais_anuais` | Anos, acumulados |
  | `fundamentais_trimestrais` | Trimestres, acumulados |
  | `fundamentais_ttm` | Últimos 12 meses (6 dias de validade) |
  | `resultados_estimativas` | Estimativa guardada antes de cada divulgação |
  | `resultados_estado` | Calendário, analistas, valuation no dia da divulgação |
  | `perfil_activos` | Sector e país (7 dias de validade) |
  | `pesquisa_historico` | Score e categoria de preço por dia |
  | `fechos_mensais` | Fecho de cada mês |

### 2.3 Fontes de dados

| Fonte | O que dá | Frequência | Custo | Fiabilidade |
|---|---|---|---|---|
| Yahoo `chart` | Preços e câmbios diários e mensais (10 anos) | Ao pedido, cache de 2 minutos | Gratuito | Boa; preços ajustados a desdobramentos |
| Yahoo `fundamentals-timeseries` | 4 anos, 5 trimestres e 12 meses (receita, margens, FCF, balanço, acções) | Semanal | Gratuito | Média: séries com atrasos e erros (ASML trimestral), tratados em `lerYahoo` |
| Yahoo `quoteSummary` (cookie + crumb) | Datas de resultados, estimativas, EPS real face ao estimado, consenso, sector e país, pesos por sector e 10 maiores posições dos ETF | Semanal | Gratuito | Boa, mas é uma via não oficial que pode deixar de funcionar |
| Extractos XTB (CSV) | Posições, caixa, compras e vendas, dividendos | Manual | Gratuito | Alta (leitor determinístico) |
| Extractos bancários | Movimentos | Manual | Gratuito | Alta (validados por invariantes, 43/43) |
| JF e Workolic | Valor intrínseco por empresa | Manual, quando há nova tabela | Subscrições já pagas | A da fonte; com data |
| Rotina Claude (pesquisa web) | Gestores, insiders, riscos, guidance, SWOT, eventos | Semanal | Incluído | Média; marcada "por rever"; sem SEC |

Não há fonte de fundamentais paga. Isto marca a fronteira do que é viável.

### 2.4 Valores fixos no código (além dos já resolvidos na página Pressupostos)

| Valor | Onde | Problema |
|---|---|---|
| Pesos das maiores empresas nos ETF | `transparencia.ts:PESOS_ETF` | Manuais; o Yahoo já dá os 10 maiores com data |
| Regiões dos ETF | `transparencia.ts:REGIOES_ETF` (`REGIOES_ETF_DATA = '2026-11'`) | Datado, mas no código; devia ser editável |
| Peso de tecnologia por ETF | `analise.ts:PERFIL_ATIVO` | Muda com o índice; o Yahoo dá o peso do sector tecnologia |
| Prestação prevista 1.068 € | `relatorio.ts:PRESTACOES_PREVISTAS` | Temporária até ao primeiro débito real |
| Taxa variável depois de 10/2029 | `bens.taxa_variavel_pct` (um só valor) | Sem cenários de Euribor |
| Lista de tecnologia e grupos de sector | `transparencia.ts:TECH_EMPRESAS`, `_shared/grupos_sector.ts` | Convenções do plano, não dados de mercado; ficam |

### 2.5 Moedas, unidades, desdobramentos e tickers

- **Moedas**: tratadas. Moeda por activo e por valor fundamental (`currencyCode`); conversão contas → cotação (SPOT: EUR → USD) em `calcular` e `valuationNaData`; EUR/USD diário no desempenho e no fecho.
- **GBX / GBp**: sem tratamento. Hoje não há nenhum activo de Londres, mas um activo novo em pence daria valores 100 vezes maiores, sem aviso.
- **Desdobramentos**: sem tratamento. O Yahoo devolve preços ajustados, e a quantidade vem das compras na XTB. Num desdobramento futuro, quantidade × preço fica errado no desempenho, no fecho e no raio-X até haver correcção manual.
- **Tickers**: há mapeamento XTB → Yahoo e XTB → universo. As classes da mesma empresa (GOOG/GOOGL) estão tratadas no `RADAR_EMPRESA` e na rotina.
- **Erros sinalizados**: há avisos (`aviso`, `erro`) nos fundamentais e nos resultados; extractos recusados se não baterem; balanço trimestral incoerente rejeitado.

## 3. Questão de âmbito (Fase 2)

| Bloco | Classificação | Justificação |
|---|---|---|
| W1 Escolha do modelo | **Encaixa em parte** | DCF invertido e múltiplos já existem. Viável: indicar quando o DCF não se aplica (FCF negativo já indicado; crescimento alto) e o lucro económico (ROIC − WACC) com parâmetros. DDM: só para as que pagam dividendo e com peso irrelevante no plano (quality growth). **REIT: fora** (não há REIT na carteira nem no plano). Motor multi-modelo: **fora** |
| W2 Incerteza | **Encaixa** (sensibilidade); **fora** (Monte Carlo de avaliação) | Grelha retorno exigido × crescimento terminal é barata e honesta. A divergência JF/Workolic já se mostra |
| W3 Z, F, accruals | **Encaixa com dados existentes** | O Yahoo dá activo total, corrente, lucros retidos, CFO, dívida, acções e margem bruta. Z-score não se aplica a financeiras |
| W4 Gestão | **Encaixa** | EPS real face ao estimado e guidance (rotina) já entram; falta o histórico e a checklist |
| W5 Transparência dos ETF | **Encaixa** (exposição real); **só com fonte fundamental** (valor justo ponderado do ETF) | A exposição já existe; o valor justo ponderado exigiria todas as posições do ETF |
| W6 Qualidade dos dados | **Encaixa** | Desdobramentos (Yahoo `events=splits`, gratuito), guarda GBp, painel de dados desactualizados |
| W7 Stress de crédito | **Só com fonte de dados** (CDS, yields de obrigações); **encaixa** um substituto (Z-score, dívida/EBITDA, insiders) | CDS e yields de emissões não têm fonte gratuita fiável |
| W8 Calendário | **Encaixa** (já coberto) | Fase 1 e "Esta semana" |
| W9 Sentimento | **Fora de âmbito** | O plano diz que as decisões não seguem notícias; quando muito, uma frase na leitura semanal da rotina |
| W10 Eventos fiscais no orçamento | **Encaixa** | Marcar receitas extraordinárias para não inflacionar médias |
| W11 Inflação e juros | **Encaixa** | Inflação já é parâmetro; falta a Euribor com cenários para 10/2029 |
| W12 Custódia por corretora | **Encaixa** | Registo simples preenchido por ti; alerta de concentração |
| W13 Produtos de risco | **Encaixa** | CFD já coberto; faltam ETF alavancados e inversos |
| W14 Cripto | **Fora / não se aplica** | Não há cripto na app nem no plano; a app nunca guarda chaves. Fiscalidade fora (decisão de 06/11 sobre mais-valias) |
| W15 Disrupção | **Encaixa** | Uma pergunta escrita na checklist por posição |
| W16 Comparação | **Encaixa** (já coberto); ranking **fora** | Benchmarks MSCI/S&P e satélite face ao SXR8 já existem; contas em conjunto, sem comparação entre membros |

## 4. Lacunas (Fase 3)

Legenda: **Coberto** · **Parcial** · **Ausente**

| Bloco | Estado | Onde / o que falta |
|---|---|---|
| W1 Modelos | Parcial | `fundamentais.ts:crescimentoImplicito` com `motivo` quando o FCF é negativo; múltiplos face à mediana e ao sector (`avaliacao.ts`); ROIC (`calcular`). Falta: aviso "DCF pouco fiável" para crescimento muito alto ou FCF deprimido (já há um aviso na ficha, `fdSeccaoFicha`), WACC e lucro económico |
| W1 Transparência dos pressupostos | Coberto | Decomposição do score e da categoria de preço na ficha; página Pressupostos; glossário |
| W2 Sensibilidade | Ausente | Só o cenário base (14% e 3%) |
| W2 Divergência entre fontes | Coberto | `valoresJustos` com `divergencia_prudente_pct`; alerta na ficha quando passa 25% |
| W3 Z, F, accruals | Ausente | Os dados existem; o cálculo não |
| W4 Promessa vs entrega | Parcial | `historico_eps` (4 trimestres, a acumular) e guidance por trimestre (rotina, `resultados.<T>[].guidance`). Falta o histórico agregado ("bateu 7 de 8; guidance subiu 3 vezes") |
| W4 Insiders | Parcial | 90 dias, número e valor (`contexto.empresas.<T>.insiders`). Falta 12 meses, gravidade (% da posição) e a separação compras/vendas programadas como sinal |
| W4 Alocação de capital | Coberto | Diluição, recompras (yield), ROIC; bloco "Accionista" no score |
| W4 Checklist qualitativa | Parcial | As fichas têm `checklist`, `pilares` e `leitura_critica` vindos das análises enviadas, em formato livre. Falta uma checklist padronizada por posição |
| W5 Exposição real | Coberto, com dados manuais | Raio-X: empresa por transparência, sector (Yahoo), região. `PESOS_ETF` manual |
| W6 Moedas | Coberto | Ver 2.5 |
| W6 GBp e desdobramentos | Ausente | Ver 2.5 |
| W6 Dados desactualizados | Parcial | Datas visíveis um a um; não há vista agregada |
| W8 Calendário | Coberto | `routes/resultados.ts`, calendário e "Esta semana" |
| W10 Receitas extraordinárias | Ausente | `regras.ts:isEntradaReal` trata todas as entradas por igual; as médias do relatório (`relatorio.ts`) incluem-nas |
| W11 Inflação | Coberto | Plano + Pressupostos (`inflacao_reserva`); projecções a preços de hoje |
| W11 Euribor | Parcial | `amortizacao.ts:plano` usa uma só `taxa_variavel_pct` depois de `fim_taxa_fixa` |
| W12 Custódia | Ausente | Todo o investimento está na XTB; nada registado sobre titularidade ou protecção |
| W13 CFD | Coberto | `importacao.ts:produtosAlavancados` |
| W13 ETF alavancados ou inversos | Ausente | Nenhuma verificação pelo nome ou pelo emitente |
| W15 Disrupção | Parcial | Às vezes nos riscos da ficha (`leitura_critica`); sem pergunta fixa |
| W16 Benchmark | Coberto | `desempenho.ts`, satélite face ao SXR8, fecho mensal |

## 5. Propostas (Fase 4)

| # | Proposta | Valor | Modelo de dados | Dados externos | Esforço | Riscos |
|---|---|---|---|---|---|---|
| K1 | **Saúde financeira objectiva**: Altman Z (só não-financeiras), Piotroski F (0-9) e accruals ((lucro − CFO) / activo), na ficha e numa coluna da Tabela | Sinal objectivo de deterioração; alimenta a regra 2 da revisão | Campos novos em `fundamentais_anuais` (activo total e corrente, passivo corrente, lucros retidos, dívida de longo prazo) | Yahoo (gratuito, já usado) | M | Z-score enganador em financeiras e em empresas com capital próprio negativo (recompras): mostrar "não se aplica" |
| K2 | **Transparência dos ETF automática**: os 10 maiores de cada ETF pelo Yahoo, com data, em vez de `PESOS_ETF` manual (mantendo correcção manual) | Exposição real sempre actualizada (ex.: Nvidia por transparência) | `perfil_activos` passa a guardar `holdings` | Yahoo `topHoldings` | S-M | Só os 10 maiores (30-60% do ETF); posições abaixo disso perdem-se (ex.: Netflix no S&P 500) |
| K3 | **Robustez de dados**: detectar desdobramentos (Yahoo `events=splits`) e pedir confirmação para ajustar quantidades; guarda GBp/GBX (moeda "GBp" → ÷100 e aviso); painel "dados desactualizados" (valor justo com mais de 12 meses, regras do plano; fundamentais, perfis e regiões dos ETF) | Evita números errados em silêncio | Tabela `ajustes_activos` (desdobramento confirmado por ti) | Yahoo | M | Ajustar quantidades automaticamente é perigoso: só com confirmação |
| K4 | **Receitas extraordinárias** no orçamento: marcar uma entrada como extraordinária (por categoria ou por movimento) e excluí-la das médias e da capacidade de poupança, mostrando-a à parte | Médias e taxa de poupança realistas | Campo `extraordinaria` em `transacoes` (ou lista de categorias) | — | M | Precisa da tua decisão sobre o que é extraordinário (Perguntas) |
| K5 | **Checklist qualitativa e tese por posição**: tese própria datada e revista; vantagem competitiva, poder de preço, concentração de clientes e fornecedores, regulação, pessoa-chave, **"o que pode tornar este negócio irrelevante?"** (W15) | Junta W4 e W15 à regra 1 da revisão ("comprarias hoje?") | `acoes_observacao.ficha.tese_propria`, `checklist_qualitativa`, `revista_em` | Rotina pode sugerir, marcado "por rever" | M | Sem disciplina de preenchimento fica vazio: a revisão anual pede-o |
| K6 | **Promessa vs entrega**: "bateu o EPS em X de N trimestres; guidance subiu, manteve ou baixou" | Confiança na gestão em número | Nenhum (já acumula) | — | S | Poucos trimestres no início: mostrar N |
| K7 | **Insiders a 12 meses** com compras separadas das vendas programadas e gravidade (% da posição) | Compras são o sinal útil | Campos novos no objecto `insiders` da rotina | Rotina (pesquisa web) | S | Vendas têm muitas razões; destacar só compras em mercado aberto |
| K8 | **Sensibilidade do DCF invertido**: grelha retorno exigido (10/12/14/16%) × crescimento terminal (2/3/4%) | Mostra quanto o resultado depende dos pressupostos | Nenhum | — | S | O retorno alvo do plano continua 14%; a grelha é só leitura |
| K9 | **Lucro económico (ROIC − WACC)** com WACC de parâmetros (taxa sem risco, prémio de risco) + beta calculado (`risco.ts:beta`) + custo da dívida (juros / dívida, Yahoo) | Cria ou destrói valor face ao custo do capital | Parâmetros novos; campos de juros | Yahoo | M | WACC muito sensível: mostrar intervalo e marcar "experimental" |
| K10 | **Custódia por corretora**: entidade, país, titularidade, mecanismo de protecção, montante; alerta quando uma corretora concentra mais do que X% | Risco operacional visível | Tabela `corretoras` (preenchida por ti, com data e fonte) | — | S | Nenhum facto regulatório fixo no código: preenchimento e fonte teus |
| K11 | **ETF alavancados ou inversos**: alerta na importação e na criação de um activo (nome com "2x", "3x", "Leveraged", "Short", "Inverse", "Daily") | Evita produtos impróprios para o longo prazo | Nenhum | — | S | Falsos positivos raros: alerta, não bloqueio |
| K12 | **Euribor e revisão de 10/2029**: Euribor 6M como parâmetro com data e fonte; prestação simulada em 3 cenários; liga ao P16 (amortizar vs investir) | Decisão de 2029 preparada | Parâmetro; `bens` já tem spread e indexante | Euribor (BdP/Euribor-rates, actualização manual) | M | Cenários, não previsão |

## 6. Roadmap (Fase 5)

**MVP / ganhos rápidos**
- K11 Alerta de ETF alavancados ou inversos (S).
- K8 Sensibilidade do DCF invertido (S).
- K6 Promessa vs entrega (S).
- K2 Transparência automática dos ETF (S-M).
- K3 Robustez de dados: desdobramentos, GBp e painel de dados desactualizados (M).
- K10 Custódia por corretora (S).

**Próximo trimestre**
- K1 Z, F, accruals (M), ligado à regra 2 da revisão.
- K5 Checklist qualitativa e tese por posição, com a disrupção (M).
- K4 Receitas extraordinárias (M), depois da tua resposta.
- K7 Insiders a 12 meses (S, rotina).
- K12 Euribor e cenários de 2029 (M), juntamente com o P16.

**Depende de decisão sobre dados**
- Valor justo ponderado dos ETF (precisa de todas as posições de cada ETF).
- CDS e yields de obrigações das empresas (W7).
- K9 Lucro económico: viável com o Yahoo, mas só com intervalo e marcado como experimental.

**Fora de âmbito**
- Motor multi-modelo e Monte Carlo de avaliação: o Holy Grail e a JF já o fazem e a app guarda o resultado.
- Métricas de REIT, sentimento e Fear & Greed, rankings entre utilizadores, fiscalidade cripto.
- "Probabilidade de voltar ao máximo".

**Sobreposições com a perspectiva Ser Riquinho**

| Ser Riquinho | Workaholic | Sinergia |
|---|---|---|
| P7 Assistente de venda (feito, `revisao.ts`) | K1, K5, K6 | Z, F e accruals entram na regra 2; a checklist e a tese entram na regra 1; promessa vs entrega dá contexto |
| P10 Exposição (feito no Raio-X) | K2 | Os pesos manuais passam a automáticos |
| P1 Parâmetros (feito) | K9, K12 | Taxa sem risco, prémio de risco e Euribor juntam-se à página Pressupostos |
| P8 Alerta de CFD (feito) | K11 | O mesmo ponto de verificação na importação |
| P16 Amortizar vs investir | K12 | Um só simulador do crédito depois de 2029 |
| P2/P3 Lotes e imposto | — | Fora, por decisão tua de 06/11 |

**Avisos da secção 7 aplicados**
- **Mais modelos ≠ mais precisão**: não se propõe motor próprio. A divergência JF/Workolic continua visível e a regra prudente usa o valor mais baixo.
- **Consenso dos analistas**: já aparece como fonte separada, "só contexto", fora das regras do plano.
- **Monte Carlo**: o da carteira (Objectivo) diz que reflecte os pressupostos; não se acrescenta um de avaliação.
- **Vendas de insiders**: K7 dá peso às compras e trata as vendas programadas como sinal fraco (já assim na rotina).
- **Notícias expiram**: os números dos resumos semanais ficam na leitura semanal datada, nunca no código.
- **Marketing**: os valores Workolic são uma fonte entre duas, com data; não são verdade.

## 7. Perguntas para o Alexandre (Fase 6)

1. **Receitas extraordinárias (K4)**: que entradas contam como extraordinárias? (subsídios de férias e de Natal, se vierem à parte; reembolso de IRS; "Prendas"; "Reembolso Somnium Properties"; outras?) Os subsídios do "Salário Hospital" vêm em duodécimos ou em Junho e Novembro?
2. **Custódia (K10)**: além da XTB (investimentos), há outras corretoras ou contas de investimento a registar (Trade Republic só como conta?)? Queres o alerta de concentração e, se sim, a partir de que percentagem?
3. **Checklist qualitativa (K5)**: preenches tu, ou a rotina sugere e tu confirmas?
4. **Z, F e accruals (K1)**: só como informação na ficha, ou entram como sinal na regra 2 da revisão de posições?
5. **Transparência automática (K2)**: aceitas usar só os 10 maiores de cada ETF do Yahoo (com data) em vez dos pesos manuais, sabendo que posições pequenas dentro do ETF deixam de contar?
6. **Valores Workolic**: com que frequência actualizas a tabela (`scripts/valores_intrinsecos.py`)? Queres um aviso quando passar de N meses?
7. **Cripto e REIT**: confirmas que não tens nem pensas ter? (se sim, ficam fora)
8. **Lucro económico (K9)**: vale a pena como experimental, ou fica fora?
