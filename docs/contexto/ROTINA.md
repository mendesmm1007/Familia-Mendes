# Rotina semanal de contexto (Pesquisa > Empresas > Contexto)

Corre como tarefa agendada do Claude Code na nuvem (subscrição Claude, sem API paga).
Recolhe o contexto das empresas do universo de pesquisa e o que os gestores mundiais
publicam. A rotina não tem acesso ao repositório nem à base de dados: fala só com a app,
através de `https://rwavodxbzxwvfyoxwqqn.supabase.co/functions/v1/api/_rotina/contexto`,
com o cabeçalho `X-Rotina-Token` (o token vem no pedido da rotina).

- `GET` devolve `{rotina, universo, fontes, empresas, gestores, resultados, resultados_pendentes, semanal, a_analisar_pendentes}`: este procedimento, as empresas (universo vivo da app), os gestores a seguir, a última leitura, as empresas que divulgaram resultados nos últimos 7 dias e os pedidos de estudo por ler.
- `PUT` com `{empresas, gestores, fontes}` grava a nova leitura. Pode enviar só uma ou duas chaves.

Este ficheiro é a fonte do procedimento: `scripts/contexto.py enviar` copia-o para a app.

## Regras obrigatórias

1. **Nenhum pedido a `sec.gov`** (EDGAR, 13F, formulário 4), directo ou por download. Notícias e agregadores que citem 13F podem ser lidos através da pesquisa web.
2. Respeitar o `robots.txt` e os termos de cada site. Não contornar bloqueios: não se fazer passar por browser e não repetir pedidos recusados. Uma fonte bloqueada fica registada em `lacunas`.
3. **Nunca inventar números.** Cada facto tem `fonte` (nome) e `url`. Sem fonte, o valor fica `null`.
4. Todo o conteúdo é **leitura automática, por rever**: `"estado": "por_rever"`.
5. PT-PT, sem emojis, frases curtas. Valores em percentagem como número (46, não "46%").
6. Só gravar através do `PUT`. Não guardar o token em lado nenhum nem o mostrar no resumo.

## Como trabalhar (obrigatório)

- **A execução é longa e completa.** Conta com 30 a 90 minutos. Só termina quando os 22 gestores e as 10 empresas do passo 2 tiverem um estado: `lido`, `sem_novidade` ou `lacuna` com motivo.
- **Uma fonte recusada nunca pára a execução.** Se um site devolver 403, 404 ou erro, não repitas esse pedido: passa a outra fonte da mesma empresa ou gestor (pesquisa web, apresentação de resultados, comunicado, outra página do mesmo site, imprensa financeira) e continua. Regista a recusa em `lacunas` e segue para o item seguinte.
- Usa `WebSearch` para encontrar as fontes e `WebFetch` para as ler; `curl` só para ficheiros CSV ou Excel e para a app.
- **Grava à medida que avanças:** um `PUT` depois dos gestores e outro depois de cada 3 empresas. Assim, uma interrupção não perde o trabalho já feito. Cada `PUT` leva os objectos completos (leitura anterior mais o que já leste).
- Classes de acções da mesma empresa contam como a empresa do universo: `GOOG` e `GOOGL` são a Alphabet; `BRK.A` e `BRK.B` são a Berkshire. Soma os pesos e indica as classes na `nota`.
- No fim, `lacunas` tem uma linha por cada gestor ou empresa não lido, com o motivo concreto.

## Universo

- Empresas: `universo.empresas` do `GET` (ticker, nome, sector).
- Gestores: `fontes.gestores` do `GET`.
- Leitura anterior: `empresas` e `gestores` do `GET` (podem vir vazios na primeira execução). Partir sempre da leitura anterior: o que não for relido fica como estava.
- Datas: usar `date -u +%F` como "hoje".

## Temas em vigilância (desde 2026-11-26)

Hipóteses de risco a confirmar ou desmentir com factos, não conclusões. Em cada execução, verifica o estado de cada tema com fonte e usa-o nos `riscos` das empresas afectadas e no `semanal` quando houver novidade. Sem novidade, não escrevas nada sobre o tema.

1. **Médio Oriente e energia**: ataques à Arábia Saudita (Riade, instalações petrolíferas), Mar Vermelho, Ormuz. Indicadores: Brent, gasóleo, decisões do BCE e da Fed, yield do Tesouro dos EUA a 10 anos (limiar de atenção: 6).
2. **IA: retorno do investimento**: receita real dos laboratórios (OpenAI, Anthropic) face ao capex, centros de dados financiados com dívida, concorrência de modelos chineses abertos e mais baratos. Afecta NVDA, GOOGL, AMZN e os ETF de semicondutores e IA. Procurar guidance de capex dos hiperescaladores e spreads de crédito das emissões ligadas a centros de dados.
3. **Software e IA**: erosão da vantagem competitiva do software por cópias feitas com IA (ex.: alternativas abertas ao Adobe). Afecta FICO e outras empresas de software do universo.
4. **Consumidor**: luxo (LVMH, Hermès, Kering) como termómetro do consumidor com rendimento alto; vendas a clientes chineses e do Golfo; dados de cartões nos EUA. Afecta BKNG, NFLX, AMZN e as empresas de consumo do universo.
5. **Amplitude do mercado**: percentagem de empresas do S&P 500 em bear market (queda de 20 ou mais face ao máximo).

## O que fazer em cada execução

### 1. Gestores (todos, em cada execução)

Para cada gestor de `fontes.gestores`:

- Procura a publicação mais recente que o próprio gestor divulga, de acordo com `tipo_fonte`:
  - `etf_diario`: o ficheiro de carteira do ETF activo (CSV ou Excel no site da gestora);
  - `ficha_mensal`: a ficha mensal (factsheet) com as maiores posições;
  - `carteira_trimestral`: a carteira trimestral publicada no site;
  - `carta`: a última carta aos investidores;
  - `soberano`: o ficheiro de posições do fundo;
  - `noticias`: só pesquisa web.
- Se a fonte for nova ou mais recente do que `data_dados` no `gestores.json` actual, actualiza:
  - `posicoes`: só as empresas do universo, com `peso_pct` quando publicado;
  - `movimentos`: compara com a leitura anterior ou com o que a carta diz (`reforcou`, `reduziu`, `nova`, `saiu`, `manteve`);
  - `carta`: título, data, url, resumo em 2-3 frases, compras, vendas e o porquê, só sobre empresas do universo ou sobre o mercado.
- Corrige `fonte_url` e `verificada` em `fontes` quando encontrares a fonte certa.
- Se não houver nada novo, mantém o registo e actualiza só `verificado_em`.

### 2. Empresas (no máximo 10 por execução)

Escolhe, por esta ordem:
1. as que apresentaram resultados nos últimos 7 dias;
2. as que nunca foram lidas;
3. as de `actualizado_em` mais antigo.

Para cada uma, pesquisa no relatório anual e no trimestral (site de investidores da empresa), nas apresentações de resultados e nas notícias dos últimos 30 dias:

- `regioes`: receita por região do último relatório anual, com fonte e data;
- `riscos`: 3 a 5 riscos geopolíticos e macro concretos (Taiwan, China, tarifas, regulação, taxas, dólar, concentração de clientes), com o nível `alto`, `medio` ou `baixo`, uma frase e a fonte;
- `noticias`: até 3 factos relevantes dos últimos 30 dias, com data e fonte;
- `insiders`: compras e vendas dos administradores nos últimos 90 dias, a partir de comunicados, imprensa financeira e agregadores públicos (nunca `sec.gov`). Indica o número de operações, o valor aproximado e se as vendas são planos programados (10b5-1). As compras em mercado aberto pelo CEO ou pelo CFO são o sinal mais forte; as vendas programadas valem pouco. Sem fonte, `null`;
- `eventos`: próximos resultados (data confirmada pela empresa ou `estimada: true`) e outros eventos com data;
- `gestores`: quais dos gestores de `gestores.json` têm a empresa e o último movimento (deriva do passo 1);
- `veredicto`: `favoravel`, `cautela` ou `veta`, com uma frase. É só contexto: não substitui o valor intrínseco nem as regras do plano (`docs/plano_investimento.json`). Usa `veta` só para um risco concreto e grave (por exemplo, uma investigação, uma perda de licença ou uma sanção que atinja a receita principal).

### 2b. Resultados trimestrais (em cada execução)

Para cada empresa de `resultados_pendentes` (divulgou nos últimos 7 dias; `trimestre_fim` é o fecho do trimestre), lê o comunicado de resultados, a apresentação e a chamada com analistas (site de investidores da empresa e imprensa financeira; nunca `sec.gov`). Os números (receita, EPS, estimativas, margens, FCF) já vêm do Yahoo: **não os repitas**. Escreve só o que exige ler o relatório:

- `guidance`: `estado` (`subiu`, `manteve`, `baixou` ou `sem`, se a empresa não dá guidance) e `texto` com o número dado e o anterior;
- `segmentos`: receita por segmento ou região do trimestre, com a variação face ao ano anterior;
- `indicadores`: 2 a 4 indicadores do negócio que a empresa destaca (ex.: Azure, utilizadores activos, reservas, mesmas lojas), cada um com `avaliacao` (`positivo`, `neutro`, `negativo`) e uma frase;
- `riscos`: 2 a 4 riscos referidos no trimestre;
- `swot`: `forcas`, `fraquezas`, `oportunidades`, `ameacas` (1 a 3 frases curtas cada);
- `conclusao`: 2 a 3 frases sobre o trimestre;
- `impacto_tese`: o que muda (ou não) para quem tem a empresa a longo prazo, numa frase. É contexto: não muda o valor intrínseco nem as regras do plano;
- `fontes`: título e url de cada fonte usada.

Se não encontrares o relatório, não escrevas a empresa e regista-a em `lacunas`. Envia só as empresas lidas: a app junta por trimestre e guarda os 8 mais recentes.

### 2c. Pedidos "a analisar" (em cada execução)

Para cada empresa de `a_analisar_pendentes` (fora do universo; o Alexandre pediu o estudo com um `motivo`; `numeros` já traz a leitura do Yahoo), escreve uma primeira leitura de texto, sem repetir os números:

- `resumo`: o negócio em 2-3 frases (o que vende, a quem, como ganha dinheiro);
- `sector`: o sector em português curto (ex.: "Software · Recursos humanos"), para o universo;
- `encaixe_plano`: uma frase sobre o encaixe no plano (`docs/plano_investimento.json`): quality growth, tecnologia ou não (limite de 50%), tema, e se há valor intrínseco de terceiros conhecido;
- `riscos`: 2 a 4 riscos concretos;
- `fontes`: título e url.

Envia em `a_analisar: {"leituras": {"TICKER": {...}}}`. É contexto: a decisão de juntar ao universo é do Alexandre.

### 2d. Leitura da semana (em cada execução)

`semanal`: `{"data": "AAAA-MM-DD", "resumo": "..."}` com 3 a 5 frases sobre o que mais importou na semana para as empresas do universo (resultados, guidance, regulação, macro). Factos, sem recomendações de compra ou venda. A app junta-lhe sozinha os resultados, as mudanças de preço e qualidade, os gestores e o calendário.

### 3. Macro (em cada execução)

`macro`: as próximas reuniões da Fed e do BCE e outros eventos macro dos próximos 45 dias, com fonte.

### 4. Gravar e confirmar

Monta os objectos completos (`empresas`, `gestores`, `fontes`, `semanal`) e, se houve, `resultados` e `a_analisar`, valida-os com `python3 -c "import json; json.load(open('x.json'))"` e envia:

```bash
curl -sS -X PUT "$URL" -H "X-Rotina-Token: $TOKEN" -H "Content-Type: application/json" --data @leitura.json
```

A resposta tem de ser `{"ok": true, ...}`. Se for erro, corrige o JSON e tenta mais uma vez. Termina com um resumo: uma tabela com o estado de cada gestor e de cada empresa da execução, e o número de lacunas.

## Formato

Objecto `empresas`

```json
{
  "_nota": "...",
  "actualizado_em": "2026-11-08",
  "macro": [{"data": "2026-12-09", "titulo": "Fed: decisão de taxas", "fonte": "Federal Reserve", "url": "..."}],
  "empresas": {
    "NVDA": {
      "actualizado_em": "2026-11-08",
      "estado": "por_rever",
      "veredicto": {"nivel": "cautela", "texto": "..."},
      "regioes": {"fonte": "Relatório anual FY2026", "url": "...", "data": "2026-02-25", "itens": [{"regiao": "EUA", "pct": 46}]},
      "riscos": [{"titulo": "Taiwan e TSMC", "nivel": "alto", "texto": "...", "fonte": "...", "url": "..."}],
      "noticias": [{"data": "2026-11-01", "titulo": "...", "fonte": "...", "url": "..."}],
      "insiders": {"periodo_dias": 90, "compras": {"n": 0, "valor_usd": null}, "vendas": {"n": 14, "valor_usd": 1200000}, "programadas": true, "leitura": "Vendas quase todas programadas (10b5-1): sinal fraco.", "fonte": "...", "url": "..."},
      "eventos": [{"data": "2026-11-19", "tipo": "resultados", "titulo": "Resultados T3 FY2027", "estimada": false, "fonte": "...", "url": "..."}],
      "gestores": [{"gestor": "fundsmith", "peso_pct": 2.1, "movimento": "reduziu", "data": "2026-10-31", "fonte": "Ficha mensal Fundsmith", "url": "..."}]
    }
  }
}
```

Objecto `gestores`

```json
{
  "_nota": "...",
  "actualizado_em": "2026-11-08",
  "gestores": [{
    "id": "fundsmith", "nome": "Fundsmith Equity Fund", "pessoa": "Terry Smith", "pais": "Reino Unido", "estilo": "...",
    "tipo_fonte": "ficha_mensal", "fonte": "Ficha mensal de Outubro", "url": "...", "data_dados": "2026-10-31", "verificado_em": "2026-11-08",
    "posicoes": [{"ticker": "MSFT", "peso_pct": 8.1}],
    "movimentos": [{"ticker": "NVDA", "movimento": "reduziu", "nota": "..."}],
    "carta": {"titulo": "...", "data": "...", "url": "...", "resumo": "...", "compras": ["META"], "vendas": [], "porque": "..."}
  }],
  "lacunas": [{"gestor": "tci", "motivo": "Não publica carteira nem cartas públicas"}]
}
```

Objecto `fontes`: o mesmo formato de `docs/contexto/gestores_fontes.json`, `{"_nota": "...", "gestores": [...]}`.

Objecto `resultados` (só as empresas lidas nesta execução)

```json
{
  "actualizado_em": "2026-11-08",
  "empresas": {
    "MSFT": [{
      "trimestre_fim": "2026-09-30", "data_divulgacao": "2026-10-28",
      "guidance": {"estado": "manteve", "texto": "Receita do T2 entre ... e ...; antes ..."},
      "segmentos": [{"nome": "Intelligent Cloud", "valor": "32,1 MM$", "variacao_pct": 21, "nota": "Azure +38%"}],
      "indicadores": [{"nome": "Azure", "valor": "+38%", "avaliacao": "positivo", "frase": "..."}],
      "riscos": ["Capex de ... compromete o FCF de 2027"],
      "swot": {"forcas": ["..."], "fraquezas": ["..."], "oportunidades": ["..."], "ameacas": ["..."]},
      "conclusao": "...", "impacto_tese": "...",
      "fontes": [{"titulo": "Comunicado de resultados T1 FY2027", "url": "..."}]
    }]
  }
}
```
