"""Pareamento de transferências entre contas próprias (Santander/Bankinter/Trade Republic).

Ao contrário do pairing de facturas de cartão (cartoes.py, FIFO 1-para-N),
uma transferência entre contas próprias é sempre 1-para-1: uma saída numa
conta tem exactamente uma entrada correspondente noutra conta própria,
com o mesmo valor (± arredondamento SEPA) e data próxima.

Sem isto, cada perna era categorizada de forma isolada por keyword matching
contra descritivos exactos — qualquer descritivo não previsto passava como
receita ou despesa real, inflacionando os totais.

IMPORTANTE: a pesquisa de par corre sobre TODAS as categorias (excepto
Dividendos/Reembolsos/Créditos, que têm semântica própria) — não só sobre
"Transferências"/"Transferências para Terceiros". Essas duas categorias
são o destino correcto para movimentos com TERCEIROS reais (rendas,
reembolsos entre pessoas — ver CLAUDE.md) e NÃO devem ser tratadas como
candidatas a transferência interna só por estarem nesse "catch-all": a
maioria não tem par (é dinheiro de/para outra pessoa) e sinalizá-las como
pendentes retirava-as incorrectamente dos totais. Só entram em 'pendente'
transacções que a categorização já classificou como "Transferências
Internas" mas cujo par ainda não foi confirmado (ex: falta importar o
extracto da outra conta).
"""
import unicodedata
from datetime import timedelta
from ..models import db, Transacao, Categoria
from .money import centimos_to_eur
from .event_store import emit


CONTAS_PROPRIAS = {'santander', 'bankinter', 'trade_republic', 'bpi'}
TOLERANCIA_CENTIMOS = 5
TOLERANCIA_DIAS = 5
CATEGORIAS_EXCLUIR_BUSCA_NOMES = {'Dividendos', 'Reembolsos', 'Créditos'}

# Nomes das contas próprias do utilizador (para além de Santander/Bankinter/
# Trade Republic em si) — qualquer transferência de/para estes nomes é SEMPRE
# interna, mesmo sem par confirmado por valor+data (ex: a outra perna não foi
# ainda importada, ou o valor não bate certo por arredondamento).
NOMES_PROPRIOS = ('alexandre manuel sao mig', 'refirvo', 'refoco')


def _normalizar(s):
    if not s:
        return ''
    nfkd = unicodedata.normalize('NFKD', s)
    return ''.join(c for c in nfkd if not unicodedata.combining(c)).lower()


def _e_nome_proprio(descricao):
    desc_norm = _normalizar(descricao)
    return any(nome in desc_norm for nome in NOMES_PROPRIOS)


def _id_cat_ti():
    cat = Categoria.query.filter_by(nome='Transferências Internas').first()
    return cat.id if cat else None


def _ids_categorias_excluir_busca():
    return {
        c.id for c in Categoria.query.filter(Categoria.nome.in_(CATEGORIAS_EXCLUIR_BUSCA_NOMES)).all()
    }


def _score(candidata, alvo):
    """Menor é melhor: (diferença de dias, diferença de cêntimos)."""
    return (abs((candidata.data - alvo.data).days), abs(abs(candidata.valor) - abs(alvo.valor)))


def pairing_automatico():
    """Pareia transferências entre contas próprias ainda não resolvidas.

    Não mexe em transacções já 'confirmada' (auto ou manual) nem 'rejeitada' —
    só processa candidatas sem estado ou 'pendente', o que permite re-correr
    este pareamento após cada nova importação sem desfazer decisões anteriores.
    """
    cat_ti_id = _id_cat_ti()
    if not cat_ti_id:
        return {'pareados': 0, 'pendentes': 0, 'ambiguos': 0, 'confirmados_por_nome': 0, 'detalhe': []}

    candidatas = Transacao.query.filter(
        Transacao.conta.in_(CONTAS_PROPRIAS),
        db.or_(Transacao.estado_transferencia.is_(None), Transacao.estado_transferencia == 'pendente'),
    ).all()

    # Nomes próprios (Alexandre/Refirvo/Refoco) são SEMPRE internos — nunca
    # precisam de par confirmado por valor+data, nem ficam "pendente".
    confirmados_por_nome = 0
    outras = []
    for t in candidatas:
        if _e_nome_proprio(t.descricao):
            t.categoria_id = cat_ti_id
            t.estado_transferencia = 'confirmada'
            confirmados_por_nome += 1
        else:
            outras.append(t)

    ids_excluir = _ids_categorias_excluir_busca()
    if ids_excluir:
        outras = [t for t in outras if t.categoria_id not in ids_excluir]

    entradas = [t for t in outras if t.valor > 0]
    saidas_disponiveis = {t.id: t for t in outras if t.valor < 0}

    pareados = 0
    pendentes = 0
    ambiguos = 0
    detalhe = []
    eventos_a_emitir = []

    for e in sorted(entradas, key=lambda t: t.data):
        janela_min = e.data - timedelta(days=TOLERANCIA_DIAS)
        janela_max = e.data + timedelta(days=TOLERANCIA_DIAS)
        candidatos = [
            s for s in saidas_disponiveis.values()
            if s.conta != e.conta
            and janela_min <= s.data <= janela_max
            and abs(abs(s.valor) - e.valor) <= TOLERANCIA_CENTIMOS
        ]

        if not candidatos:
            if e.categoria_id == cat_ti_id:
                e.estado_transferencia = 'pendente'
                pendentes += 1
            else:
                e.estado_transferencia = None  # limpa 'pendente' de uma passagem anterior, se existir
            continue

        candidatos.sort(key=lambda s: _score(s, e))
        melhor = candidatos[0]
        empatados = [s for s in candidatos if _score(s, e) == _score(melhor, e)]

        if len(empatados) > 1:
            # Ambiguidade real (ex: duas transferências iguais no mesmo dia) —
            # não decidir sozinho, marcar tudo pendente para confirmação manual.
            e.estado_transferencia = 'pendente'
            for s in empatados:
                s.estado_transferencia = 'pendente'
            ambiguos += 1
            continue

        e.categoria_id = cat_ti_id
        melhor.categoria_id = cat_ti_id
        e.transferencia_par_id = melhor.id
        melhor.transferencia_par_id = e.id
        e.estado_transferencia = 'confirmada'
        melhor.estado_transferencia = 'confirmada'
        del saidas_disponiveis[melhor.id]
        pareados += 1
        detalhe.append({
            'entrada_id': e.id, 'saida_id': melhor.id,
            'data': e.data.isoformat(), 'valor': centimos_to_eur(e.valor),
            'conta_entrada': e.conta, 'conta_saida': melhor.conta,
        })
        eventos_a_emitir.append({
            'payload': {
                'entrada_id': e.id, 'saida_id': melhor.id,
                'valor_centimos': e.valor, 'data': e.data.isoformat(),
            },
            'data_evento': e.data,
        })

    # Saídas nunca escolhidas como par de nenhuma entrada
    for s in saidas_disponiveis.values():
        if s.estado_transferencia in ('confirmada', 'rejeitada'):
            continue
        if s.categoria_id == cat_ti_id:
            s.estado_transferencia = 'pendente'
            pendentes += 1
        else:
            s.estado_transferencia = None  # limpa 'pendente' de uma passagem anterior, se existir

    db.session.commit()

    # Eventos só depois do commit final — chamar emit() (que faz o seu próprio
    # commit) durante o ciclo expira os objectos SQLAlchemy já carregados,
    # obrigando a um SELECT individual por cada acesso seguinte (N+1 severo
    # em produção, invisível em SQLite local por não ter latência de rede).
    for ev in eventos_a_emitir:
        emit('transferencia_par_estabelecida', ev['payload'], source='sistema', data_evento=ev['data_evento'])

    return {
        'pareados': pareados, 'pendentes': pendentes, 'ambiguos': ambiguos,
        'confirmados_por_nome': confirmados_por_nome, 'detalhe': detalhe,
    }


def pairing_manual(transacao_id, par_id):
    """Liga explicitamente duas transacções como sendo a mesma transferência."""
    t = Transacao.query.get(transacao_id)
    p = Transacao.query.get(par_id)
    if not t or not p:
        return None
    if t.conta not in CONTAS_PROPRIAS or p.conta not in CONTAS_PROPRIAS or t.conta == p.conta:
        return None
    if (t.valor > 0) == (p.valor > 0):
        return None  # têm de ter sinais opostos

    cat_ti_id = _id_cat_ti()
    t.categoria_id = cat_ti_id
    p.categoria_id = cat_ti_id
    t.transferencia_par_id = p.id
    p.transferencia_par_id = t.id
    t.estado_transferencia = 'confirmada'
    p.estado_transferencia = 'confirmada'
    db.session.commit()

    emit('transferencia_par_estabelecida', {
        'entrada_id': t.id if t.valor > 0 else p.id,
        'saida_id': p.id if t.valor > 0 else t.id,
        'valor_centimos': abs(t.valor), 'data': t.data.isoformat(),
    }, source='manual', data_evento=t.data)

    return {'transacao': t.to_dict(), 'par': p.to_dict()}


def rejeitar_transferencia(transacao_id, categoria_id=None):
    """Marca uma transacção pendente como NÃO sendo uma transferência entre
    contas próprias — passa a contar normalmente nos totais."""
    t = Transacao.query.get(transacao_id)
    if not t:
        return None
    if t.transferencia_par_id:
        par = Transacao.query.get(t.transferencia_par_id)
        if par:
            par.transferencia_par_id = None
    t.transferencia_par_id = None
    t.estado_transferencia = 'rejeitada'
    if categoria_id:
        t.categoria_id = categoria_id
    db.session.commit()

    emit('transferencia_rejeitada', {
        'transacao_id': t.id, 'categoria_id': t.categoria_id,
    }, source='manual', data_evento=t.data)

    return t.to_dict()


def transferencias_pendentes():
    """Lista transacções pendentes de revisão, com sugestões de par próximo."""
    pendentes = Transacao.query.filter(
        Transacao.conta.in_(CONTAS_PROPRIAS),
        Transacao.estado_transferencia == 'pendente',
    ).order_by(Transacao.data.desc()).all()

    resultado = []
    for t in pendentes:
        janela_min = t.data - timedelta(days=TOLERANCIA_DIAS * 3)
        janela_max = t.data + timedelta(days=TOLERANCIA_DIAS * 3)
        candidatos_query = Transacao.query.filter(
            Transacao.conta.in_(CONTAS_PROPRIAS),
            Transacao.conta != t.conta,
            Transacao.data >= janela_min,
            Transacao.data <= janela_max,
            Transacao.id != t.id,
        )
        if t.valor > 0:
            candidatos_query = candidatos_query.filter(Transacao.valor < 0)
        else:
            candidatos_query = candidatos_query.filter(Transacao.valor > 0)
        candidatos = candidatos_query.all()
        candidatos.sort(key=lambda s: _score(s, t))

        resultado.append({
            **t.to_dict(),
            'sugestoes': [c.to_dict() for c in candidatos[:3]],
        })

    return resultado
