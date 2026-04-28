"""Latte Factor automatizado: detecta micro-compras recorrentes e calcula
o impacto cumulativo a longo prazo (juros compostos)."""
from datetime import date, timedelta
from collections import defaultdict
from ..models import Transacao
from .money import centimos_to_eur
from .categorizador_ia import normalizar_descritivo


def latte_factor_detectado(meses: int = 6, valor_max_centimos: int = 1500, freq_min: int = 8):
    """Encontra padrões de micro-compras frequentes (<€15) com cadência elevada.

    Calcula impacto: extrapolação anual + projecção 30Y a 7%/ano (regra histórica equity real).
    """
    hoje = date.today()
    desde = hoje - timedelta(days=meses * 31)

    trans = Transacao.query.filter(
        Transacao.data >= desde,
        Transacao.valor < 0,
        Transacao.valor >= -valor_max_centimos,
    ).all()

    # Agrupar por descritivo normalizado (mesma loja/comerciante)
    grupos = defaultdict(list)
    for t in trans:
        norm = normalizar_descritivo(t.descricao)
        if not norm or len(norm) < 3:
            continue
        grupos[norm].append(t)

    factors = []
    for norm, lista in grupos.items():
        if len(lista) < freq_min:
            continue
        total_cent = -sum(t.valor for t in lista)
        if total_cent == 0:
            continue
        valor_medio = total_cent / len(lista)
        # Cadência: dias / total para ter ritmo médio
        spread_dias = max(1, (max(t.data for t in lista) - min(t.data for t in lista)).days)
        ocorrencias_por_mes = len(lista) / max(1, spread_dias / 30)
        custo_mensal_cent = valor_medio * ocorrencias_por_mes
        custo_anual_cent = custo_mensal_cent * 12

        # Projecção 30 anos a 7% real composto + reforço mensal igual ao gasto
        # FV de annuity: PMT × ((1+r)^n − 1) / r , r=0.07/12, n=360
        r = 0.07 / 12
        n = 30 * 12
        fv_cent = custo_mensal_cent * (((1 + r) ** n - 1) / r)

        # Projecções 10/20/30
        def fv(anos):
            n_ = anos * 12
            return custo_mensal_cent * (((1 + r) ** n_ - 1) / r)

        factors.append({
            'descritivo': lista[0].descricao,
            'norm': norm,
            'ocorrencias': len(lista),
            'spread_dias': spread_dias,
            'valor_medio': centimos_to_eur(int(valor_medio)),
            'total_periodo': centimos_to_eur(total_cent),
            'custo_mensal': centimos_to_eur(int(custo_mensal_cent)),
            'custo_anual': centimos_to_eur(int(custo_anual_cent)),
            'projeccao_10y': centimos_to_eur(int(fv(10))),
            'projeccao_20y': centimos_to_eur(int(fv(20))),
            'projeccao_30y': centimos_to_eur(int(fv_cent)),
            'categoria_nome': lista[0].categoria.nome if lista[0].categoria else None,
        })

    factors.sort(key=lambda f: -f['projeccao_30y'])
    total_30y = sum(f['projeccao_30y'] for f in factors)
    return {
        'meses_analisados': meses,
        'total_factors': len(factors),
        'impacto_total_30y': total_30y,
        'lista': factors[:15],
        'modelo': '7%/ano real composto durante 30 anos (média MSCI World histórica)',
    }
