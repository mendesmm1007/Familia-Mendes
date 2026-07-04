"""Event store append-only — Fase 4.

API:
  emit(tipo, payload, source='manual', data_evento=None) → EventoFinanceiro
  apply_event(evento) → actualiza projecções
  replay(desde_data=None) → re-aplica eventos por ordem cronológica
  saldo_em_data(conta, data) → cêntimos no fim do dia indicado

Tipos suportados:
  transacao_importada, transacao_manual_criada, transacao_editada, transacao_apagada
  snapshot_saldo
  ajuste_manual_criado
  pairing_cc_estabelecido
  factura_cartao_emitida
  reconciliacao_aceite
  extracto_importado
  transferencia_par_estabelecida
  transferencia_rejeitada
"""
import json
import hashlib
from datetime import datetime, date
from ..models import (
    db, EventoFinanceiro, Transacao, SaldoConta, SnapshotSaldo,
    FacturaCartao, Importacao, Categoria,
)
from .money import centimos_to_eur


def _hash_payload(tipo, payload_json):
    return hashlib.sha256(f"{tipo}|{payload_json}".encode()).hexdigest()


def emit(tipo, payload, source='manual', data_evento=None, ts=None):
    """Cria um EventoFinanceiro append-only.
    Não falha se hash já existe (idempotente) — devolve o existente.
    """
    payload_json = json.dumps(payload, sort_keys=True, default=str)
    h = _hash_payload(tipo, payload_json)
    existente = EventoFinanceiro.query.filter_by(hash_payload=h).first()
    if existente:
        return existente
    if data_evento is None:
        data_evento = payload.get('data')
        if isinstance(data_evento, str):
            try:
                data_evento = date.fromisoformat(data_evento)
            except ValueError:
                data_evento = None
    e = EventoFinanceiro(
        tipo=tipo,
        timestamp=ts or datetime.utcnow(),
        data_evento=data_evento,
        payload_json=payload_json,
        hash_payload=h,
        source=source,
        aplicado_em=datetime.utcnow(),
    )
    db.session.add(e)
    db.session.commit()
    return e


def apply_event(evento):
    """Aplica um evento à projecção. Usado por replay()."""
    payload = json.loads(evento.payload_json)
    t = evento.tipo

    if t == 'snapshot_saldo':
        sc = SaldoConta.query.filter_by(conta=payload['conta']).first()
        cents = int(payload['saldo_centimos'])
        data_ext = date.fromisoformat(payload['data']) if isinstance(payload.get('data'), str) else payload.get('data')
        if sc:
            if not sc.data_extrato or (data_ext and data_ext >= sc.data_extrato):
                sc.saldo_centimos = cents
                sc.saldo = centimos_to_eur(cents)
                sc.data_extrato = data_ext
        else:
            from .seed import CONTAS_CONHECIDAS
            descritivo, tipo = CONTAS_CONHECIDAS.get(payload['conta'], (None, 'asset'))
            sc = SaldoConta(
                conta=payload['conta'],
                saldo=centimos_to_eur(cents),
                saldo_centimos=cents,
                tipo=tipo,
                descritivo=descritivo,
                data_extrato=data_ext,
            )
            db.session.add(sc)
        # Garantir que existe SnapshotSaldo
        existe_snap = SnapshotSaldo.query.filter_by(
            conta=payload['conta'], data=data_ext, origem=payload.get('origem', 'extracto')
        ).first()
        if not existe_snap and data_ext:
            db.session.add(SnapshotSaldo(
                conta=payload['conta'], data=data_ext, saldo_centimos=cents,
                origem=payload.get('origem', 'extracto'),
            ))

    elif t in ('transacao_importada', 'transacao_manual_criada'):
        tid = payload.get('transacao_id')
        if tid and Transacao.query.get(tid):
            return  # já existe, evento foi de migração
        # Criar transacao a partir do payload (caso replay tenha apagado tabela)
        data_t = date.fromisoformat(payload['data']) if isinstance(payload.get('data'), str) else payload.get('data')
        nova = Transacao(
            data=data_t,
            descricao=payload.get('descricao', ''),
            valor=int(payload['valor_centimos']),
            categoria_id=payload.get('categoria_id'),
            conta=payload.get('conta', 'manual'),
            notas=payload.get('notas'),
            importada=(t == 'transacao_importada'),
            importacao_id=payload.get('importacao_id'),
            tipo=payload.get('tipo', 'normal'),
        )
        db.session.add(nova)

    elif t == 'pairing_cc_estabelecido':
        f = FacturaCartao.query.get(payload['factura_id'])
        if f:
            f.transacao_pagamento_id = payload['transacao_id']
            f.estado = 'paga'
            tr = Transacao.query.get(payload['transacao_id'])
            if tr:
                tr.factura_cartao_id = f.id

    elif t == 'factura_cartao_emitida':
        existe = FacturaCartao.query.filter_by(
            cartao=payload['cartao'],
            data_fecho=date.fromisoformat(payload['data_fecho']) if isinstance(payload.get('data_fecho'), str) else payload.get('data_fecho'),
        ).first()
        if not existe:
            db.session.add(FacturaCartao(
                cartao=payload['cartao'],
                data_fecho=date.fromisoformat(payload['data_fecho']) if isinstance(payload.get('data_fecho'), str) else payload.get('data_fecho'),
                data_debito=date.fromisoformat(payload['data_debito']) if isinstance(payload.get('data_debito'), str) else payload.get('data_debito'),
                valor_centimos=int(payload['valor_centimos']),
                estado=payload.get('estado', 'fechada'),
                importacao_id=payload.get('importacao_id'),
            ))

    elif t == 'ajuste_manual_criado':
        data_t = date.fromisoformat(payload['data']) if isinstance(payload.get('data'), str) else payload.get('data')
        existe = Transacao.query.filter_by(
            data=data_t, conta=payload['conta'],
            valor=int(payload['valor_centimos']), tipo='ajuste',
            descricao=payload.get('descricao', ''),
        ).first()
        if not existe:
            db.session.add(Transacao(
                data=data_t,
                descricao=payload.get('descricao', 'Ajuste reconciliação'),
                valor=int(payload['valor_centimos']),
                categoria_id=payload.get('categoria_id'),
                conta=payload['conta'],
                tipo='ajuste',
            ))

    elif t == 'transferencia_par_estabelecida':
        entrada = Transacao.query.get(payload['entrada_id'])
        saida = Transacao.query.get(payload['saida_id'])
        if entrada and saida:
            cat_ti = Categoria.query.filter_by(nome='Transferências Internas').first()
            if cat_ti:
                entrada.categoria_id = cat_ti.id
                saida.categoria_id = cat_ti.id
            entrada.transferencia_par_id = saida.id
            saida.transferencia_par_id = entrada.id
            entrada.estado_transferencia = 'confirmada'
            saida.estado_transferencia = 'confirmada'

    elif t == 'transferencia_rejeitada':
        tr = Transacao.query.get(payload['transacao_id'])
        if tr:
            tr.transferencia_par_id = None
            tr.estado_transferencia = 'rejeitada'
            if payload.get('categoria_id'):
                tr.categoria_id = payload['categoria_id']

    # transacao_editada / transacao_apagada / reconciliacao_aceite / extracto_importado
    # — payload-only, sem efeito directo na projecção (auditoria)


def replay(desde_data=None):
    """Re-aplica todos os eventos por ordem cronológica.
    Use com cuidado — não apaga projecções, apenas reaplica de forma idempotente.
    """
    q = EventoFinanceiro.query
    if desde_data:
        q = q.filter(EventoFinanceiro.timestamp >= desde_data)
    eventos = q.order_by(EventoFinanceiro.timestamp, EventoFinanceiro.id).all()
    aplicados = 0
    for e in eventos:
        try:
            apply_event(e)
            e.aplicado_em = datetime.utcnow()
            aplicados += 1
        except Exception as ex:
            db.session.rollback()
            return {'erro': str(ex), 'aplicados': aplicados}
    db.session.commit()
    return {'aplicados': aplicados, 'total_eventos': len(eventos)}


def saldo_em_data(conta, data_alvo):
    """Time-travel: saldo de uma conta no fim de `data_alvo`.
    Estratégia: snapshot mais recente <= data_alvo + Σ transacoes (snapshot_data, data_alvo].
    Sem snapshot, devolve apenas Σ transacoes até data_alvo.
    """
    snap = SnapshotSaldo.query.filter(
        SnapshotSaldo.conta == conta,
        SnapshotSaldo.data <= data_alvo,
    ).order_by(SnapshotSaldo.data.desc()).first()
    if snap:
        soma = sum(
            t.valor for t in Transacao.query.filter(
                Transacao.conta == conta,
                Transacao.data > snap.data,
                Transacao.data <= data_alvo,
            ).all()
        )
        return snap.saldo_centimos + soma
    soma = sum(
        t.valor for t in Transacao.query.filter(
            Transacao.conta == conta,
            Transacao.data <= data_alvo,
        ).all()
    )
    return soma


def listar_eventos(conta=None, tipo=None, desde=None, limite=200):
    """Auditoria — lista eventos com filtros básicos."""
    q = EventoFinanceiro.query
    if tipo:
        q = q.filter(EventoFinanceiro.tipo == tipo)
    if desde:
        q = q.filter(EventoFinanceiro.timestamp >= desde)
    eventos = q.order_by(EventoFinanceiro.timestamp.desc()).limit(limite).all()
    if conta:
        # filtro pós-query no payload
        eventos = [e for e in eventos if conta in e.payload_json]
    return [e.to_dict() for e in eventos]
