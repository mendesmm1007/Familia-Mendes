"""Extracção de transacções a partir de imagens (screenshots da app do banco,
fotos de extractos, talões MB) via Claude Vision (Haiku 4.5).

Uso típico:
  - Utilizador tira foto/screenshot no telemóvel
  - extrair_transacoes_de_imagem(bytes, conta) → lista de dicts {data, descricao, valor, ...}
  - Frontend mostra preview, utilizador confirma, sistema grava com categorização habitual.
"""
import base64
import json
import re
import hashlib
from datetime import date, datetime
from ..config import Config

MODEL_VISAO = 'claude-haiku-4-5-20251001'
MAX_BYTES_IMAGEM = 5 * 1024 * 1024  # 5 MB
PRECO_HAIKU_INPUT_PER_MTOK = 1.0
PRECO_HAIKU_OUTPUT_PER_MTOK = 5.0


def _detectar_media_type(conteudo: bytes) -> str:
    if conteudo[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    if conteudo[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png'
    if conteudo[:4] == b'RIFF' and conteudo[8:12] == b'WEBP':
        return 'image/webp'
    if conteudo[:4] == b'GIF8':
        return 'image/gif'
    # HEIC / HEIF (telemóvel iPhone)
    if conteudo[4:12] in (b'ftypheic', b'ftypheix', b'ftypmif1', b'ftypmsf1', b'ftypheis'):
        return 'image/heic'
    # Default — Claude tenta detectar
    return 'image/jpeg'


def hash_imagem(conteudo: bytes) -> str:
    return hashlib.sha256(conteudo).hexdigest()


def extrair_transacoes_de_imagem(conteudo_imagem: bytes, conta_destino: str = None):
    """Chama Claude Vision para extrair lista de transacções da imagem.

    Devolve dict:
      {
        'transacoes': [
          {'data': 'YYYY-MM-DD', 'descricao': str, 'valor': float, 'tipo_inferido': 'entrada'|'saida'},
          ...
        ],
        'saldo_final_detectado': float|None,
        'data_extrato_detectada': 'YYYY-MM-DD'|None,
        'banco_inferido': str|None,
        'custo_usd': float,
        'tokens_input': int, 'tokens_output': int,
      }
    """
    if len(conteudo_imagem) == 0:
        return {'erro': 'Imagem vazia'}
    if len(conteudo_imagem) > MAX_BYTES_IMAGEM:
        return {'erro': f'Imagem demasiado grande (>{MAX_BYTES_IMAGEM // 1024 // 1024} MB)'}

    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {'erro': 'ANTHROPIC_API_KEY não configurada'}

    media_type = _detectar_media_type(conteudo_imagem)
    img_b64 = base64.standard_b64encode(conteudo_imagem).decode('utf-8')

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)

    contexto_conta = f'A imagem é da conta/cartão "{conta_destino}".' if conta_destino else ''
    hoje = date.today()

    system = f"""És um extractor de transacções bancárias de imagens em PT-PT.
Recebes uma imagem (screenshot da app do banco, foto de extracto, talão MB)
e extrais TODAS as transacções visíveis num JSON estrito.

REGRAS:
- O ano actual é {hoje.year}. Se vires apenas dia/mês, assume ano corrente.
- Datas no formato YYYY-MM-DD.
- Valores em EUROS com ponto decimal: 12.34 (nunca usa vírgula).
- Sinal: positivo = entrada (receita), negativo = saída (despesa).
- Se vires um valor "12,34 €" sem sinal explícito mas o contexto for "Pagamento" ou "Compra" ou "Débito" → negativo.
- Se for "Recebimento", "Transferência recebida", "Devolução" → positivo.
- Descritivos: copiar literalmente como aparecem (não normalizar nomes).
- IGNORAR linhas de saldo, totais, cabeçalhos. Só transacções.
- Se a imagem tem saldo final visível, capturar.
- Se a imagem tem data do extracto/movimento mais recente, capturar.

{contexto_conta}

Devolve EXCLUSIVAMENTE este JSON, sem texto adicional:
{{
  "transacoes": [
    {{"data": "YYYY-MM-DD", "descricao": "<literal>", "valor": <float em EUR com sinal>}}
  ],
  "saldo_final_detectado": <float ou null>,
  "data_extrato_detectada": "YYYY-MM-DD" ou null,
  "banco_inferido": "<nome do banco se for óbvio>" ou null
}}"""

    try:
        response = client.messages.create(
            model=MODEL_VISAO,
            max_tokens=2000,
            system=system,
            messages=[{
                'role': 'user',
                'content': [
                    {'type': 'image', 'source': {'type': 'base64', 'media_type': media_type, 'data': img_b64}},
                    {'type': 'text', 'text': 'Extrai todas as transacções visíveis nesta imagem.'},
                ],
            }],
        )
    except Exception as e:
        return {'erro': f'Erro Claude Vision: {str(e)}'}

    raw = response.content[0].text.strip()
    if raw.startswith('```'):
        raw = re.sub(r'^```(?:json)?\s*', '', raw)
        raw = re.sub(r'\s*```$', '', raw)

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {'erro': f'Claude devolveu JSON inválido: {raw[:300]}'}

    # Validar estrutura
    if not isinstance(parsed, dict) or 'transacoes' not in parsed:
        return {'erro': 'Formato inesperado da resposta', 'raw': raw[:300]}

    # Calcular custo
    usage = response.usage
    custo = (usage.input_tokens / 1_000_000) * PRECO_HAIKU_INPUT_PER_MTOK + \
            (usage.output_tokens / 1_000_000) * PRECO_HAIKU_OUTPUT_PER_MTOK

    transacoes_validas = []
    for t in parsed.get('transacoes', []):
        try:
            d = t.get('data')
            v = t.get('valor')
            desc = (t.get('descricao') or '').strip()
            if not d or v is None or not desc:
                continue
            # Validar data
            datetime.strptime(d, '%Y-%m-%d')
            transacoes_validas.append({
                'data': d,
                'descricao': desc,
                'valor': float(v),
            })
        except (ValueError, TypeError):
            continue

    return {
        'transacoes': transacoes_validas,
        'saldo_final_detectado': parsed.get('saldo_final_detectado'),
        'data_extrato_detectada': parsed.get('data_extrato_detectada'),
        'banco_inferido': parsed.get('banco_inferido'),
        'custo_usd': round(custo, 6),
        'tokens_input': usage.input_tokens,
        'tokens_output': usage.output_tokens,
        'modelo': MODEL_VISAO,
    }


def detectar_duplicados(transacoes_propostas, conta_destino, tolerancia_dias=2):
    """Para cada transacção extraída, marca se já existe uma similar na BD
    (mesmo descritivo OU mesmo valor + data ±tolerancia)."""
    from ..models import Transacao
    from datetime import timedelta

    resultado = []
    for t in transacoes_propostas:
        d = datetime.strptime(t['data'], '%Y-%m-%d').date()
        valor_cent = int(round(t['valor'] * 100))
        d_min = d - timedelta(days=tolerancia_dias)
        d_max = d + timedelta(days=tolerancia_dias)

        # Match forte: mesmo valor + data ±tolerancia + mesma conta
        existente = Transacao.query.filter(
            Transacao.conta == conta_destino,
            Transacao.valor == valor_cent,
            Transacao.data >= d_min,
            Transacao.data <= d_max,
        ).first()

        nova = dict(t)
        nova['conta'] = conta_destino
        nova['duplicado'] = bool(existente)
        nova['duplicado_id'] = existente.id if existente else None
        nova['duplicado_descricao'] = existente.descricao if existente else None
        resultado.append(nova)
    return resultado
