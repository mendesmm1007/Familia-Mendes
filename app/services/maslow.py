"""Pirâmide de Maslow Financeira + Rácio Hedónico/Utilitário."""
from datetime import date
from collections import defaultdict
from ..models import db, Categoria, Transacao
from .money import centimos_to_eur
from .cartoes import CONTAS_CARTAO
from .periodo import ano_mes_to_dates as _ano_mes_to_dates, mes_financeiro_rotulo


CAMADAS_NOMES = {
    1: 'Sobrevivência',
    2: 'Dignidade',
    3: 'Discricionário hedónico',
    4: 'Investimento futuro',
    5: 'Dívida (custo)',
}
CAMADAS_CORES = {
    1: '#dc2626',
    2: '#f59e0b',
    3: '#fbbf24',
    4: '#10b981',
    5: '#7c3aed',
}


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def piramide_maslow(ano_mes: str = None):
    """Calcula distribuição de gastos do mês pelas 5 camadas + investimento via Transferências Internas."""
    if not ano_mes:
        ano_mes = mes_financeiro_rotulo(date.today())
    inicio, fim = _ano_mes_to_dates(ano_mes)

    cats = {c.id: c for c in Categoria.query.all()}
    cat_ti = _id_cat('Transferências Internas')
    cat_cred = _id_cat('Créditos')
    cat_reemb = _id_cat('Reembolsos')

    # Investimento futuro = transferências internas para corretora (Trade Republic, XTB)
    # Saídas = Σ valor < 0 ; entradas = Σ valor > 0
    trans = Transacao.query.filter(
        Transacao.data >= inicio, Transacao.data < fim,
    ).all()

    entradas_total_cent = sum(
        t.valor for t in trans
        if t.valor > 0 and t.categoria_id != cat_ti and t.estado_transferencia != 'pendente'
        and (t.conta not in CONTAS_CARTAO or t.categoria_id == cat_reemb)
    )

    # Distribuição por camada (em valor absoluto de gastos)
    por_camada = defaultdict(lambda: {'centimos': 0, 'transacoes': 0, 'categorias': defaultdict(int)})
    saidas_total_cent = 0
    for t in trans:
        if t.valor >= 0:
            continue
        if t.estado_transferencia == 'pendente':
            continue  # transferência entre contas próprias por confirmar — não é gasto real
        cat = cats.get(t.categoria_id)
        if not cat:
            continue
        if cat.id in (cat_ti, cat_cred):
            continue  # TI tratado separado; pagamento de cartao: as compras ja contam
        camada = cat.camada_maslow or 3
        valor_abs = -t.valor
        por_camada[camada]['centimos'] += valor_abs
        por_camada[camada]['transacoes'] += 1
        por_camada[camada]['categorias'][cat.nome] += valor_abs
        saidas_total_cent += valor_abs

    # Investimento futuro: transferências internas saída para destinos investimento
    investimento_cent = 0
    for t in trans:
        if t.categoria_id == cat_ti and t.valor < 0:
            desc_lower = (t.descricao or '').lower()
            if any(k in desc_lower for k in ('trade republic', 'xtb', 'corretora', 'invest')):
                investimento_cent += -t.valor
    if investimento_cent > 0:
        por_camada[4]['centimos'] += investimento_cent
        por_camada[4]['categorias']['Investimento (transferência)'] += investimento_cent

    # Rácio H/U sobre gastos totais (camadas 1-3, exclui 4 e 5)
    hedonico_cent = 0
    utilitario_cent = 0
    for camada in (1, 2, 3):
        for nome_cat, val in por_camada[camada]['categorias'].items():
            cat = next((c for c in cats.values() if c.nome == nome_cat), None)
            peso = cat.peso_hedonico if cat else 0.5
            hedonico_cent += val * peso
            utilitario_cent += val * (1 - peso)
    racio_hu = (hedonico_cent / utilitario_cent * 100) if utilitario_cent > 0 else None

    # Compor resultado para a UI
    camadas_lista = []
    for c in (1, 2, 3, 4, 5):
        det = por_camada[c]
        cents = det['centimos']
        pct_saidas = (cents / saidas_total_cent * 100) if saidas_total_cent > 0 else 0
        pct_rendimento = (cents / entradas_total_cent * 100) if entradas_total_cent > 0 else None
        top_categorias = sorted(
            [{'nome': k, 'valor': centimos_to_eur(v), 'centimos': v} for k, v in det['categorias'].items()],
            key=lambda x: -x['centimos'],
        )[:5]
        camadas_lista.append({
            'camada': c,
            'nome': CAMADAS_NOMES[c],
            'cor': CAMADAS_CORES[c],
            'valor': centimos_to_eur(cents),
            'centimos': cents,
            'transacoes': det['transacoes'],
            'pct_saidas': round(pct_saidas, 1),
            'pct_rendimento': round(pct_rendimento, 1) if pct_rendimento is not None else None,
            'top_categorias': top_categorias,
        })

    # Diagnóstico textual
    pct1 = camadas_lista[0]['pct_saidas']
    pct4 = camadas_lista[3]['pct_saidas']
    pct5 = camadas_lista[4]['pct_saidas']
    if pct1 > 70:
        saude = 'precario'
        msg = f'{pct1:.0f}% das saídas vão para Sobrevivência. Modo precário.'
    elif pct4 < 5:
        saude = 'frágil'
        msg = 'Pouco investimento futuro — base de poupança fina.'
    elif pct5 > 8:
        saude = 'sangrante'
        msg = f'{pct5:.0f}% em Dívida — o "imposto da pobreza" está caro.'
    elif pct4 >= 20:
        saude = 'construtor'
        msg = f'{pct4:.0f}% para Investimento futuro — estás a construir.'
    else:
        saude = 'estavel'
        msg = 'Distribuição equilibrada.'

    return {
        'ano_mes': ano_mes,
        'entradas': centimos_to_eur(entradas_total_cent),
        'saidas': centimos_to_eur(saidas_total_cent),
        'saidas_centimos': saidas_total_cent,
        'camadas': camadas_lista,
        'racio_hu': {
            'hedonico': centimos_to_eur(int(hedonico_cent)),
            'utilitario': centimos_to_eur(int(utilitario_cent)),
            'racio_pct': round(racio_hu, 1) if racio_hu is not None else None,
            'estado': _classifica_hu(racio_hu),
            'referencia': '15-25% (classe média PT equilibrada)',
        },
        'saude': saude,
        'mensagem': msg,
    }


def _classifica_hu(racio_pct):
    if racio_pct is None:
        return 'sem_dados'
    if racio_pct < 10:
        return 'austero'
    if racio_pct <= 25:
        return 'equilibrado'
    if racio_pct <= 35:
        return 'gastador'
    return 'desequilibrado'
