"""Orçamentos mensais por categoria. Semáforo verde/amarelo/vermelho."""
from datetime import date
from collections import defaultdict
from sqlalchemy import extract
from ..models import db, Categoria, Transacao, OrcamentoCategoria
from .money import centimos_to_eur, eur_to_centimos


def _ano_mes_to_dates(ano_mes: str):
    ano, mes = ano_mes.split('-')
    inicio = date(int(ano), int(mes), 1)
    if int(mes) == 12:
        fim = date(int(ano) + 1, 1, 1)
    else:
        fim = date(int(ano), int(mes) + 1, 1)
    return inicio, fim


def _estado_semaforo(pct):
    if pct < 70:
        return 'verde'
    if pct <= 100:
        return 'amarelo'
    return 'vermelho'


def consumo_categoria_mes(ano_mes: str, categoria_id: int):
    inicio, fim = _ano_mes_to_dates(ano_mes)
    gasto = db.session.query(db.func.sum(Transacao.valor)).filter(
        Transacao.categoria_id == categoria_id,
        Transacao.data >= inicio,
        Transacao.data < fim,
        Transacao.valor < 0,
    ).scalar() or 0
    gasto_cent = -gasto  # módulo das saídas
    orc = OrcamentoCategoria.query.filter_by(ano_mes=ano_mes, categoria_id=categoria_id).first()
    limite_cent = orc.limite_centimos if orc else 0
    pct = round((gasto_cent / limite_cent) * 100, 1) if limite_cent > 0 else None
    return {
        'gasto': centimos_to_eur(gasto_cent),
        'gasto_centimos': gasto_cent,
        'limite': centimos_to_eur(limite_cent),
        'limite_centimos': limite_cent,
        'pct': pct,
        'estado': _estado_semaforo(pct) if pct is not None else 'sem_orcamento',
    }


def consumo_mes_completo(ano_mes: str):
    """Lista todas as categorias com gastos no mês + os respectivos orçamentos.
    Inclui categorias só com orçamento e gasto zero."""
    inicio, fim = _ano_mes_to_dates(ano_mes)
    cats = Categoria.query.filter_by(tipo='saida').all()

    # Gastos por categoria
    gastos = dict(db.session.query(
        Transacao.categoria_id,
        db.func.sum(Transacao.valor),
    ).filter(
        Transacao.data >= inicio,
        Transacao.data < fim,
        Transacao.valor < 0,
    ).group_by(Transacao.categoria_id).all())

    # Orçamentos do mês
    orcs = {o.categoria_id: o.limite_centimos
            for o in OrcamentoCategoria.query.filter_by(ano_mes=ano_mes).all()}

    resultado = []
    for c in cats:
        gasto_cent = -(gastos.get(c.id) or 0)
        limite_cent = orcs.get(c.id, 0)
        if gasto_cent == 0 and limite_cent == 0:
            continue
        pct = round((gasto_cent / limite_cent) * 100, 1) if limite_cent > 0 else None
        resultado.append({
            'categoria_id': c.id,
            'categoria_nome': c.nome,
            'categoria_cor': c.cor,
            'categoria_icone': c.icone,
            'fixa': bool(c.fixa),
            'gasto': centimos_to_eur(gasto_cent),
            'gasto_centimos': gasto_cent,
            'limite': centimos_to_eur(limite_cent),
            'limite_centimos': limite_cent,
            'pct': pct,
            'estado': _estado_semaforo(pct) if pct is not None else 'sem_orcamento',
        })
    # Ordenar por pct (mais críticos primeiro), depois sem orçamento por gasto
    resultado.sort(key=lambda x: (x['estado'] == 'sem_orcamento', -(x['pct'] or 0), -x['gasto']))
    total_orc = sum(r['limite_centimos'] for r in resultado)
    total_gasto = sum(r['gasto_centimos'] for r in resultado)
    return {
        'ano_mes': ano_mes,
        'categorias': resultado,
        'total_orcado': centimos_to_eur(total_orc),
        'total_gasto': centimos_to_eur(total_gasto),
        'pct_total': round((total_gasto / total_orc) * 100, 1) if total_orc > 0 else None,
    }


def definir_orcamento(ano_mes: str, categoria_id: int, limite_eur: float):
    from datetime import datetime
    cent = eur_to_centimos(limite_eur)
    orc = OrcamentoCategoria.query.filter_by(ano_mes=ano_mes, categoria_id=categoria_id).first()
    if orc:
        orc.limite_centimos = cent
        orc.atualizado_em = datetime.utcnow()
    else:
        orc = OrcamentoCategoria(ano_mes=ano_mes, categoria_id=categoria_id, limite_centimos=cent)
        db.session.add(orc)
    db.session.commit()
    return orc


def propor_orcamentos_por_media(ano_mes: str, meses: int = 3):
    """Sugere orçamentos baseados na média móvel dos últimos N meses."""
    ano, mes = map(int, ano_mes.split('-'))
    # janela: meses anteriores
    sugestoes = []
    cats = Categoria.query.filter_by(tipo='saida').all()
    for c in cats:
        soma = 0
        n = 0
        for i in range(1, meses + 1):
            m = mes - i
            a = ano
            while m <= 0:
                m += 12
                a -= 1
            k = f'{a}-{m:02d}'
            inicio, fim = _ano_mes_to_dates(k)
            v = db.session.query(db.func.sum(Transacao.valor)).filter(
                Transacao.categoria_id == c.id,
                Transacao.data >= inicio,
                Transacao.data < fim,
                Transacao.valor < 0,
            ).scalar() or 0
            soma += -v
            n += 1
        media_cent = soma // n if n > 0 else 0
        if media_cent <= 0:
            continue
        # arredondar para múltiplo de 1000 cêntimos (€10) — orçamento mais "limpo"
        sugerido = ((media_cent + 500) // 1000) * 1000
        sugestoes.append({
            'categoria_id': c.id,
            'categoria_nome': c.nome,
            'fixa': bool(c.fixa),
            'media_centimos': media_cent,
            'media': centimos_to_eur(media_cent),
            'sugerido': centimos_to_eur(sugerido),
            'sugerido_centimos': sugerido,
        })
    sugestoes.sort(key=lambda x: -x['media_centimos'])
    return sugestoes
