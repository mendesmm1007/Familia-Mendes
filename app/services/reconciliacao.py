"""Reconciliação tridimensional de saldos.

Três eixos de validação independentes; qualquer divergência > 1 cêntimo
dispara aviso na UI.

  Eixo 1 — Temporal (interno por conta):
      saldo_snapshot_anterior + Σ transacoes_no_periodo == saldo_snapshot_actual

  Eixo 2 — Cruzado (entre contas):
      Σ pagamentos_CC_na_à_ordem == Σ valor_facturas_pagas no mesmo período

  Eixo 3 — Histórico:
      saldo_actual == saldo_snapshot_mais_antigo + Σ_transacoes_desde_então
"""
from datetime import date
from sqlalchemy import and_
from ..models import db, Transacao, SaldoConta, SnapshotSaldo, FacturaCartao, Categoria
from .money import centimos_to_eur


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def _soma_movimentos(conta, dt_inicio_excl, dt_fim_incl):
    """Σ valores de transacoes da conta em (dt_inicio_excl, dt_fim_incl]."""
    q = Transacao.query.filter(Transacao.conta == conta, Transacao.data <= dt_fim_incl)
    if dt_inicio_excl is not None:
        q = q.filter(Transacao.data > dt_inicio_excl)
    return sum(t.valor for t in q.all())


def reconciliar_temporal(conta):
    """Eixo 1: usa o snapshot mais recente como pivot.
    Devolve último período entre snapshots (ou desde início se só houver um).
    """
    snaps = SnapshotSaldo.query.filter_by(conta=conta).order_by(SnapshotSaldo.data).all()
    if not snaps:
        return {'conta': conta, 'estado': 'sem_snapshots', 'delta_centimos': 0}
    if len(snaps) == 1:
        s = snaps[0]
        soma = _soma_movimentos(conta, None, s.data)
        return {
            'conta': conta,
            'estado': 'unico_snapshot',
            'snapshot_data': s.data.isoformat(),
            'snapshot_saldo': centimos_to_eur(s.saldo_centimos),
            'soma_movimentos_ate': centimos_to_eur(soma),
            'delta_centimos': 0,
            'delta': 0.0,
        }
    s_anterior, s_actual = snaps[-2], snaps[-1]
    soma = _soma_movimentos(conta, s_anterior.data, s_actual.data)
    esperado = s_anterior.saldo_centimos + soma
    delta = s_actual.saldo_centimos - esperado
    return {
        'conta': conta,
        'estado': 'ok' if abs(delta) <= 1 else 'gap',
        'snapshot_anterior_data': s_anterior.data.isoformat(),
        'snapshot_anterior_saldo': centimos_to_eur(s_anterior.saldo_centimos),
        'snapshot_actual_data': s_actual.data.isoformat(),
        'snapshot_actual_saldo': centimos_to_eur(s_actual.saldo_centimos),
        'soma_movimentos': centimos_to_eur(soma),
        'esperado': centimos_to_eur(esperado),
        'delta_centimos': delta,
        'delta': centimos_to_eur(delta),
    }


def reconciliar_cruzado():
    """Eixo 2 (modelo de gestor — conta corrente):
       Σ pagamentos categoria 'Créditos' deve igualar
       Σ valor_pago_centimos das facturas (incluindo parcialmente pagas)
       MAIS o crédito adiantado (pagamentos já registados sem factura ainda existente).

    Filtra pagamentos pequenos (< €1) que são juros, não pagamentos de factura.
    """
    cat_creditos = _id_cat('Créditos')
    if not cat_creditos:
        return []

    pagamentos = Transacao.query.filter(
        Transacao.categoria_id == cat_creditos,
        Transacao.valor < 0,
    ).all()
    pagamentos_relevantes = [p for p in pagamentos if -p.valor >= 100]  # >= €1
    soma_pagamentos = -sum(p.valor for p in pagamentos_relevantes)

    facturas = FacturaCartao.query.all()
    soma_alocado = sum(f.valor_pago_centimos for f in facturas)
    soma_facturas_pagas_estado = sum(f.valor_centimos for f in facturas if f.estado == 'paga')

    delta = soma_pagamentos - soma_alocado
    credito_adiantado = max(0, delta)

    # Estado: ok / credito_adiantado (positivo, factura futura) / gap (faltam dados)
    if abs(delta) <= 100:
        estado = 'ok'
    elif delta > 0:
        estado = 'credito_adiantado'  # pagaste a mais → será absorvido por factura futura
    else:
        estado = 'gap'  # faltam pagamentos identificados

    return {
        'soma_pagamentos_centimos': soma_pagamentos,
        'soma_pagamentos': centimos_to_eur(soma_pagamentos),
        'soma_alocado_a_facturas_centimos': soma_alocado,
        'soma_alocado_a_facturas': centimos_to_eur(soma_alocado),
        'soma_facturas_totalmente_pagas': centimos_to_eur(soma_facturas_pagas_estado),
        'delta_centimos': delta,
        'delta': centimos_to_eur(delta),
        'estado': estado,
        'num_pagamentos_por_emparelhar': sum(1 for p in pagamentos_relevantes if p.factura_cartao_id is None),
        'credito_adiantado_centimos': credito_adiantado,
        'credito_adiantado': centimos_to_eur(credito_adiantado),
    }


def reconciliar_historico(conta):
    """Eixo 3: saldo actual deve = snapshot mais antigo + Σ_movimentos_desde_então."""
    sc = SaldoConta.query.filter_by(conta=conta).first()
    if not sc:
        return {'conta': conta, 'estado': 'sem_conta', 'delta_centimos': 0}
    snap_inicial = SnapshotSaldo.query.filter_by(conta=conta).order_by(SnapshotSaldo.data).first()
    if not snap_inicial:
        return {'conta': conta, 'estado': 'sem_snapshots', 'delta_centimos': 0}
    soma = _soma_movimentos(conta, snap_inicial.data, date.today())
    esperado = snap_inicial.saldo_centimos + soma
    delta = sc.saldo_centimos - esperado
    return {
        'conta': conta,
        'estado': 'ok' if abs(delta) <= 1 else 'drift',
        'snapshot_inicial_data': snap_inicial.data.isoformat(),
        'snapshot_inicial_saldo': centimos_to_eur(snap_inicial.saldo_centimos),
        'soma_movimentos_desde_entao': centimos_to_eur(soma),
        'esperado': centimos_to_eur(esperado),
        'saldo_actual': centimos_to_eur(sc.saldo_centimos),
        'delta_centimos': delta,
        'delta': centimos_to_eur(delta),
    }


def reconciliar_conta(conta):
    """Combina os 3 eixos para uma conta."""
    return {
        'temporal': reconciliar_temporal(conta),
        'historico': reconciliar_historico(conta),
    }


def saude_global():
    """Health-check global. Retorna verde/amarelo/vermelho + lista de problemas."""
    contas = [sc.conta for sc in SaldoConta.query.all()]
    problemas = []
    pior = 'verde'
    detalhes = {}

    for conta in contas:
        det = reconciliar_conta(conta)
        detalhes[conta] = det
        for eixo_nome, eixo in det.items():
            if eixo.get('estado') in ('gap', 'drift'):
                d_cent = eixo.get('delta_centimos', 0)
                if abs(d_cent) > 100:  # > €1
                    problemas.append({'conta': conta, 'eixo': eixo_nome, 'delta': eixo.get('delta', 0), 'estado': eixo.get('estado')})
                    pior = 'vermelho'
                else:
                    problemas.append({'conta': conta, 'eixo': eixo_nome, 'delta': eixo.get('delta', 0), 'estado': 'menor'})
                    if pior == 'verde':
                        pior = 'amarelo'

    cruzado = reconciliar_cruzado()
    if isinstance(cruzado, dict):
        estado_cruzado = cruzado.get('estado')
        if estado_cruzado == 'gap':
            problemas.append({'conta': '(cruzado)', 'eixo': 'cruzado', 'delta': cruzado['delta'], 'estado': 'gap'})
            if abs(cruzado['delta_centimos']) > 100 and pior != 'vermelho':
                pior = 'vermelho'
            elif pior == 'verde':
                pior = 'amarelo'
        elif estado_cruzado == 'credito_adiantado':
            problemas.append({'conta': '(cruzado)', 'eixo': 'cruzado', 'delta': cruzado['delta'],
                              'estado': 'credito_adiantado',
                              'mensagem': f'Crédito adiantado: pagaste €{cruzado["credito_adiantado"]} além das facturas existentes (será absorvido por factura futura).'})
            # Não é vermelho — é informativo
            if pior == 'verde':
                pior = 'amarelo'

    return {
        'estado': pior,
        'problemas': problemas,
        'detalhes': detalhes,
        'cruzado': cruzado,
    }


def criar_ajuste(conta, valor_centimos, descricao, data_ajuste=None):
    """Cria uma Transacao tipo='ajuste' para fechar gap de reconciliação."""
    cat = Categoria.query.filter_by(nome='Ajuste de Reconciliação').first()
    cat_id = cat.id if cat else None
    t = Transacao(
        data=data_ajuste or date.today(),
        descricao=descricao or f'Ajuste reconciliação {conta}',
        valor=int(valor_centimos),
        categoria_id=cat_id,
        conta=conta,
        tipo='ajuste',
    )
    db.session.add(t)
    db.session.commit()
    return t
