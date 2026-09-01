"""Forecast do mês: burn rate, projecção, recorrências, calendário de débitos."""
from datetime import date, timedelta
from collections import defaultdict
from calendar import monthrange
from ..models import db, Transacao, FacturaCartao, Categoria
from .money import centimos_to_eur
from .periodo import ano_mes_to_dates, mes_financeiro_rotulo, mes_financeiro_anterior


def _is_saida(t, cat_ti_id, cat_creditos_id):
    if t.valor >= 0:
        return False
    if t.categoria_id in (cat_ti_id, cat_creditos_id):
        return False
    if t.estado_transferencia == 'pendente':
        return False
    return True


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def burn_rate_mes_actual():
    hoje = date.today()
    ano_mes_actual = mes_financeiro_rotulo(hoje)
    inicio, fim_total = ano_mes_to_dates(ano_mes_actual)
    dias_total = (fim_total - inicio).days
    dias_decorridos = (hoje - inicio).days + 1

    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')
    trans = Transacao.query.filter(
        Transacao.data >= inicio,
        Transacao.data <= hoje,
    ).all()
    gasto_cent = -sum(t.valor for t in trans if _is_saida(t, cat_ti, cat_creditos))
    entradas_cent = sum(
        t.valor for t in trans
        if t.valor > 0 and t.categoria_id != cat_ti and t.estado_transferencia != 'pendente'
    )

    ritmo_diario = gasto_cent / dias_decorridos if dias_decorridos > 0 else 0
    projeccao_cent = int(ritmo_diario * dias_total)

    # Mês financeiro anterior (mesmo período de dias)
    ano_mes_ant = mes_financeiro_anterior(ano_mes_actual)
    inicio_ant, fim_ant_total = ano_mes_to_dates(ano_mes_ant)
    dias_no_mes_ant = (fim_ant_total - inicio_ant).days
    ate_dia_ant = min(dias_decorridos, dias_no_mes_ant)
    fim_ant = inicio_ant + timedelta(days=ate_dia_ant)
    trans_ant = Transacao.query.filter(
        Transacao.data >= inicio_ant,
        Transacao.data < fim_ant,
    ).all()
    gasto_mes_ant_centena = -sum(t.valor for t in trans_ant if _is_saida(t, cat_ti, cat_creditos))

    diff_pct = ((gasto_cent - gasto_mes_ant_centena) / gasto_mes_ant_centena * 100) if gasto_mes_ant_centena > 0 else None

    return {
        'inicio_mes': inicio.isoformat(),
        'hoje': hoje.isoformat(),
        'dias_decorridos': dias_decorridos,
        'dias_total': dias_total,
        'dias_restantes': dias_total - dias_decorridos,
        'gasto_acumulado': centimos_to_eur(gasto_cent),
        'gasto_acumulado_centimos': gasto_cent,
        'ritmo_diario': centimos_to_eur(int(ritmo_diario)),
        'projeccao_fim_mes': centimos_to_eur(projeccao_cent),
        'projeccao_fim_mes_centimos': projeccao_cent,
        'entradas_acumuladas': centimos_to_eur(entradas_cent),
        'gasto_mesmo_periodo_mes_anterior': centimos_to_eur(gasto_mes_ant_centena),
        'variacao_pct_vs_mes_anterior': round(diff_pct, 1) if diff_pct is not None else None,
    }


def recorrencias_detectadas(meses: int = 6):
    """Detecta descritivos com cadência mensal estável.

    Heurística: descritivo aparece ≥3 vezes em meses distintos, valor varia ≤5%.
    """
    desde = date.today() - timedelta(days=meses * 31)
    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')
    trans = Transacao.query.filter(
        Transacao.data >= desde,
        Transacao.valor < 0,
        Transacao.categoria_id != cat_ti,
        Transacao.categoria_id != cat_creditos,
        db.or_(Transacao.estado_transferencia.is_(None), Transacao.estado_transferencia != 'pendente'),
    ).order_by(Transacao.data).all()

    # Normalizar descritivo simplificado para agregar variantes
    from .categorizador_ia import normalizar_descritivo
    grupos = defaultdict(list)
    for t in trans:
        norm = normalizar_descritivo(t.descricao)
        if not norm or len(norm) < 4:
            continue
        grupos[norm].append(t)

    recorrencias = []
    for norm, lista in grupos.items():
        if len(lista) < 3:
            continue
        # Distinct months
        meses_distintos = {(t.data.year, t.data.month) for t in lista}
        if len(meses_distintos) < 3:
            continue
        # Valor estável (±5%)
        valores = [-t.valor for t in lista]
        media = sum(valores) / len(valores)
        if media == 0:
            continue
        max_diff = max(abs(v - media) / media for v in valores)
        if max_diff > 0.20:  # tolerância 20% (factura de luz pode variar)
            continue
        # Dia típico
        dias = [t.data.day for t in lista]
        dia_medio = round(sum(dias) / len(dias))
        # Próxima ocorrência prevista (mês actual ou seguinte)
        hoje = date.today()
        proxima = date(hoje.year, hoje.month, min(dia_medio, monthrange(hoje.year, hoje.month)[1]))
        if proxima < hoje:
            mes_seg = hoje.month + 1 if hoje.month < 12 else 1
            ano_seg = hoje.year if hoje.month < 12 else hoje.year + 1
            proxima = date(ano_seg, mes_seg, min(dia_medio, monthrange(ano_seg, mes_seg)[1]))
        cat = lista[0].categoria
        recorrencias.append({
            'descritivo': lista[0].descricao,
            'norm': norm,
            'ocorrencias': len(lista),
            'meses_distintos': len(meses_distintos),
            'valor_medio': centimos_to_eur(int(media)),
            'valor_medio_centimos': int(media),
            'dia_tipico': dia_medio,
            'proxima_ocorrencia': proxima.isoformat(),
            'categoria_id': lista[0].categoria_id,
            'categoria_nome': cat.nome if cat else None,
            'categoria_fixa': bool(cat.fixa) if cat else False,
            'ultimo_movimento': max(t.data for t in lista).isoformat(),
        })
    recorrencias.sort(key=lambda r: -r['valor_medio_centimos'])
    return recorrencias


def calendario_debitos_proximos(dias: int = 30):
    """Próximos débitos: facturas pendentes + recorrências projectadas."""
    hoje = date.today()
    fim = hoje + timedelta(days=dias)
    eventos = []

    for f in FacturaCartao.query.filter(
        FacturaCartao.estado == 'fechada',
        FacturaCartao.data_debito >= hoje,
        FacturaCartao.data_debito <= fim,
    ).all():
        eventos.append({
            'tipo': 'factura_cartao',
            'data': f.data_debito.isoformat(),
            'descricao': f'Factura {f.cartao}',
            'valor': centimos_to_eur(f.valor_centimos),
            'valor_centimos': f.valor_centimos,
            'origem': 'santander',
        })

    for r in recorrencias_detectadas(meses=6):
        proxima = date.fromisoformat(r['proxima_ocorrencia'])
        if hoje <= proxima <= fim:
            eventos.append({
                'tipo': 'recorrencia',
                'data': r['proxima_ocorrencia'],
                'descricao': r['descritivo'],
                'valor': r['valor_medio'],
                'valor_centimos': r['valor_medio_centimos'],
                'categoria_nome': r['categoria_nome'],
                'fixa': r['categoria_fixa'],
            })

    eventos.sort(key=lambda e: e['data'])
    total_cent = sum(e['valor_centimos'] for e in eventos)
    return {
        'desde': hoje.isoformat(),
        'ate': fim.isoformat(),
        'total': centimos_to_eur(total_cent),
        'total_centimos': total_cent,
        'eventos': eventos,
    }
