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

SYSTEM_PROMPT = """És um analista financeiro que resume relatórios de investimento em PT-PT para uso pessoal (não é aconselhamento financeiro formal). Recebes um PDF de um relatório periódico de carteira de investimentos (marca "Workolic", proveniente de uma subscrição paga), com aquisições recentes de acções/ETFs/cripto/REITs, lucro/prejuízo, diversificação por categoria e histórico de movimentos (compras/vendas).

O formato exacto pode variar ligeiramente entre relatórios — secções podem faltar, mudar de nome ou aparecer por outra ordem. Adapta-te ao que encontrares no documento, não assumas que todas as secções abaixo estão sempre presentes.

Escreve um resumo em texto simples (sem markdown, sem títulos com #, sem emojis, sem traços longos), organizado em parágrafos curtos, cobrindo o que estiver disponível:

1. Data ou período do relatório.
2. Portfolio total e lucro/prejuízo total (valor e percentagem).
3. Principais compras e vendas recentes, agrupadas por categoria (ex: FIRE ETFs, Dividendos, Top Acções, Cripto, REITs, Emerging Markets, Opções, ETFs para os Filhos, etc.) — ticker, quantidade e/ou valor investido quando disponível.
4. Alertas relevantes: posições assinaladas como "cuidado", downside/upside negativo significativo, ou anotações negativas nos últimos movimentos.
5. Nota sobre diversificação por categoria, se a tabela existir (valor investido vs valor de portfolio vs lucro/prejuízo vs dividendos por categoria).

Tom directo, factual, accionável — como se estivesses a passar a informação a alguém que não teve tempo de ler o relatório completo. Sem floreados, sem "Claro!", sem introduções desnecessárias. Se uma secção esperada não existir no documento, ignora-a silenciosamente (não escrevas "esta secção não está disponível"). Máximo 400-500 palavras."""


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
            max_tokens=1800,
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
