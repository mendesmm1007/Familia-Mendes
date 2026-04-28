"""Audit de subscrições activas + alerta de "esquecidas"."""
from datetime import date, timedelta
from .forecast import recorrencias_detectadas
from .money import centimos_to_eur


def subscricoes_activas():
    """Subscrições com pelo menos um movimento nos últimos 60 dias."""
    hoje = date.today()
    rec = recorrencias_detectadas(meses=12)
    activas = []
    total_mensal = 0
    for r in rec:
        ult = date.fromisoformat(r['ultimo_movimento'])
        if (hoje - ult).days > 60:
            continue
        # Foco em "subscrições" típicas: categoria Subscrições, Telecom, Lazer (Netflix etc), valor < 100€
        if r['valor_medio_centimos'] > 10000:
            continue
        cat_nome = r.get('categoria_nome', '')
        if cat_nome not in ('Subscrições', 'Telecomunicações', 'Lazer', None) and not r.get('categoria_fixa'):
            continue
        activas.append(r)
        total_mensal += r['valor_medio_centimos']
    activas.sort(key=lambda r: -r['valor_medio_centimos'])
    return {
        'total_subscricoes': len(activas),
        'custo_mensal_estimado': centimos_to_eur(total_mensal),
        'custo_anual_estimado': centimos_to_eur(total_mensal * 12),
        'lista': activas,
    }


def subscricoes_esquecidas(meses_inactividade: int = 3):
    """Recorrências que pararam mas tinham padrão estável — verificar se ainda estás a pagar."""
    hoje = date.today()
    rec = recorrencias_detectadas(meses=12)
    esquecidas = []
    for r in rec:
        ult = date.fromisoformat(r['ultimo_movimento'])
        dias_sem_movimento = (hoje - ult).days
        if dias_sem_movimento >= meses_inactividade * 30:
            esquecidas.append({**r, 'dias_sem_movimento': dias_sem_movimento})
    return esquecidas
