"""Savings rate: % de rendimento poupado num período."""
from datetime import date
from ..models import Transacao, Categoria
from .money import centimos_to_eur
from .cartoes import CONTAS_CARTAO
from .periodo import ano_mes_to_dates as _ano_mes_to_dates, mes_financeiro_rotulo


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def _calcular_para_periodo(inicio, fim):
    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')
    cat_reemb = _id_cat('Reembolsos')
    trans = Transacao.query.filter(
        Transacao.data >= inicio, Transacao.data < fim,
    ).all()
    entradas = sum(
        t.valor for t in trans
        if t.valor > 0 and t.categoria_id != cat_ti and t.estado_transferencia != 'pendente'
        and (t.conta not in CONTAS_CARTAO or t.categoria_id == cat_reemb)
    )
    saidas = -sum(
        t.valor for t in trans
        if t.valor < 0 and t.categoria_id not in (cat_ti, cat_creditos) and t.estado_transferencia != 'pendente'
    )
    poupanca = entradas - saidas
    taxa = (poupanca / entradas * 100) if entradas > 0 else None
    return {
        'entradas_centimos': entradas,
        'saidas_centimos': saidas,
        'poupanca_centimos': poupanca,
        'entradas': centimos_to_eur(entradas),
        'saidas': centimos_to_eur(saidas),
        'poupanca': centimos_to_eur(poupanca),
        'taxa': round(taxa, 1) if taxa is not None else None,
    }


def savings_rate(ano_mes: str = None):
    if not ano_mes:
        ano_mes = mes_financeiro_rotulo(date.today())
    inicio, fim = _ano_mes_to_dates(ano_mes)
    actual = _calcular_para_periodo(inicio, fim)

    # Comparativos: média 3M e 12M (excluindo o mês actual)
    def media_n_meses(n):
        ano, mes = map(int, ano_mes.split('-'))
        taxas, totais_e, totais_s = [], 0, 0
        for i in range(1, n + 1):
            m = mes - i
            a = ano
            while m <= 0:
                m += 12
                a -= 1
            k = f'{a}-{m:02d}'
            ini, f = _ano_mes_to_dates(k)
            res = _calcular_para_periodo(ini, f)
            if res['taxa'] is not None:
                taxas.append(res['taxa'])
            totais_e += res['entradas_centimos']
            totais_s += res['saidas_centimos']
        return {
            'taxa_media': round(sum(taxas) / len(taxas), 1) if taxas else None,
            'meses_com_dados': len(taxas),
            'entradas_total': centimos_to_eur(totais_e),
            'saidas_total': centimos_to_eur(totais_s),
        }

    return {
        'ano_mes': ano_mes,
        **actual,
        'media_3m': media_n_meses(3),
        'media_12m': media_n_meses(12),
    }


def savings_rate_serie(meses: int = 12):
    """Série temporal para sparkline."""
    ano_mes_actual = mes_financeiro_rotulo(date.today())
    ano, mes = map(int, ano_mes_actual.split('-'))
    serie = []
    for i in range(meses - 1, -1, -1):
        m = mes - i
        a = ano
        while m <= 0:
            m += 12
            a -= 1
        k = f'{a}-{m:02d}'
        ini, fim = _ano_mes_to_dates(k)
        r = _calcular_para_periodo(ini, fim)
        serie.append({'ano_mes': k, 'taxa': r['taxa'], 'entradas': r['entradas'], 'poupanca': r['poupanca']})
    return serie
