# Análise da app na perspectiva "Ser Riquinho"

Data: 2026-11-06. Base: código do repositório em `main` (commit `d3c818d`), `docs/plano_investimento.json` (v2) e a memória do projecto. Nada foi alterado no código para este relatório.

## 1. Resumo executivo

1. A app já cobre o núcleo da filosofia: plano escrito com regras de entrada, saída e comportamento; aporte separado da alocação; reserva de oportunidade; limites por empresa, tema e tecnologia; diário de decisões com espera de 72 horas; e valuation com margem de segurança e DCF invertido.
2. Em várias áreas vai além: extractos validados por invariantes contabilísticas, event store com time-travel, exposição dos ETF contada por transparência, e contexto de gestores mundiais e de resultados.
3. As maiores lacunas são fiscais. Não há lotes de compra: o custo é médio ponderado, e o FIFO fiscal fica por confirmar. Também não há mais-valias realizadas, nem imposto estimado por venda, nem imposto no alvo de independência.
4. Há valores de mercado fixos no código, sem data nem fonte: retornos e volatilidades por classe, inflação, PPR, IRS sobre juros e prestação prevista. Um deles é incoerente com o plano: a inflação está a 2% em `analise.ts:220`, e o plano diz 2,5%.
5. As regras de venda 2, 3 e 5 (deterioração em trimestres seguidos, excessivamente cara, oportunidade melhor depois de impostos) ainda não existem. Os dados trimestrais começaram a ser guardados hoje (Fase 1).
6. Do lado da família: o planeamento de refeições, o inventário e a lista de compras já existem. Faltam as horas de vida, os marcos de património e o ritual trimestral.
7. MVP proposto (secção 5):
   - parâmetros editáveis com fonte, corrigindo a inflação;
   - lotes FIFO com mais-valias realizadas;
   - alvo de independência com imposto e data em intervalo;
   - teste de stress "S&P −30%";
   - satélite medido contra o SXR8;
   - alerta de CFD.

## 2. Mapa da app (Fase 1)

### 2.1 Módulos

| Módulo | Ficheiros principais (produção: Edge Functions) | Notas |
|---|---|---|
| Importação de extractos | `api/routes/importacao.ts` (`interpretarExtracto`, `validarLeitura`), `routes/extratos_conhecidos.ts`, `scripts/validar_extratos.sh` | Leitores determinísticos por banco; recusa se não bater com o próprio extracto |
| Movimentos e categorização | `routes/transacoes.ts`, `_shared/categorizador.ts` | 3 camadas: cache, palavra-chave, Claude |
| Cartões (FIFO de pagamentos) | `routes/pairing.ts` (`REGRAS_PAGAMENTO`), `routes/cartoes.ts` | Pagamento ↔ factura, ao cêntimo |
| Transferências | `routes/transferencias.ts` (`CONTAS_PROPRIAS`, `NOMES_PROPRIOS`) | Internas vs terceiros, motivo |
| Event store | `_shared/event_store.ts`, `routes/auditoria.ts` | Replay e saldo numa data |
| Finanças | `routes/financas.ts` (Maslow, taxa de poupança, anomalias), `routes/dashboard.ts` | Pirâmide de 5 camadas |
| Orçamento | `routes/orcamentos.ts`, `routes/forecast.ts` (`subscricoes`, `latteFactor`) | Limites por categoria, subscrições esquecidas |
| Relatório mensal | `routes/relatorio.ts` (`TAXA_POUPANCA_ALVO`, `PRESTACOES_PREVISTAS`) | 12 secções; ponte da poupança |
| Património | `routes/patrimonio.ts`, `routes/balanco.ts` (`CONFIG_PADRAO`), `routes/bens.ts`, `_shared/amortizacao.ts` | Créditos com taxa fixa, indexante e spread |
| Objectivo | `routes/objectivo.ts`, `routes/analise.ts` (`simular`, projecção, cenários), `routes/networth_fire.ts` (`monteCarlo`, FIRE) | Monte Carlo p10/p50/p90 |
| Investimentos | `routes/investimentos.ts` (`posicao`), `routes/desempenho.ts`, `_shared/desempenho.ts`, `routes/analise.ts` (plano, realocação, `PERFIL_ATIVO`), `_shared/transparencia.ts`, `routes/decisoes.ts` | TWR vs MSCI World e S&P 500 |
| Pesquisa | `routes/radar.ts`, `routes/observacao.ts` (fichas), `routes/contexto.ts` (rotina), `routes/fundamentais.ts`, `routes/resultados.ts`, `routes/workolic.ts` | Valor justo JF/Workolic, DCF invertido, resultados |
| Casa | `routes/casa.ts` (inventário, receitas), `routes/casa_plano.ts` (refeições, lista), `routes/precos_supermercado.ts` | Plano de refeições → inventário → lista de compras |
| Coach e narrativa | `routes/coach.ts`, `routes/narrativa.ts` | Claude Haiku |

### 2.2 Modelo de dados

- **Movimentos**: `transacoes` (cêntimos, `categoria_id`, `conta`, `transferencia_par_id`, `data_processamento`), `facturas_cartao`, `eventos_financeiros` (event store), `saldos_conta`, `snapshots_saldo`, `importacoes`.
- **Investimentos**: `ativos`, `transacoes_investimento` (compra, venda, dividendo, com comissão), `movimentos_corretora` (depósitos, dividendos, retenções da XTB), `saldos_corretora`, `precos_mercado`.
  - **Não há lotes.** `investimentos.ts:posicao` calcula o custo médio ponderado, e uma venda abate ao custo médio.
- **Plano e configuração**: `objetivos.payload_json`, com as chaves `plano_investimento`, `patrimonio_config`, `valores_intrinsecos`. Também `decisoes_investimento` (razão escrita, estado).
- **Pesquisa**: `radar_empresas`, `cartas_investidores`, `acoes_observacao`, `contexto_dados`, `fundamentais_anuais`, `fundamentais_ttm`, `fundamentais_trimestrais`, `resultados_estimativas`, `resultados_estado`.
- **Património**: `bens` (imóveis e créditos: `taxa_pct`, `fim_taxa_fixa`, `indexante`, `spread_pct`), `networth_snapshots`.
- **Casa**: `itens_inventario`, `receitas`, `receita_ingredientes`, `refeicoes_planeadas`, `itens_lista_compras`, `casa_precos`.

### 2.3 Cálculos financeiros existentes

| Cálculo | Onde |
|---|---|
| Custo médio e P/L latente | `investimentos.ts:posicao` |
| TWR, XIRR, volatilidade, queda máxima, "se fosse MSCI/S&P" | `_shared/desempenho.ts`, `routes/desempenho.ts` |
| Composição por bloco e tecnologia por transparência | `desempenho.ts:61-75`, `analise.ts:PERFIL_ATIVO`, `_shared/transparencia.ts` |
| Projecção do plano, Monte Carlo, probabilidade de atingir o alvo | `analise.ts:simular`, `analise.ts:504-518` |
| FIRE (fi_ratio, anos até FI) | `networth_fire.ts:151-180` |
| Amortização dos créditos (taxa fixa e depois variável) | `_shared/amortizacao.ts:plano` |
| Racios, DCF invertido, medianas históricas | `_shared/fundamentais.ts:calcular`, `crescimentoImplicito` |
| Surpresa de resultados e valuation na data | `_shared/resultados.ts:resumoTrimestre`, `routes/resultados.ts:valuationNaData` |
| Perdas para compensar mais-valias (revisão anual) | `analise.ts:408`, `investir.js:891` |
| Dedução PPR sugerida | `balanco.ts:320` |
| Taxa de poupança, Maslow, latte factor | `financas.ts`, `forecast.ts` |

### 2.4 Valores fixos no código que deviam ser parâmetros

| Valor | Onde | Problema |
|---|---|---|
| Retornos por classe 2% / 3% / 7%, volatilidades 0 / 5% / 16% | `analise.ts:211 CLASSES` | Sem data nem fonte |
| `VOL_NUCLEO 0,16`, `VOL_SATELITE 0,28`, `CORR_NS 0,8` | `analise.ts:219` | Idem |
| **`INFLACAO = 0,02`** | `analise.ts:220`, usado em `simular` (linha 262) | **Incoerente** com `plano.objectivo.inflacao = 0,025`, que as outras projecções usam (linhas 323 e 504) |
| Peso de tecnologia por ETF | `analise.ts:PERFIL_ATIVO`, `_shared/transparencia.ts` | Mudam com o índice |
| PPR: dedução 20%, máximo 400 € | `balanco.ts:34 CONFIG_PADRAO.ppr` | Sem idade (o tecto baixa aos 35 anos) |
| IRS sobre juros 28%, taxas da liquidez XTB 1,1% / 1,7% | `balanco.ts:CONFIG_PADRAO` | Editáveis via `patrimonio_config`, mas sem data nem fonte |
| Taxa de poupança alvo 30%, `MEDIA_DESDE` | `relatorio.ts:17-18` | Decisões do utilizador, não de mercado; ficam como estão |
| Prestação prevista 1.068 € | `relatorio.ts:30 PRESTACOES_PREVISTAS` | Temporária até ao primeiro débito real |
| Crescimento terminal do DCF 3%; limites das cores da Tabela | `_shared/fundamentais.ts:valorDcf`, `fundamentais.js:FD_COLS` | Convenções; documentadas na legenda |
| Prefixos de ETF | `importacao.ts:657 ETF_PREFIXES` | Lista manual |

## 3. Análise de lacunas (Fase 2)

Legenda: **Coberto** · **Parcial** · **Ausente** · **Não se aplica**

### 4.1 Filosofia central

| Princípio | Estado | Onde / o que falta |
|---|---|---|
| Boa empresa ≠ bom investimento | Coberto | Zona de compra 30% abaixo do valor justo (`plano.entrada`); DCF invertido e "crescimento exigido" (`fundamentais.ts:crescimentoImplicito`); múltiplos face à mediana própria |
| Lucro ≠ dinheiro | Parcial | FCF, P/FCL, aviso de lucro extraordinário e de FCF abaixo de 60% do lucro (`fundamentais.js:fdSeccaoFicha`). Falta: remuneração em acções, leases e compromissos, capex face às amortizações |
| Comportamento > timing | Coberto | `plano.comportamento` (queda de 25%: não vender), 72 horas (`decisoes.ts`), vendas só na revisão anual |
| Começar cedo | Não se aplica | O plano já está em execução |
| Não parar de transferir; aporte ≠ alocação | Coberto, falta medir | Aportes mínimos de 12.000 €/ano, verificados (`pqContexto`, `analise.ts`). Sem ficha elegível, o dinheiro fica em liquidez na XTB, que é a separação pedida. Falta: custo de oportunidade da liquidez parada face ao SXR8 |

### 4.2 Estrutura da carteira

| Bloco | Estado | Onde / o que falta |
|---|---|---|
| Núcleo passivo | Coberto | SXR8 até 40% (`plano.alocacao`). DCA automático: Não se aplica (decisão de não automatizar) |
| Satélite activo | Coberto | 60%, até 8 empresas, com ficha. Diverge dos ~10% da filosofia por decisão do plano |
| Fundo de oportunidade | Coberto | Reserva BPI (63,7 k€, tranches de 25%, `plano.reserva`) e liquidez XTB |
| Fundo de emergência | Parcial | `chao_emergencia` de 18.000 € **dentro** da reserva BPI: o mesmo dinheiro tem duas funções. Não há Certificados de Aforro nem conta remunerada registados |
| Diversificação geográfica e cambial | Ausente | Não há exposição por região nem por moeda (USD/EUR). A receita por região existe no contexto, mas não é agregada à carteira |
| Diversificação entre classes | Não se aplica | O plano é 100% acções (quality growth). REIT, ouro, obrigações e Bitcoin não constam |
| Teste de stress (S&P −30%) | Parcial | Volatilidade estimada, queda tolerada de 40%, Monte Carlo. Falta a queda estimada da carteira para um choque concreto (beta por posição) |
| All Weather | Não se aplica | Incompatível com o estilo e o alvo do plano. Quando muito, informativo |
| Concentração consciente | Coberto | 10% por empresa contando os ETF, apara acima de 12%, 25% por tema |

### 4.3 Análise de empresas

| Ponto | Estado | Onde / o que falta |
|---|---|---|
| Crescimento (CAGR da receita) | Coberto | `calcular` (3 anos com 4 pontos; cresce com o histórico guardado) |
| Rentabilidade (ROIC, margens) | Coberto | Tabela de análise |
| Saúde financeira | Parcial | Dívida líquida/EBITDA, sim. Dívida/capital próprio, não |
| Valuation face ao histórico | Coberto | Medianas próprias |
| Valuation face ao sector, PEG | Ausente | Grupos de sector criados hoje (`_shared/grupos_sector.ts`); cálculo previsto para a Fase 2 |
| Score 0-100 | Ausente | Fase 2 |
| DCF com margem de segurança | Coberto | Valor JF/Workolic, zona 30%, regra prudente de divergência |
| Preço-alvo dos analistas | Ausente | Fácil agora: `quoteSummary` (`financialData`) |
| Bater/falhar estimativas | Coberto | Fase 1 (`resultados.ts`, `historico_eps`) |
| Concentração de clientes | Ausente | Pode entrar na rotina (texto) |
| Tendência das margens | Parcial | Séries anuais e trimestrais e indicador face ao ano anterior; não há sinal de tendência de vários trimestres |
| Riscos fora dos rácios | Coberto | Contexto: riscos geopolíticos, veredicto, insiders |
| Tese escrita no momento da compra | Parcial | `decisoes_investimento.razao` (uma frase) e tese da fonte na ficha. Não há tese própria por posição com data e revisão |
| Cadeia de valor da IA (5 camadas) | Parcial | Tema `semis_ia` no plano. Baixo valor acrescentado |

### 4.4 As 5 regras de venda

| Regra | Estado | Onde / o que falta |
|---|---|---|
| 1. Tese quebrou | Parcial | Gatilhos da ficha e `plano.saida`. Falta a pergunta periódica "comprarias hoje?" na revisão |
| 2. Deterioração em 2-4 trimestres | Ausente | Os dados existem desde hoje (`fundamentais_trimestrais`) |
| 3. Excessivamente cara → reduzir | Ausente | O plano não vende por valuation (ver Perguntas) |
| 4. Posição grande demais | Coberto | Apara acima de 12% na revisão anual |
| 5. Oportunidade melhor, depois de custos | Ausente | Precisa de score comparável e de imposto por venda (lotes) |

### 4.5 Erros típicos em crise

| Erro | Estado | Onde |
|---|---|---|
| Comprar o que já subiu | Coberto | "Nunca comprar no dia de uma subida forte"; zona de compra |
| Vender tudo para cash | Coberto | Queda de 25%: não vender |
| Parar de transferir | Coberto | Mínimo anual, verificado; défice sai do fundo de emergência (`plano.aportes.fonte_defice`) |

### 4.6 Produtos portugueses

| Produto | Estado | Notas |
|---|---|---|
| Certificados de Aforro | Ausente | Não há registo. `bens` tem a categoria genérica `poupanca` |
| PPR | Parcial | Sugestão de dedução (`balanco.ts:320`), sem idade nem registo das unidades detidas |
| Acções PSI (dividendos) | Não se aplica | Só GALP (1 acção, oferta) |
| Fundos activos, fundos imobiliários, obrigações de retalho | Não se aplica | Fora do plano |
| ETF (TER, acumulação/distribuição, moeda) | Parcial | Identificados (`ETF_PREFIXES`, `PERFIL_ATIVO`); sem ficha de TER nem de tipo |
| CFD | Ausente | A XTB oferece CFD. Não há alerta se aparecerem nos extractos |

### 4.7 Fiscalidade

| Ponto | Estado | Notas |
|---|---|---|
| Dividendos e retenções | Parcial | Importados (`importacao.ts:688-777`); sem resumo anual para o IRS |
| Mais-valias realizadas | Ausente | Sem lotes; o custo médio não é a base fiscal se a lei pedir FIFO (a confirmar) |
| Redução por tempo de detenção | Ausente | **Não codificar antes de confirmar a lei em vigor** (ver Perguntas) |
| Câmbio na data de compra e de venda | Ausente | As mais-valias em USD têm de ser convertidas para EUR em cada data |
| Optimização na revisão anual | Coberto | Perdas a realizar (`analise.ts:408`) |
| Acumulação vs distribuição | Parcial | SXR8 de acumulação está no texto do plano, não num campo |

### 4.8 Independência financeira (FIRE)

| Ponto | Estado | Onde / o que falta |
|---|---|---|
| Alvo = despesa × 12 / 4% | Coberto | `analise.ts:504` (nominal, com a inflação do plano) |
| Margem para mais-valias na retirada | Ausente | O alvo é bruto: 3.000 € líquidos exigem retirar mais |
| Alvo por dividendos (÷ 0,72) | Não se aplica | A estratégia é de acumulação |
| Retirada por lotes com melhor tratamento fiscal | Ausente | Depende dos lotes |
| Cenários e intervalo | Coberto, falta a data | p10/p50/p90 e probabilidade (`analise.ts:518`). A data aparece como valor único em `networth_fire.ts:178`, não como intervalo |

### 4.9 Hábitos e comportamento

| Ponto | Estado | Notas |
|---|---|---|
| Ciclos de 90 dias | Ausente | |
| Despesas em horas de vida | Ausente | Precisa das horas reais (ver Perguntas) |
| Pagar-te primeiro / automatizar | Não se aplica | Decisão de não automatizar aportes |
| Refeições → inventário → lista de compras | Coberto | `casa.ts`, `casa_plano.ts`, `precos_supermercado.ts` |
| Reduzir ruído | Parcial | A Carteira mostra "Hoje · o que mexeu" e variação diária (`investimentos.html:44`), o oposto do princípio. A Pesquisa não tem vista intradiária |
| Fechar ciclos trimestrais | Parcial | Subscrições esquecidas e checklist de extractos existem; falta o ritual |
| Orçamento por blocos com % | Parcial | Maslow (5 camadas) e limites por categoria; sem % alvo por bloco |
| Marcos de património | Ausente | |
| Amortizar vs investir | Parcial | `plano.reserva.imobiliario` compara com 2,85%; não há comparador por cenário (decisão actual: não amortizar). Depois de 10/2029 depende da Euribor, que não é parâmetro |

### O que a app faz melhor do que esta filosofia

- **Dados fiáveis**: extractos recusados se não baterem com o próprio documento (`validarLeitura`, 38/38), event store com time-travel, pagamentos de cartão emparelhados ao cêntimo.
- **Concentração medida por transparência**: a NVIDIA dentro do S&P 500 conta para os 10% (`_shared/transparencia.ts`).
- **Processo de decisão auditável**: plano versionado com revisão anual, diário com razão escrita e 72 horas, "o Radar informa, não decide".
- **Duas fontes de valor justo** com regra prudente quando divergem mais de 25%.
- **Desempenho honesto**: TWR, "se fosse MSCI World", com a liquidez incluída.
- **Contexto de gestores mundiais** e insiders, sem dependência de um só analista.

## 4. Propostas (Fase 3)

| # | Proposta | Valor | Modelo de dados | Esforço | Depende de | Cuidados |
|---|---|---|---|---|---|---|
| P1 | **Parâmetros editáveis com data e fonte**: retornos e volatilidades por classe, inflação, PPR (com tecto por idade), IRS sobre juros, taxas de liquidez, Euribor de referência, pesos de transparência | Projecções verificáveis; valores desactualizados ficam à vista | `objetivos.parametros`: `{chave, valor, fonte, actualizado_em}`; página Config | S-M | — | Corrigir já a inflação de 2% em `analise.ts:220`; avisar quando um parâmetro tiver mais de 12 meses |
| P2 | **Lotes FIFO e mais-valias realizadas**: cada compra é um lote; cada venda consome lotes; ganho em EUR com o câmbio de cada data; resumo anual (Anexo J/G) | Imposto real, base para as regras 3 e 5 e para a retirada | Lotes derivados de `transacoes_investimento` (vista ou tabela `lotes`); câmbio diário em cache | M-L | P1 (taxas), confirmação legal | Custo médio da XTB ≠ FIFO; GALP com custo 0; dividendos com retenção na origem |
| P3 | **Imposto estimado por venda hipotética**: no assistente de venda e na revisão anual | Saber o custo de rodar antes de decidir | Nenhum além de P2 | S | P2 | Mostrar como estimativa, com a regra e a data da lei |
| P4 | **Alvo de independência líquido de imposto** e data como intervalo (p10-p90) | O alvo actual subestima o capital necessário | Parâmetro "parte da retirada que é mais-valia" | S-M | P1 | Não altera o retorno alvo de 14% |
| P5 | **Teste de stress**: queda estimada da carteira se o S&P cair 30% (beta de cada posição a 3 anos), face aos 40% tolerados | Mede o perfil "moderado-agressivo" com um número concreto | Nenhum (Yahoo, cache) | S | — | Beta histórico não é garantia; mostrar o intervalo |
| P6 | **Satélite contra o SXR8**: TWR das individuais face ao que o mesmo dinheiro teria feito no SXR8, desde a primeira compra | Combate o enviesamento de sobrevivência; diz se o satélite compensa | Reutiliza `_shared/desempenho.ts` por grupo | M | — | Período curto: ler como indicação, não como veredicto |
| P7 | **Assistente de venda (5 regras)** por posição, mostrado na revisão anual: tese (gatilhos), deterioração em 2-4 trimestres, categoria de preço, peso acima de 12%, oportunidade melhor depois de imposto | Disciplina de venda escrita, alinhada com o plano | Tese própria por posição (`acoes_observacao`: `tese_propria`, `revista_em`) | M | Fase 2 (score), P2/P3 | Nunca sugerir vender fora da revisão; regra 3 só como informação (ver Perguntas) |
| P8 | **Alerta de CFD e de produtos alavancados** na importação da XTB | Evita o erro mais caro | Nenhum | S | — | — |
| P9 | **Preço-alvo dos analistas** e número de opiniões na ficha | Complementa o consenso sem pesquisa web | Campo em `resultados_estado` | S | — | Só contexto, fora das regras |
| P10 | **Exposição por moeda e por região** da carteira (look-through dos ETF e receita por região) | Diversificação real; o salário é em EUR | Pesos por região em `transparencia.ts` | M | Fase 3 do prompt anterior | Pesos de ETF desactualizam: P1 |
| P11 | **Custo da liquidez parada**: liquidez XTB face ao SXR8 no mesmo período | Torna visível o custo de esperar | Nenhum | S | — | Factual, sem recomendar |
| P12 | **Certificados de Aforro e PPR como bens** (série, Euribor 3M, tecto, prémios; PPR com % em acções e TER) | Fundo de emergência separado e benefício fiscal visível | Subtipos em `bens` | M | P1 | Taxas mudam todos os meses: parâmetro com fonte |
| P13 | **Marcos de património** (25k, 50k, 100k, 250k, 500k) e da independência | Motivação sem ruído | Nenhum (derivado) | S | — | — |
| P14 | **Revisão trimestral** (ritual de 15 minutos): subscrições, contas e cartões a mais, posições paradas, teses | "Fechar ciclos" | `revisoes` (data, notas) | S-M | — | — |
| P15 | **Despesas em horas de vida** com as horas reais (turnos e extra) | Decisões de consumo mais conscientes | `horas_trabalho` mensais por pessoa | M | Pergunta 1 | Sem dados de horas não faz sentido |
| P16 | **Amortizar vs investir**: comparador por cenário, incluindo o pós-2029 (Euribor + 0,7%) | Decisão de 2029 preparada com antecedência | Usa `bens` e P1 (Euribor) | M | P1 | A decisão actual (não amortizar) mantém-se até à revisão |

## 5. Roadmap (Fase 4)

**MVP / ganhos rápidos**
1. P1 Parâmetros com data e fonte (corrige a inflação de 2%).
2. P2 + P3 Lotes FIFO, mais-valias realizadas e imposto por venda (depois da confirmação legal).
3. P4 Alvo de independência líquido de imposto e data em intervalo.
4. P5 Teste de stress S&P −30%.
5. P6 Satélite contra o SXR8.
6. P8 Alerta de CFD; P9 Preço-alvo dos analistas; P11 Custo da liquidez parada.

A separação núcleo / satélite / oportunidade / emergência, sugerida como candidata a MVP, **já existe** (plano e reserva BPI). Fica só a pergunta 6 (emergência dentro da reserva).

**Próximo trimestre**
- P7 Assistente de venda (depois da Fase 2: score e categoria de preço).
- P10 Exposição por moeda e região (com a Fase 3 do prompt anterior).
- P12 Certificados de Aforro e PPR; P13 Marcos; P14 Revisão trimestral.

**Mais tarde / experimental**
- P15 Horas de vida; P16 Amortizar vs investir (antes de 2029); ciclos de 90 dias; orçamento por blocos com % alvo; cadeia de valor da IA; vista All Weather (informativa).

**Avisos da secção 6 aplicados**
- **Retornos**: a app já mostra, ao lado do alvo de 14%, o cenário da média histórica (7%) e o intervalo p10-p90 com a probabilidade de atingir o alvo (`analise.ts:518`). O alvo de 14% é uma decisão tua e não é posto em causa. O que falta é cada pressuposto ter fonte e data (P1).
- **"O mercado recupera sempre"**: o teste de stress (P5) e os cenários devem mostrar a recuperação como probabilidade histórica, não como garantia.
- **Timing vs DCA**: o plano já resolve a contradição com regras escritas. O núcleo e os aportes são fixos; só a reserva e a liquidez sem ficha elegível dependem do preço. P11 mostra o custo dessa espera.
- **Enviesamento de sobrevivência**: P6.
- **Dados com prazo**: P1.
- **Não é aconselhamento**: as indicações são sempre "cumpre ou não as tuas regras", nunca "compra X".

## 6. Perguntas para o Alexandre (Fase 5)

1. **Horas e turnos**: o prompt fala de trabalho por turnos com horas extra. É a Ana (hospital)? Queres registar as horas reais por mês para as "horas de vida" (P15)?
2. **Filhos**: há conta ou plano de investimento para os filhos que a app deva acompanhar à parte?
3. **Certificados de Aforro e PPR**: têm hoje? Em que montantes e onde (para P12)?
4. **Mais-valias**: queres que a app use FIFO fiscal (diferente do preço médio da XTB)? Há contabilista que confirme o regime actual, incluindo a redução por tempo de detenção e o englobamento obrigatório, antes de P2/P3?
5. **Regra 3 (excessivamente cara → reduzir)**: o plano não vende por valuation. Entra no assistente só como informação, ou fica de fora?
6. **Emergência dentro da reserva**: os 18.000 € de chão estão dentro dos 63,7 k€ do BPI. Manter assim ou separar (por exemplo, em Certificados de Aforro)?
7. **Vista diária da Carteira** ("Hoje · o que mexeu"): manter, esconder por defeito ou passar a semanal?
8. **Satélite de 60% face aos ~10% da filosofia**: confirmas que é só informativo? O plano já decidiu e só muda na revisão anual.
9. **ETF**: interessa registar TER e tipo (acumulação/distribuição) para todos, ou só para o SXR8, que é o único a receber aportes?
