"""Narrativa mensal gerada pela Claude — texto accionável de 4-5 frases.

Cache em DB por ano_mes; só re-gera se o contexto (gastos por categoria) mudar.
"""
import json
import hashlib
from datetime import datetime, date
from ..models import db, NarrativaMensal
from ..config import Config
from .maslow import piramide_maslow
from .savings_rate import savings_rate
from .latte_factor import latte_factor_detectado
from .anomalias import anomalias_por_categoria
from .subscricoes import subscricoes_activas
from .periodo import mes_financeiro_rotulo

MODEL_NARRATIVA = 'claude-haiku-4-5-20251001'


def _construir_contexto(ano_mes: str):
    """Recolhe métricas para o LLM contar a história."""
    pir = piramide_maslow(ano_mes)
    sr = savings_rate(ano_mes)
    lf = latte_factor_detectado(meses=3)
    anom = anomalias_por_categoria(meses=6)
    subs = subscricoes_activas()

    contexto = {
        'mes': ano_mes,
        'entradas': pir['entradas'],
        'saidas': pir['saidas'],
        'savings_rate_actual': sr['taxa'],
        'savings_rate_media_3m': sr['media_3m']['taxa_media'],
        'savings_rate_media_12m': sr['media_12m']['taxa_media'],
        'racio_hedonico_utilitario': pir['racio_hu']['racio_pct'],
        'estado_hu': pir['racio_hu']['estado'],
        'saude_piramide': pir['saude'],
        'top_camadas': [
            {'nome': c['nome'], 'pct_saidas': c['pct_saidas'], 'valor': c['valor']}
            for c in pir['camadas'] if c['centimos'] > 0
        ],
        'top_categorias': [
            {'nome': cat['nome'], 'valor': cat['valor']}
            for c in pir['camadas'] for cat in c['top_categorias']
        ][:10],
        'anomalias': [
            {'categoria': a['categoria_nome'], 'gasto': a['gasto_actual'],
             'media': a['media'], 'z_score': a['z_score']}
            for a in anom[:5]
        ],
        'latte_factor_top3': [
            {'descritivo': f['descritivo'][:50], 'ocorrencias': f['ocorrencias'],
             'mensal': f['custo_mensal'], 'projeccao_30y': f['projeccao_30y']}
            for f in lf['lista'][:3]
        ],
        'subscricoes': {
            'total': subs['total_subscricoes'],
            'mensal': subs['custo_mensal_estimado'],
        },
    }
    return contexto


def _hash_contexto(contexto):
    s = json.dumps(contexto, sort_keys=True, default=str)
    return hashlib.sha256(s.encode()).hexdigest()


def gerar_narrativa(ano_mes: str = None, forcar: bool = False):
    """Gera (ou devolve do cache) a narrativa mensal."""
    if not ano_mes:
        ano_mes = mes_financeiro_rotulo(date.today())

    contexto = _construir_contexto(ano_mes)
    h = _hash_contexto(contexto)

    if not forcar:
        existente = NarrativaMensal.query.filter_by(ano_mes=ano_mes).first()
        if existente and existente.contexto_hash == h:
            return {'texto': existente.texto, 'cached': True, 'modelo': existente.modelo,
                    'gerada_em': existente.gerada_em.isoformat() if existente.gerada_em else None}

    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {'erro': 'ANTHROPIC_API_KEY não configurada', 'texto': None}

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)

    system = """És um gestor profissional de finanças pessoais. Recebes métricas reais de um utilizador e
escreves uma narrativa accionável de 4-6 frases sobre o mês dele em PT-PT.

Estilo:
- Tom directo, profissional, sem rodeios.
- SEM emojis, sem traços longos, sem "Claro!" ou "Otima pergunta".
- Aponta padrões concretos (números) e UMA alavanca clara para melhoria.
- Compara com a média histórica quando relevante.
- Se o estado da pirâmide for 'precario' ou 'sangrante', sê mais firme.
- Se houver Latte Factor relevante, menciona-o.
- Se houver anomalia grave, sinaliza."""

    user = f"""Métricas do mês {ano_mes}:

```json
{json.dumps(contexto, indent=2, ensure_ascii=False, default=str)}
```

Escreve a narrativa accionável (4-6 frases, PT-PT)."""

    try:
        response = client.messages.create(
            model=MODEL_NARRATIVA,
            max_tokens=400,
            system=[{'type': 'text', 'text': system, 'cache_control': {'type': 'ephemeral'}}],
            messages=[{'role': 'user', 'content': user}],
        )
        texto = response.content[0].text.strip()
        usage = response.usage
        custo = ((usage.input_tokens / 1_000_000) * 1.0 +
                 (usage.output_tokens / 1_000_000) * 5.0)
    except Exception as e:
        return {'erro': str(e), 'texto': None}

    # Persistir
    existente = NarrativaMensal.query.filter_by(ano_mes=ano_mes).first()
    if existente:
        existente.texto = texto
        existente.modelo = MODEL_NARRATIVA
        existente.custo_usd = custo
        existente.contexto_hash = h
        existente.gerada_em = datetime.utcnow()
    else:
        n = NarrativaMensal(
            ano_mes=ano_mes, texto=texto, modelo=MODEL_NARRATIVA,
            custo_usd=custo, contexto_hash=h,
        )
        db.session.add(n)
    db.session.commit()

    return {'texto': texto, 'cached': False, 'modelo': MODEL_NARRATIVA,
            'custo_usd': round(custo, 6), 'gerada_em': datetime.utcnow().isoformat()}
