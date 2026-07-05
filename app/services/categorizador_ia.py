"""Categorização inteligente de transações: keywords → regras aprendidas → Claude API.

Estratégia em 3 camadas:
  1. Cache local em RegraCategoria (padrao_norm exacto) — custo zero
  2. Keyword match curado em parsers/__init__.py:_auto_categorizar — custo zero
  3. Claude Haiku 4.5 com prompt caching para o resto — custo desprezável

Cada novo descritivo classificado vira RegraCategoria; a partir daí resolve-se
sempre localmente. Volume típico esperado em regime: ~30-50 chamadas/mês.
"""
import os
import re
import json
import time
from datetime import datetime
from ..models import db, Categoria, Transacao, RegraCategoria
from ..config import Config

MODEL_CATEGORIZADOR = 'claude-haiku-4-5-20251001'
BATCH_SIZE = 25
MAX_RETRIES = 3
PRECO_HAIKU_INPUT_PER_MTOK = 1.0  # USD por 1M tokens
PRECO_HAIKU_OUTPUT_PER_MTOK = 5.0
CACHE_DISCOUNT = 0.1  # 90% off em tokens cached

# Códigos MB conhecidos PT — vão no system prompt para a Claude
CODIGOS_MB_CONHECIDOS = """
Códigos PAG SERVICOS / Multibanco PT comuns:
- 10095, 10240: Autoridade Tributária / IMI / IRS → Impostos
- 10168: Fidelidade Seguros → Seguros
- 10559: Segurança Social → Impostos
- 10611: Câmaras Municipais → Impostos
- 10697: SNS / ADSE → Saúde
- 11202, 11473: EDP / EDP Comercial → Habitação
- 11360: Diversos serviços online → Subscrições
- 11600: MEO → Telecomunicações
- 11755: NOS → Telecomunicações
- 21280: Vodafone → Telecomunicações
"""

ABREVIATURAS_PT = """
Abreviaturas comuns em extractos bancários PT:
- TRF.IMED., TRF SEPA, TRANSF: transferência
- DEB.MENSAL, DD SEPA, COB.REC: débito directo recorrente
- POS COM, POS COMERCIO: pagamento POS num comerciante
- LEV ATM, LEV 26: levantamento ATM
- MB COM, MBNET: pagamento MB Way ou serviços online
- COMP.MOEDA: compra moeda estrangeira
- IMP.SELO: imposto selo (comissão bancária)
- PAG.CTA.CART: pagamento de conta cartão (CRÉDITOS)
- IBAN+nome: transferência sepa identificada
"""


def normalizar_descritivo(s: str) -> str:
    """Normaliza para lookup determinístico:
    - lowercase
    - remove números curtos (datas como "12/05" mas mantém códigos longos como "11202")
    - colapsa espaços e separadores
    """
    if not s:
        return ''
    s = s.lower().strip()
    # Substituir separadores comuns
    s = re.sub(r'[/\\.\-_,;:]+', ' ', s)
    # Remover datas curtas (DD MM ou DD MM YY)
    s = re.sub(r'\b\d{1,2}\s+\d{1,2}(\s+\d{2,4})?\b', '', s)
    # Remover números muito curtos (1-3 dígitos isolados — provavelmente IDs efémeros)
    # Mas preservar códigos MB longos (≥5 dígitos)
    s = re.sub(r'\b\d{1,3}\b', '', s)
    # Colapsar espaços
    s = re.sub(r'\s+', ' ', s).strip()
    return s


def categorizar_via_regras(descritivo: str):
    """Tenta cache local em RegraCategoria. Retorna (categoria_id, origem) ou (None, None)."""
    norm = normalizar_descritivo(descritivo)
    if not norm:
        return None, None
    regra = RegraCategoria.query.filter_by(padrao_norm=norm).first()
    if regra:
        regra.vezes_aplicada += 1
        regra.atualizada_em = datetime.utcnow()
        db.session.commit()
        return regra.categoria_id, regra.origem
    return None, None


def categorizar_via_keyword(descritivo: str, categorias: list):
    """Usa o keyword match curado de parsers/__init__.py."""
    from .parsers import _auto_categorizar
    cats_dict = [{'id': c.id, 'nome': c.nome, 'tipo': c.tipo} for c in categorias]
    cat_id = _auto_categorizar(descritivo, cats_dict, -100)  # valor negativo (saída) por defeito
    return cat_id


def aprender_regra(descritivo: str, categoria_id: int, origem: str = 'manual', confianca: int = 100):
    """Cria/actualiza regra. Origem indica onde veio: keyword, aprendida, claude, manual."""
    norm = normalizar_descritivo(descritivo)
    if not norm or not categoria_id:
        return None
    regra = RegraCategoria.query.filter_by(padrao_norm=norm).first()
    if regra:
        regra.categoria_id = categoria_id
        regra.origem = origem
        regra.confianca = max(regra.confianca, confianca)
        regra.atualizada_em = datetime.utcnow()
    else:
        regra = RegraCategoria(
            padrao_norm=norm,
            categoria_id=categoria_id,
            origem=origem,
            confianca=confianca,
        )
        db.session.add(regra)
    db.session.commit()
    return regra


def _build_system_prompt(categorias: list) -> str:
    """System prompt com lista de categorias + códigos MB + abreviaturas. Será cached."""
    cat_lines = '\n'.join([
        f"  {c.id}. {c.nome} ({c.tipo})" for c in sorted(categorias, key=lambda x: (x.tipo, x.nome))
    ])
    return f"""És um classificador de transações bancárias portuguesas. Recebes descritivos de extractos bancários e atribuis cada um a UMA das categorias abaixo.

Categorias disponíveis (id. nome (tipo)):
{cat_lines}

{CODIGOS_MB_CONHECIDOS}

{ABREVIATURAS_PT}

REGRAS IMPORTANTES:
- Pagamentos a cartões de crédito do próprio utilizador (Pag.Cta.Cart, deb. mensal, credito pessoal) → usa categoria "Créditos"
- Transferências (TRF, TRF.IMED., TRF CRED, etc.) SÓ são "Transferências Internas" quando o nome do remetente/destinatário é uma das contas próprias do utilizador: "Alexandre Manuel São Miguel Mendes" (ou variações/abreviaturas do mesmo nome), "Refirvo" ou "Refoco". Para QUALQUER outro nome de pessoa ou entidade → usa "Transferências" se for entrada (dinheiro a entrar) ou "Transferências para Terceiros" se for saída (dinheiro a sair) — NUNCA "Transferências Internas", mesmo que pareça uma transferência genérica.
- Cashback ou devoluções → "Reembolsos"
- Salário, ordenado, vencimento → "Salário"
- Quando incerto entre 2 categorias, escolhe a mais específica
- Se mesmo assim não conseguires classificar com confiança ≥40, usa a categoria genérica "Outros"
- Devolve confiança de 0 a 100; >70 = certo, 40-70 = provável, <40 = palpite
- Devolve EXCLUSIVAMENTE JSON válido, sem comentários ou texto adicional"""


def _build_user_message(descritivos: list) -> str:
    """User message com array de descritivos. Não cached (varia por chamada)."""
    arr = '\n'.join([f'  {i+1}. "{d}"' for i, d in enumerate(descritivos)])
    return f"""Classifica os seguintes {len(descritivos)} descritivos de transações bancárias:

{arr}

Devolve JSON estritamente neste formato (uma entrada por descritivo, na MESMA ordem):
{{
  "resultados": [
    {{"i": 1, "categoria_id": <int>, "confianca": <int 0-100>}},
    {{"i": 2, "categoria_id": <int>, "confianca": <int 0-100>}}
  ]
}}"""


def categorizar_batch_claude(descritivos: list, categorias: list):
    """Chama Claude Haiku 4.5 para classificar uma batch.
    Devolve dict {descritivo: {categoria_id, confianca}} + estatísticas de custo.
    """
    if not descritivos:
        return {}, {'tokens_input': 0, 'tokens_output': 0, 'custo_usd': 0.0, 'cached': 0}
    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {}, {'erro': 'ANTHROPIC_API_KEY não configurada', 'custo_usd': 0.0}

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)

    system_prompt = _build_system_prompt(categorias)
    user_msg = _build_user_message(descritivos)

    last_err = None
    for tentativa in range(MAX_RETRIES):
        try:
            response = client.messages.create(
                model=MODEL_CATEGORIZADOR,
                max_tokens=2000,
                system=[{
                    'type': 'text',
                    'text': system_prompt,
                    'cache_control': {'type': 'ephemeral'},
                }],
                messages=[{'role': 'user', 'content': user_msg}],
            )
            break
        except Exception as e:
            last_err = e
            time.sleep(2 ** tentativa)
    else:
        return {}, {'erro': str(last_err), 'custo_usd': 0.0}

    # Parse JSON da resposta
    raw = response.content[0].text.strip()
    # Remover code fence se presente
    if raw.startswith('```'):
        raw = re.sub(r'^```(?:json)?\s*', '', raw)
        raw = re.sub(r'\s*```$', '', raw)
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}, {'erro': f'JSON inválido da Claude: {raw[:200]}', 'custo_usd': 0.0}

    resultados = {}
    cat_ids_validos = {c.id for c in categorias}
    for entry in parsed.get('resultados', []):
        idx = entry.get('i', 0) - 1
        if 0 <= idx < len(descritivos):
            cat_id = entry.get('categoria_id')
            confianca = entry.get('confianca', 50)
            if cat_id in cat_ids_validos:
                resultados[descritivos[idx]] = {'categoria_id': cat_id, 'confianca': confianca}

    # Custo (com discount em tokens cached)
    usage = response.usage
    in_tokens = usage.input_tokens
    out_tokens = usage.output_tokens
    cached = getattr(usage, 'cache_read_input_tokens', 0) or 0
    cache_creation = getattr(usage, 'cache_creation_input_tokens', 0) or 0
    in_efetivo = (in_tokens - cached) + cached * CACHE_DISCOUNT + cache_creation * 1.25
    custo_usd = (in_efetivo / 1_000_000) * PRECO_HAIKU_INPUT_PER_MTOK + \
                (out_tokens / 1_000_000) * PRECO_HAIKU_OUTPUT_PER_MTOK
    stats = {
        'tokens_input': in_tokens, 'tokens_output': out_tokens,
        'tokens_cached': cached, 'tokens_cache_creation': cache_creation,
        'custo_usd': round(custo_usd, 6),
        'descritivos_processados': len(descritivos),
        'resultados_validos': len(resultados),
    }
    return resultados, stats


def categorizar_transacoes_pendentes(limite: int = 1000, dry_run: bool = False):
    """Orquestra a categorização total das transações pendentes.

    Pendentes = categoria_id IS NULL OR categoria.nome == 'Outros'.

    Devolve relatório completo com custo total.
    """
    from .event_store import emit

    cats = Categoria.query.all()
    cat_outros_id = None
    for c in cats:
        if c.nome == 'Outros' and c.tipo == 'saida':
            cat_outros_id = c.id
            break

    pendentes_q = Transacao.query.filter(
        db.or_(
            Transacao.categoria_id.is_(None),
            Transacao.categoria_id == cat_outros_id if cat_outros_id else False,
        )
    )
    pendentes = pendentes_q.limit(limite).all()
    relatorio = {
        'total_pendentes': len(pendentes),
        'por_regra_local': 0,
        'por_keyword': 0,
        'por_claude': 0,
        'sem_classificacao': 0,
        'descritivos_unicos': 0,
        'batches_claude': 0,
        'custo_usd_total': 0.0,
        'custos_detalhe': [],
    }
    if not pendentes:
        return relatorio

    # Camada 1: regra local (cache RegraCategoria)
    para_keyword = []
    for t in pendentes:
        cat_id, origem = categorizar_via_regras(t.descricao)
        if cat_id:
            t.categoria_id = cat_id
            relatorio['por_regra_local'] += 1
        else:
            para_keyword.append(t)

    # Camada 2: keyword curado
    para_claude = []
    for t in para_keyword:
        cat_id = categorizar_via_keyword(t.descricao, cats)
        if cat_id and cat_id != cat_outros_id:
            t.categoria_id = cat_id
            aprender_regra(t.descricao, cat_id, origem='keyword', confianca=85)
            relatorio['por_keyword'] += 1
        else:
            para_claude.append(t)

    if not dry_run:
        db.session.commit()

    # Camada 3: Claude — agrupa por descritivo único
    descritivos_unicos = {}  # norm → descritivo original e lista de transacoes
    for t in para_claude:
        norm = normalizar_descritivo(t.descricao)
        if not norm:
            continue
        descritivos_unicos.setdefault(norm, {'original': t.descricao, 'trans': []})['trans'].append(t)
    relatorio['descritivos_unicos'] = len(descritivos_unicos)

    if descritivos_unicos and not dry_run:
        descritivos_lista = [v['original'] for v in descritivos_unicos.values()]
        for i in range(0, len(descritivos_lista), BATCH_SIZE):
            batch = descritivos_lista[i:i + BATCH_SIZE]
            resultados, stats = categorizar_batch_claude(batch, cats)
            relatorio['batches_claude'] += 1
            relatorio['custo_usd_total'] += stats.get('custo_usd', 0)
            relatorio['custos_detalhe'].append(stats)
            for desc, info in resultados.items():
                # aprender regra
                regra = aprender_regra(desc, info['categoria_id'], origem='claude', confianca=info['confianca'])
                # aplicar a todas as transacoes com este norm
                norm = normalizar_descritivo(desc)
                if norm in descritivos_unicos:
                    for t in descritivos_unicos[norm]['trans']:
                        t.categoria_id = info['categoria_id']
                        relatorio['por_claude'] += 1
            db.session.commit()
            time.sleep(0.3)  # gentle pacing

    relatorio['sem_classificacao'] = len(para_claude) - relatorio['por_claude']
    relatorio['custo_eur_estimado'] = round(relatorio['custo_usd_total'] * 0.92, 4)

    if not dry_run and (relatorio['por_regra_local'] + relatorio['por_keyword'] + relatorio['por_claude']) > 0:
        emit('categorizacao_aplicada', {
            'total': relatorio['por_regra_local'] + relatorio['por_keyword'] + relatorio['por_claude'],
            'por_regra_local': relatorio['por_regra_local'],
            'por_keyword': relatorio['por_keyword'],
            'por_claude': relatorio['por_claude'],
            'custo_usd': relatorio['custo_usd_total'],
            'descritivos_novos': len(descritivos_unicos),
        }, source='sistema')

    return relatorio
