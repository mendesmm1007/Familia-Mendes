"""Agrupamentos alternativos da lista de transacções para vistas de power-user."""
from datetime import date
from collections import defaultdict
from ..models import Transacao, Categoria
from .money import centimos_to_eur
from .categorizador_ia import normalizar_descritivo


def _ano_mes_to_dates(ano_mes):
    if not ano_mes:
        return None, None
    ano, mes = map(int, ano_mes.split('-'))
    inicio = date(ano, mes, 1)
    fim = date(ano + 1, 1, 1) if mes == 12 else date(ano, mes + 1, 1)
    return inicio, fim


def _filtrar(query, ano_mes, tipo):
    inicio, fim = _ano_mes_to_dates(ano_mes)
    if inicio:
        query = query.filter(Transacao.data >= inicio, Transacao.data < fim)
    if tipo == 'entrada':
        query = query.filter(Transacao.valor > 0)
    elif tipo == 'saida':
        query = query.filter(Transacao.valor < 0)
    return query


def por_comerciante(ano_mes: str = None, tipo: str = 'saida', limite: int = 50):
    """Agrupa transacções por descritivo normalizado (comerciante)."""
    q = _filtrar(Transacao.query, ano_mes, tipo)
    trans = q.all()
    grupos = defaultdict(lambda: {'valor_centimos': 0, 'transacoes': [], 'descritivos': set()})
    for t in trans:
        norm = normalizar_descritivo(t.descricao)
        if not norm:
            continue
        g = grupos[norm]
        g['valor_centimos'] += -t.valor if t.valor < 0 else t.valor
        g['transacoes'].append(t.id)
        g['descritivos'].add(t.descricao)

    resultado = []
    for norm, g in grupos.items():
        n = len(g['transacoes'])
        resultado.append({
            'comerciante': sorted(g['descritivos'], key=len)[0],  # mais curto representativo
            'norm': norm,
            'ocorrencias': n,
            'valor_total': centimos_to_eur(g['valor_centimos']),
            'valor_medio': centimos_to_eur(g['valor_centimos'] // n if n else 0),
            'descritivos': list(g['descritivos']),
        })
    resultado.sort(key=lambda x: -x['valor_total'])
    return resultado[:limite]


def por_categoria(ano_mes: str = None, tipo: str = 'saida', limite: int = 30):
    """Agrupa transacções por categoria (usado na vista 'Por Categoria' para
    entradas, e como base rápida de reclassificação — inclui 'Sem categoria')."""
    q = _filtrar(Transacao.query, ano_mes, tipo)
    trans = q.all()
    cats = {c.id: c for c in Categoria.query.all()}
    grupos = defaultdict(lambda: {'valor_centimos': 0, 'ids': [], 'comerciantes': defaultdict(int)})
    for t in trans:
        g = grupos[t.categoria_id]
        v = -t.valor if t.valor < 0 else t.valor
        g['valor_centimos'] += v
        g['ids'].append(t.id)
        g['comerciantes'][normalizar_descritivo(t.descricao)] += v

    resultado = []
    for cat_id, g in grupos.items():
        cat = cats.get(cat_id)
        top = sorted(g['comerciantes'].items(), key=lambda x: -x[1])[:3]
        resultado.append({
            'categoria_id': cat_id,
            'categoria_nome': cat.nome if cat else 'Sem categoria',
            'categoria_icone': cat.icone if cat else '❓',
            'categoria_cor': cat.cor if cat else '#64748b',
            'total': centimos_to_eur(g['valor_centimos']),
            'ocorrencias': len(g['ids']),
            'top_comerciantes': [
                {'comerciante': k.title()[:35] if k else '(sem nome)', 'valor': centimos_to_eur(v)}
                for k, v in top
            ],
        })
    resultado.sort(key=lambda x: -x['total'])
    return resultado[:limite]


def por_dia_semana(ano_mes: str = None, tipo: str = 'saida'):
    """Distribuição de saídas por dia da semana (0=Mon, 6=Sun)."""
    q = _filtrar(Transacao.query, ano_mes, tipo)
    trans = q.all()
    dias = defaultdict(lambda: {'valor_centimos': 0, 'transacoes': 0})
    for t in trans:
        v = -t.valor if t.valor < 0 else t.valor
        d = t.data.weekday()
        dias[d]['valor_centimos'] += v
        dias[d]['transacoes'] += 1
    nomes = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
    return [{
        'dia': nomes[i],
        'idx': i,
        'valor': centimos_to_eur(dias[i]['valor_centimos']),
        'transacoes': dias[i]['transacoes'],
    } for i in range(7)]


def por_forma_pagamento(ano_mes: str = None, tipo: str = 'saida'):
    """Inferir forma de pagamento a partir do descritivo + conta.
    Heurística: keywords no descritivo → categoria de pagamento.
    """
    HEURISTICAS = [
        ('mbway', 'MB Way'),
        ('compra ', 'Cartão débito (POS)'),
        ('lev ', 'ATM'),
        ('levantamento', 'ATM'),
        ('trf ', 'Transferência'),
        ('transf', 'Transferência'),
        ('débito direto', 'Débito Directo'),
        ('debito direto', 'Débito Directo'),
        ('dd sepa', 'Débito Directo'),
        ('pag servicos', 'Multibanco'),
        ('pag estado', 'Multibanco'),
        ('pag.cta.cart', 'Pagamento Cartão CC'),
        ('comissao', 'Comissão'),
        ('imp.selo', 'Imposto Selo'),
    ]
    q = _filtrar(Transacao.query, ano_mes, tipo)
    trans = q.all()
    grupos = defaultdict(lambda: {'valor_centimos': 0, 'transacoes': 0})
    for t in trans:
        d = (t.descricao or '').lower()
        forma = 'Outro'
        for k, nome in HEURISTICAS:
            if k in d:
                forma = nome
                break
        grupos[forma]['valor_centimos'] += -t.valor if t.valor < 0 else t.valor
        grupos[forma]['transacoes'] += 1
    return [{
        'forma': k,
        'valor': centimos_to_eur(v['valor_centimos']),
        'transacoes': v['transacoes'],
    } for k, v in sorted(grupos.items(), key=lambda x: -x[1]['valor_centimos'])]


def por_categoria_drilldown(categoria_id: int, ano_mes: str = None):
    """Detalhe de uma categoria — transacções + evolução temporal 12M."""
    cat = Categoria.query.get(categoria_id)
    if not cat:
        return None
    inicio, fim = _ano_mes_to_dates(ano_mes)
    q = Transacao.query.filter_by(categoria_id=categoria_id)
    if inicio:
        q = q.filter(Transacao.data >= inicio, Transacao.data < fim)
    trans = q.order_by(Transacao.data.desc()).all()

    # Evolução 12 meses
    evolucao = defaultdict(int)
    desde = date.today()
    for _ in range(12):
        m = desde.month - 1 if desde.month > 1 else 12
        a = desde.year if desde.month > 1 else desde.year - 1
        desde = date(a, m, 1)
    for t in Transacao.query.filter(
        Transacao.categoria_id == categoria_id,
        Transacao.data >= desde,
    ).all():
        ym = f'{t.data.year}-{t.data.month:02d}'
        evolucao[ym] += -t.valor if t.valor < 0 else t.valor

    # Top comerciantes da categoria
    grupos = defaultdict(int)
    for t in trans:
        norm = normalizar_descritivo(t.descricao)
        grupos[norm] += -t.valor if t.valor < 0 else t.valor
    top_comerciantes = sorted(
        [{'comerciante': k, 'valor': centimos_to_eur(v), 'centimos': v} for k, v in grupos.items()],
        key=lambda x: -x['centimos'],
    )[:10]

    return {
        'categoria': cat.to_dict(),
        'transacoes': [t.to_dict() for t in trans[:200]],
        'total_periodo': centimos_to_eur(sum(-t.valor if t.valor < 0 else t.valor for t in trans)),
        'evolucao_12m': sorted([{'mes': k, 'valor': centimos_to_eur(v)} for k, v in evolucao.items()],
                               key=lambda x: x['mes']),
        'top_comerciantes': top_comerciantes,
    }
