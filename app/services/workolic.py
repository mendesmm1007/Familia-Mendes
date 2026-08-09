"""Resumo IA de relatórios PDF do Workolic (subscrição Patreon) via Claude.

Envia o PDF directamente ao Claude (content block "document") e devolve um
resumo em texto livre — sem extracção estruturada de movimentos/tickers.

Manter o system prompt em sincronia com supabase/functions/api/routes/workolic.ts
"""
import base64
from ..config import Config

MODEL_WORKOLIC = 'claude-haiku-4-5-20251001'
MAX_BYTES_WORKOLIC = 12 * 1024 * 1024  # 12 MB
PRECO_HAIKU_INPUT_PER_MTOK = 1.0
PRECO_HAIKU_OUTPUT_PER_MTOK = 5.0

SYSTEM_PROMPT = """És um assistente que transcreve relatórios de investimento em PT-PT para uso pessoal, de forma esquemática e completa — NÃO é um resumo executivo, é uma transcrição organizada de TODA a informação relevante do documento, sem perder detalhes. O utilizador quer conseguir ver todos os números sem abrir o PDF original.

Recebes um PDF de um relatório periódico de carteira de investimentos (marca "Workolic", subscrição paga), com aquisições recentes de acções/ETFs/cripto/REITs/etc., lucro/prejuízo, diversificação por categoria e um histórico extenso de movimentos (compras/vendas).

O formato exacto do documento pode variar — secções podem faltar, mudar de nome ou ordem. Adapta-te ao que encontrares, mas em qualquer caso: NÃO omitas linhas nem posições para "resumir". Se uma secção tem 15 linhas, transcreve as 15. Se a tabela de movimentos tem 80 linhas, transcreve as 80.

Escreve em texto simples (sem markdown, sem #, sem emojis, sem traços longos), organizado em secções com um título em maiúsculas seguido de uma linha por item, no formato "- campo: valor | campo: valor | ...". Estrutura sugerida (adapta aos dados reais do documento):

CABEÇALHO
- Data do relatório, portfolio total, lucro/prejuízo total (valor e %), portfolio+projectos se existir.

AQUISIÇÕES RECENTES (uma secção por categoria — FIRE ETFs, Dividendos, Top Acções, Cripto, REITs, Emerging Markets, ETFs para os Filhos, Opções, Juros, etc.)
- Uma linha por posição: ticker/nome, data, quantidade, preço unitário, valor investido, TER se aplicável. TODAS as posições listadas no documento, não só as principais.

DIVERSIFICAÇÃO POR CATEGORIA (se a tabela existir)
- Uma linha por categoria: valor investido, valor de portfolio, lucro/prejuízo (valor e %), dividendos.

HISTÓRICO DE MOVIMENTOS (se existir uma tabela extensa de movimentos/transacções)
- Formato COMPACTO obrigatório, uma linha por movimento: "data tipo categoria ticker quantidade×preço" e só acrescenta "valorjusto=X upside=Y% nota=Z" quando esses campos existirem no documento — NUNCA escrevas "N/A" ou omite por extenso um campo em falta, simplesmente não o incluas na linha. Isto é essencial para caber TODOS os movimentos (podem ser 80-100 linhas) dentro do espaço disponível. Transcreve TODOS os movimentos listados no documento, do primeiro ao último, sem seleccionar amostra nem cortar a meio.

Não interpretes, não comentes, não dês opinião nem recomendações — só transcreve os dados de forma organizada e completa. Se algo não existir no documento, omite essa secção silenciosamente."""


def resumir_documento_workolic(conteudo_pdf: bytes) -> dict:
    """Chama Claude com o PDF em anexo e devolve {'resumo','modelo','custo_usd'} ou {'erro'}."""
    if len(conteudo_pdf) == 0:
        return {'erro': 'Ficheiro vazio'}
    if len(conteudo_pdf) > MAX_BYTES_WORKOLIC:
        return {'erro': f'Ficheiro demasiado grande (>{MAX_BYTES_WORKOLIC // 1024 // 1024} MB)'}

    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {'erro': 'ANTHROPIC_API_KEY não configurada'}

    pdf_b64 = base64.standard_b64encode(conteudo_pdf).decode('utf-8')

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)

    try:
        response = client.messages.create(
            model=MODEL_WORKOLIC,
            max_tokens=8000,
            system=[{'type': 'text', 'text': SYSTEM_PROMPT, 'cache_control': {'type': 'ephemeral'}}],
            messages=[{
                'role': 'user',
                'content': [
                    {'type': 'document', 'source': {'type': 'base64', 'media_type': 'application/pdf', 'data': pdf_b64}},
                    {'type': 'text', 'text': 'Resume este relatório.'},
                ],
            }],
        )
    except Exception as e:
        return {'erro': f'Erro Claude: {str(e)}'}

    resumo = response.content[0].text.strip()
    usage = response.usage
    custo = ((usage.input_tokens / 1_000_000) * PRECO_HAIKU_INPUT_PER_MTOK +
             (usage.output_tokens / 1_000_000) * PRECO_HAIKU_OUTPUT_PER_MTOK)

    return {'resumo': resumo, 'modelo': MODEL_WORKOLIC, 'custo_usd': round(custo, 6)}
