"""Detecção de anomalias estatísticas: gasto do mês actual numa categoria
significativamente acima da média histórica (z-score)."""
from datetime import date
from collections import defaultdict
from ..models import Transacao, Categoria
from .money import centimos_to_eur
from .periodo import ano_mes_to_dates, mes_financeiro_rotulo, mes_financeiro_anterior


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def anomalias_por_categoria(meses: int = 6, z_threshold: float = 2.0):
    """Compara o gasto do mês actual com média móvel dos `meses` anteriores
    (excluindo o mês actual) por categoria.

    Retorna apenas categorias cujo gasto actual > μ + z*σ E > €30 absoluto.
    """
    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')

    # Gastos por (categoria, mês financeiro)
    ano_mes_actual = mes_financeiro_rotulo(date.today())
    mes_cursor = ano_mes_actual
    for _ in range(meses):
        mes_cursor = mes_financeiro_anterior(mes_cursor)
    desde, _ = ano_mes_to_dates(mes_cursor)

    trans = Transacao.query.filter(
        Transacao.data >= desde,
        Transacao.valor < 0,
    ).all()
    gastos = defaultdict(lambda: defaultdict(int))  # cat_id → ano_mes → cêntimos
    for t in trans:
        if t.categoria_id in (cat_ti, cat_creditos, None):
            continue
        if t.estado_transferencia == 'pendente':
            continue
        ym = mes_financeiro_rotulo(t.data)
        gastos[t.categoria_id][ym] += -t.valor

    anomalias = []
    cats_dict = {c.id: c for c in Categoria.query.all()}
    for cat_id, por_mes in gastos.items():
        actual = por_mes.get(ano_mes_actual, 0)
        historico = [v for k, v in por_mes.items() if k != ano_mes_actual]
        if len(historico) < 3 or actual < 3000:  # < €30 não vale a pena
            continue
        media = sum(historico) / len(historico)
        var = sum((v - media) ** 2 for v in historico) / len(historico)
        sigma = var ** 0.5
        if sigma == 0:
            continue
        z = (actual - media) / sigma
        if z >= z_threshold and actual > media:
            cat = cats_dict.get(cat_id)
            anomalias.append({
                'categoria_id': cat_id,
                'categoria_nome': cat.nome if cat else '?',
                'categoria_cor': cat.cor if cat else '#94a3b8',
                'gasto_actual': centimos_to_eur(actual),
                'media': centimos_to_eur(int(media)),
                'desvio': centimos_to_eur(int(sigma)),
                'z_score': round(z, 2),
                'severidade': 'alta' if z >= 3 else 'media',
                'delta_eur': centimos_to_eur(actual - int(media)),
            })
    anomalias.sort(key=lambda a: -a['z_score'])
    return anomalias
