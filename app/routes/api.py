from datetime import date, datetime, timedelta
from flask import Blueprint, request, jsonify, Response
import hashlib
import re
import logging
from ..models import (
    db, Categoria, Transacao, Ativo, TransacaoInvestimento,
    SaldoCorretora, SaldoConta, Importacao,
    SnapshotSaldo, FacturaCartao, EventoFinanceiro,
    OrcamentoCategoria, RegraCategoria, NarrativaMensal,
    NetworthSnapshot, Objetivo, Bem, DocumentoWorkolic,
    ItemInventario, Receita, ReceitaIngrediente, RefeicaoPlaneada, ItemListaCompras,
)
from ..services.casa import recalcular_lista_compras, marcar_comprado
from ..services.casa_ia import gerar_plano_ia
from ..services.money import eur_to_centimos, centimos_to_eur
from ..services.event_store import emit
from ..services.categorizador_ia import (
    categorizar_via_regras, categorizar_via_keyword, aprender_regra,
    categorizar_transacoes_pendentes,
)
from ..services.cartoes import criar_factura_de_extracto, pairing_automatico, CONTAS_CARTAO
from ..services.transferencias import CONTAS_PROPRIAS as CONTAS_PROPRIAS_TRANSFERENCIA
from ..services.seed import CONTAS_CONHECIDAS
from ..services.market_data import obter_precos, obter_taxa_cambio, obter_variacao_periodos, obter_fechos_mensais, _yahoo_ticker
from ..services.periodo import (
    ano_mes_to_dates, mes_financeiro_rotulo, mes_financeiro_anterior, mes_financeiro_seguinte,
)

bp = Blueprint('api', __name__, url_prefix='/api')
logger = logging.getLogger('financas.api')


def _id_cat_transferencias_internas():
    """Retorna o ID da categoria 'Transferências Internas' para excluir dos cálculos."""
    cat = Categoria.query.filter_by(nome='Transferências Internas').first()
    return cat.id if cat else None


# Importar de cartoes.py — fonte única de verdade (evita dessincronização).
from ..services.cartoes import CONTAS_CARTAO as CONTAS_CARTAO_CREDITO


def _get_cat_id(nome):
    """Retorna o ID de uma categoria pelo nome (query com índice é <1ms — sem cache)."""
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def _is_transferencia_nao_resolvida(t):
    """Perna de transferência entre contas próprias ainda sem par confirmado —
    fica fora dos totais até ser confirmada (automática ou manualmente) ou
    rejeitada (ver app/services/transferencias.py)."""
    return t.estado_transferencia == 'pendente'


def _is_entrada_real(t, cat_ti_id):
    """Verifica se uma transação positiva é uma entrada real de dinheiro.
    Exclui: transferências internas e pagamentos de cartão de crédito."""
    if t.valor <= 0:
        return False
    if t.categoria_id == cat_ti_id:
        return False
    if _is_transferencia_nao_resolvida(t):
        return False
    if _is_operacao_capital(t):
        return False
    # Em contas CC, valores positivos são pagamentos ao cartão (não é rendimento)
    # Exceção: devoluções/cashback (categoria Reembolsos)
    if t.conta in CONTAS_CARTAO_CREDITO:
        cat_reembolsos_id = _get_cat_id('Reembolsos')
        if cat_reembolsos_id and t.categoria_id == cat_reembolsos_id:
            return True  # Cashback é entrada real
        return False  # Pagamento ao cartão não é entrada
    return True


def _is_saida_real(t, cat_ti_id):
    """Verifica se uma transação negativa é uma saída real.
    Exclui: transferências internas e pagamentos de cartão de crédito.
    Pagamentos de CC (categoria "Créditos") nunca são despesa real —
    a despesa real já está no extrato do CC, independentemente da
    conta de onde sai o pagamento (Santander, Bankinter, etc.)."""
    if t.valor >= 0:
        return False
    if t.categoria_id == cat_ti_id:
        return False
    if _is_transferencia_nao_resolvida(t):
        return False
    # Pagamentos de CC — qualquer conta de origem
    cat_creditos_id = _get_cat_id('Créditos')
    if cat_creditos_id and t.categoria_id == cat_creditos_id:
        return False
    if _is_operacao_capital(t):
        return False
    return True


def _is_operacao_capital(t):
    """Operacoes de capital (imovel, amortizacao antecipada, divida a familiares) ficam fora do resultado corrente."""
    cat_id = _get_cat_id('Operações de Capital')
    return bool(cat_id) and t.categoria_id == cat_id


# ── Categorias ──────────────────────────────────────

@bp.route('/categorias', methods=['GET'])
def listar_categorias():
    cats = Categoria.query.order_by(Categoria.tipo, Categoria.nome).all()
    return jsonify([c.to_dict() for c in cats])


@bp.route('/categorias', methods=['POST'])
def criar_categoria():
    data = request.get_json()
    cat = Categoria(
        nome=data['nome'],
        tipo=data['tipo'],
        cor=data.get('cor', '#6366f1'),
        icone=data.get('icone', '📦'),
        grupo=(data.get('grupo') or '').strip()[:40] or None,
    )
    db.session.add(cat)
    db.session.commit()
    return jsonify(cat.to_dict()), 201


@bp.route('/categorias/<int:cat_id>', methods=['PUT'])
def editar_categoria(cat_id):
    cat = db.get_or_404(Categoria, cat_id)
    data = request.get_json()
    if cat.sistema and data.get('nome') and data['nome'] != cat.nome:
        return jsonify({'erro': 'Categoria de sistema não pode ser renomeada.'}), 400
    cat.nome = data.get('nome', cat.nome)
    cat.cor = data.get('cor', cat.cor)
    cat.icone = data.get('icone', cat.icone)
    if 'grupo' in data:
        cat.grupo = (data.get('grupo') or '').strip()[:40] or None
    db.session.commit()
    return jsonify(cat.to_dict())


@bp.route('/categorias/<int:cat_id>', methods=['DELETE'])
def apagar_categoria(cat_id):
    cat = db.get_or_404(Categoria, cat_id)
    if cat.sistema:
        return jsonify({'erro': 'Categoria de sistema não pode ser apagada.'}), 400
    # Não apagar se tem transações associadas
    if Transacao.query.filter_by(categoria_id=cat.id).first():
        return jsonify({'erro': 'Categoria tem transações associadas.'}), 400
    # Regras de categorização e orçamentos são metadados da categoria — apagam-se com ela.
    RegraCategoria.query.filter_by(categoria_id=cat.id).delete()
    OrcamentoCategoria.query.filter_by(categoria_id=cat.id).delete()
    db.session.delete(cat)
    db.session.commit()
    return jsonify({'ok': True})


@bp.route('/recategorizar', methods=['POST'])
def recategorizar():
    """Re-categoriza automaticamente transações sem categoria usando as regras atualizadas."""
    from ..services.parsers import _auto_categorizar
    cats = [{'id': c.id, 'nome': c.nome, 'tipo': c.tipo} for c in Categoria.query.all()]
    sem_cat = Transacao.query.filter(
        (Transacao.categoria_id == None) | (Transacao.categoria_id == 0)
    ).all()
    atualizadas = 0
    for t in sem_cat:
        cat_id = _auto_categorizar(t.descricao, cats, t.valor)
        if cat_id:
            t.categoria_id = cat_id
            atualizadas += 1
    db.session.commit()
    restantes = Transacao.query.filter(
        (Transacao.categoria_id == None) | (Transacao.categoria_id == 0)
    ).count()
    return jsonify({
        'ok': True,
        'atualizadas': atualizadas,
        'restantes': restantes,
        'total_analisadas': len(sem_cat),
    })


# ── Transações ──────────────────────────────────────

@bp.route('/transacoes', methods=['GET'])
def listar_transacoes():
    query = Transacao.query

    mes = request.args.get('mes')
    if mes:
        try:
            inicio, fim = ano_mes_to_dates(mes)
            query = query.filter(Transacao.data >= inicio, Transacao.data < fim)
        except (ValueError, TypeError):
            pass

    categoria = request.args.get('categoria')
    if categoria == 'sem':
        query = query.filter(Transacao.categoria_id.is_(None))
    elif categoria:
        try:
            query = query.filter(Transacao.categoria_id == int(categoria))
        except (ValueError, TypeError):
            pass

    pesquisa = request.args.get('q')
    if pesquisa:
        query = query.filter(Transacao.descricao.ilike(f'%{pesquisa}%'))

    conta = request.args.get('conta')
    if conta:
        query = query.filter(Transacao.conta == conta)

    tipo = request.args.get('tipo')
    if tipo == 'entrada':
        query = query.filter(Transacao.valor > 0)
    elif tipo == 'saida':
        query = query.filter(Transacao.valor < 0)

    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 25, type=int)

    # Totais do período filtrado (excluir transferências internas)
    cat_ti_id = _id_cat_transferencias_internas()
    todas = query.all()
    total_entradas = sum(t.valor for t in todas if _is_entrada_real(t, cat_ti_id))
    total_saidas = sum(t.valor for t in todas if _is_saida_real(t, cat_ti_id))

    pag = query.order_by(Transacao.data.desc(), Transacao.id.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )

    return jsonify({
        'transacoes': [t.to_dict() for t in pag.items],
        'total': pag.total,
        'pages': pag.pages,
        'page': pag.page,
        'total_entradas': total_entradas,
        'total_saidas': total_saidas,
    })


@bp.route('/transacoes/exportar', methods=['GET'])
def exportar_transacoes():
    """Exporta transações em formato CSV."""
    import csv
    import io as csv_io

    query = Transacao.query
    mes = request.args.get('mes')
    if mes:
        try:
            inicio, fim = ano_mes_to_dates(mes)
            query = query.filter(Transacao.data >= inicio, Transacao.data < fim)
        except (ValueError, TypeError):
            pass

    transacoes = query.order_by(Transacao.data.desc()).all()

    output = csv_io.StringIO()
    writer = csv.writer(output, delimiter=';')
    writer.writerow(['Data', 'Descrição', 'Categoria', 'Conta', 'Valor (€)'])
    for t in transacoes:
        writer.writerow([
            t.data.strftime('%d/%m/%Y'),
            t.descricao,
            t.categoria.nome if t.categoria else '',
            t.conta,
            f'{t.valor / 100:.2f}'.replace('.', ','),
        ])

    output.seek(0)
    return Response(
        output.getvalue(),
        mimetype='text/csv',
        headers={'Content-Disposition': f'attachment; filename=transacoes_{mes or "todas"}.csv'},
    )


@bp.route('/transacoes', methods=['POST'])
def criar_transacao():
    data = request.get_json()
    if not data:
        return jsonify({'erro': 'Dados em falta.'}), 400

    # Validar campos obrigatórios
    for campo in ['descricao', 'valor', 'data']:
        if campo not in data or not data[campo]:
            return jsonify({'erro': f'Campo "{campo}" é obrigatório.'}), 400

    try:
        valor_float = float(data['valor'])
    except (ValueError, TypeError):
        return jsonify({'erro': 'Valor inválido.'}), 400

    if valor_float == 0:
        return jsonify({'erro': 'Valor não pode ser zero.'}), 400

    try:
        data_parsed = date.fromisoformat(data['data'])
    except (ValueError, TypeError):
        return jsonify({'erro': 'Data inválida. Usa o formato AAAA-MM-DD.'}), 400

    valor_centimos = int(round(valor_float * 100))
    if data.get('tipo') == 'saida' and valor_centimos > 0:
        valor_centimos = -valor_centimos

    t = Transacao(
        data=data_parsed,
        descricao=data['descricao'].strip(),
        valor=valor_centimos,
        categoria_id=data.get('categoria_id') or None,
        conta=data.get('conta', 'manual'),
        notas=data.get('notas'),
    )
    db.session.add(t)
    db.session.commit()
    return jsonify(t.to_dict()), 201


@bp.route('/transacoes/<int:t_id>', methods=['GET'])
def obter_transacao(t_id):
    t = Transacao.query.get_or_404(t_id)
    return jsonify(t.to_dict())


@bp.route('/transacoes/<int:t_id>', methods=['PUT'])
def editar_transacao(t_id):
    t = Transacao.query.get_or_404(t_id)
    data = request.get_json()
    antes = {
        'descricao': t.descricao, 'valor': t.valor, 'data': t.data.isoformat(),
        'categoria_id': t.categoria_id, 'conta': t.conta, 'notas': t.notas,
    }

    if 'descricao' in data:
        t.descricao = data['descricao']
    if 'data' in data:
        t.data = date.fromisoformat(data['data'])
    if 'valor' in data:
        valor_centimos = int(round(float(data['valor']) * 100))
        if data.get('tipo') == 'saida' and valor_centimos > 0:
            valor_centimos = -valor_centimos
        t.valor = valor_centimos
    if 'categoria_id' in data:
        t.categoria_id = data['categoria_id'] or None
    if 'conta' in data:
        t.conta = data['conta']
    if 'notas' in data:
        t.notas = data['notas']

    db.session.commit()

    if t.factura_cartao_id and t.valor != antes['valor']:
        recalcular_factura(t.factura_cartao_id)

    emit('transacao_editada', {
        'transacao_id': t.id, 'antes': antes,
        'depois': {
            'descricao': t.descricao, 'valor': t.valor, 'data': t.data.isoformat(),
            'categoria_id': t.categoria_id, 'conta': t.conta, 'notas': t.notas,
        },
    }, source='manual', data_evento=t.data)
    return jsonify(t.to_dict())


@bp.route('/transacoes/<int:t_id>', methods=['DELETE'])
def apagar_transacao(t_id):
    t = Transacao.query.get_or_404(t_id)
    snapshot = {
        'transacao_id': t.id, 'data': t.data.isoformat(), 'descricao': t.descricao,
        'valor_centimos': t.valor, 'categoria_id': t.categoria_id,
        'conta': t.conta, 'factura_cartao_id': t.factura_cartao_id,
    }
    factura_id = t.factura_cartao_id
    db.session.delete(t)
    db.session.commit()
    if factura_id:
        recalcular_factura(factura_id)
    emit('transacao_apagada', snapshot, source='manual', data_evento=date.fromisoformat(snapshot['data']))
    return jsonify({'ok': True})


def recalcular_factura(factura_id):
    """Recalcula valor_centimos da FacturaCartao com base nas transacoes ligadas."""
    f = db.session.get(FacturaCartao, factura_id)
    if not f:
        return
    soma = db.session.query(db.func.coalesce(db.func.sum(Transacao.valor), 0)).filter_by(
        factura_cartao_id=factura_id
    ).scalar() or 0
    f.valor_centimos = abs(int(soma))
    db.session.commit()


# ── Dashboard KPIs ──────────────────────────────────

@bp.route('/dashboard/patrimonio', methods=['GET'])
def dashboard_patrimonio():
    """Patrimônio líquido: Σ activos (à ordem, poupança, investimentos, corretora)
    − Σ passivos (dívidas em cartões de crédito).

    Devolve breakdown explícito para a UI distinguir activo de passivo.
    """

    CONTAS_NOMES = {
        'santander': 'Santander à ordem',
        'credito_santander': 'Cartão Santander',
        'bankinter': 'Bankinter à ordem',
        'bankinter_cc': 'Cartão Bankinter',
        'cetelem': 'Cartão Cetelem',
        'trade_republic': 'Trade Republic',
        'bpi': 'BPI ordem',
    }

    # 1. Saldos por conta (do último extracto importado)
    contas_asset = {}    # contas à ordem / poupança
    contas_credit = {}   # cartões de crédito
    activos_centimos = 0
    passivos_centimos = 0  # módulo da dívida (saldos credit < 0)
    saldo_favor_credit_centimos = 0  # caso raro: cartão com saldo positivo (cashback/pagto a mais)

    saldos = SaldoConta.query.all()
    for s in saldos:
        info = {
            'saldo': centimos_to_eur(s.saldo_centimos),
            'saldo_centimos': s.saldo_centimos,
            'nome': s.descritivo or CONTAS_NOMES.get(s.conta, s.conta),
            'tipo': s.tipo,
            'data': s.data_extrato.isoformat() if s.data_extrato else None,
        }
        if s.tipo == 'credit':
            contas_credit[s.conta] = info
            if s.saldo_centimos < 0:
                passivos_centimos += -s.saldo_centimos
            else:
                saldo_favor_credit_centimos += s.saldo_centimos
        else:
            contas_asset[s.conta] = info
            activos_centimos += s.saldo_centimos

    activos_liquidos = centimos_to_eur(activos_centimos + saldo_favor_credit_centimos)
    passivos_cc = centimos_to_eur(passivos_centimos)
    patrimonio_contas = round(activos_liquidos - passivos_cc, 2)
    total_contas = patrimonio_contas  # retrocompatibilidade do payload

    # 2. Valor da carteira de investimentos (preços atuais)
    valor_carteira = 0
    lucro_carteira = 0
    carteira_com_dados_mercado = False
    try:
        ativos = Ativo.query.filter_by(ativo=True).all()
        tickers = [a.ticker for a in ativos]
        precos = obter_precos(tickers) if tickers else {}
        eurusd = obter_taxa_cambio()

        for ativo in ativos:
            trans = TransacaoInvestimento.query.filter_by(ativo_id=ativo.id).all()
            qty = 0
            custo = 0
            for t in trans:
                if t.tipo == 'compra':
                    custo += t.quantidade * t.preco_unitario
                    qty += t.quantidade
                elif t.tipo == 'venda':
                    if qty > 0:
                        pm = custo / qty
                        custo -= t.quantidade * pm
                    qty -= t.quantidade
            if qty <= 0.0001:
                continue
            preco_info = precos.get(ativo.ticker, {})
            preco_atual = preco_info.get('preco', 0)
            val_atual = qty * preco_atual
            if ativo.moeda == 'USD' and eurusd > 0:
                val_atual /= eurusd
                custo_eur = custo / eurusd
            else:
                custo_eur = custo
            valor_carteira += val_atual
            lucro_carteira += (val_atual - custo_eur)
        carteira_com_dados_mercado = bool(precos)
    except Exception as e:
        logger.warning('Erro ao calcular carteira (dashboard): %s', e)
        valor_carteira = 0
        carteira_com_dados_mercado = False

    valor_carteira = round(valor_carteira, 2)
    lucro_carteira = round(lucro_carteira, 2)

    # 3. Saldo disponível nas corretoras
    saldo_corretoras = 0
    try:
        eurusd_corr = obter_taxa_cambio()
    except Exception as e:
        logger.warning('Erro ao obter taxa câmbio (corretoras): %s', e)
        eurusd_corr = 1.0
    for s in SaldoCorretora.query.all():
        if s.moeda == 'EUR':
            saldo_corretoras += s.saldo
        elif s.moeda == 'USD' and eurusd_corr > 0:
            saldo_corretoras += s.saldo / eurusd_corr
    saldo_corretoras = round(saldo_corretoras, 2)

    # Património Líquido = Activos − Passivos
    activos_totais = round(activos_liquidos + valor_carteira + saldo_corretoras, 2)
    patrimonio = round(activos_totais - passivos_cc, 2)

    # Para retrocompatibilidade da UI antiga, manter `detalhe` agregado
    detalhe = {**contas_asset, **contas_credit}

    return jsonify({
        'patrimonio_total': patrimonio,
        'patrimonio_liquido': patrimonio,
        'activos_liquidos': activos_liquidos,
        'passivos_cc': passivos_cc,
        'activos_totais': activos_totais,
        'contas_bancarias': {
            'total': total_contas,
            'activos': activos_liquidos,
            'passivos': passivos_cc,
            'detalhe': detalhe,
            'asset': contas_asset,
            'credit': contas_credit,
        },
        'investimentos': {
            'valor_carteira': valor_carteira,
            'lucro': lucro_carteira,
        },
        'saldo_corretoras': saldo_corretoras,
    })


@bp.route('/dashboard/patrimonio-mensal', methods=['GET'])
def patrimonio_mensal():
    """Evolução do património mês a mês — saldo histórico real, não fotografia actual.

    Algoritmo (por conta, em cêntimos):
      saldo_no_fim_mes = saldo_actual − Σ transacoes_dessa_conta_que_ocorreram_DEPOIS_do_fim_mes

    Aplicado a cada conta com sinal correcto (asset positivo, credit negativo).
    """

    meses = int(request.args.get('meses', 12))
    hoje = date.today()
    ano_mes_cursor = mes_financeiro_rotulo(hoje)
    labels_meses = []
    for _ in range(meses):
        labels_meses.append(ano_mes_cursor)
        ano_mes_cursor = mes_financeiro_anterior(ano_mes_cursor)
    labels_meses.reverse()  # do mais antigo para o mais recente
    cat_ti_id = _id_cat_transferencias_internas()

    # Saldo actual por conta (cêntimos)
    saldos_actuais = {}
    saldo_tipo = {}
    for sc in SaldoConta.query.all():
        saldos_actuais[sc.conta] = sc.saldo_centimos
        saldo_tipo[sc.conta] = sc.tipo

    # Pré-carregar todas as transações por conta, ordenadas por data
    todas_trans = Transacao.query.filter(Transacao.categoria_id != cat_ti_id).all()
    trans_por_conta = {}
    for t in todas_trans:
        trans_por_conta.setdefault(t.conta, []).append(t)

    # Pré-carregar todas as TransacaoInvestimento — evita N queries dentro do loop de meses
    todas_ti = TransacaoInvestimento.query.order_by(TransacaoInvestimento.data).all()

    # Pré-carregar saldo corretoras — snapshot actual, igual para todos os meses
    saldo_corr_actual = sum(sc.saldo for sc in SaldoCorretora.query.all() if sc.moeda == 'EUR')

    resultado = []
    for k in labels_meses:
        a, m = map(int, k.split('-'))
        _, fim_mes = ano_mes_to_dates(k)

        # 1. Saldos por conta no fim do mês — partir do actual e desfazer transacções posteriores
        activos_centimos = 0
        passivos_centimos = 0
        for conta, saldo_actual_cent in saldos_actuais.items():
            posteriores = sum(
                t.valor for t in trans_por_conta.get(conta, [])
                if t.data >= fim_mes
            )
            saldo_no_mes_cent = saldo_actual_cent - posteriores
            if saldo_tipo.get(conta) == 'credit':
                if saldo_no_mes_cent < 0:
                    passivos_centimos += -saldo_no_mes_cent
                else:
                    activos_centimos += saldo_no_mes_cent
            else:
                activos_centimos += saldo_no_mes_cent

        # Contas presentes no histórico de transações mas sem SaldoConta
        for conta, lst in trans_por_conta.items():
            if conta in saldos_actuais:
                continue
            saldo_no_mes_cent = sum(t.valor for t in lst if t.data < fim_mes)
            activos_centimos += saldo_no_mes_cent

        saldo_contas_eur = centimos_to_eur(activos_centimos - passivos_centimos)

        # 2. Custo investido até ao fim do mês
        custos_por_ativo = {}
        qtds_por_ativo = {}
        for t in todas_ti:
            if t.data >= fim_mes:
                continue
            aid = t.ativo_id
            custos_por_ativo.setdefault(aid, 0)
            qtds_por_ativo.setdefault(aid, 0)
            if t.tipo == 'compra':
                custos_por_ativo[aid] += t.quantidade * t.preco_unitario
                qtds_por_ativo[aid] += t.quantidade
            elif t.tipo == 'venda':
                if qtds_por_ativo[aid] > 0:
                    pm = custos_por_ativo[aid] / qtds_por_ativo[aid]
                    custos_por_ativo[aid] -= t.quantidade * pm
                qtds_por_ativo[aid] -= t.quantidade
        valor_invest = sum(c for c in custos_por_ativo.values() if c > 0)

        # 3. Saldo corretoras — usar snapshot actual pré-carregado
        saldo_corr = saldo_corr_actual

        patrimonio = round(saldo_contas_eur + valor_invest + saldo_corr, 2)

        resultado.append({
            'mes': date(a, m, 1).strftime('%b'),
            'mes_ano': f'{a}-{m:02d}',
            'patrimonio': patrimonio,
            'contas': round(saldo_contas_eur, 2),
            'activos_liquidos': centimos_to_eur(activos_centimos),
            'passivos_cc': centimos_to_eur(passivos_centimos),
            'investimentos': round(valor_invest, 2),
            'corretoras': round(saldo_corr, 2),
        })

    return jsonify(resultado)


@bp.route('/dashboard/kpis', methods=['GET'])
def dashboard_kpis():
    """KPIs financeiros. Sem parâmetro = ano inteiro. Com ?mes=AAAA-MM = mês específico."""
    hoje = date.today()
    mes_param = request.args.get('mes')

    if mes_param:
        # Mês específico (financeiro)
        try:
            inicio, fim = ano_mes_to_dates(mes_param)
        except (ValueError, TypeError):
            inicio, fim = ano_mes_to_dates(mes_financeiro_rotulo(hoje))
        label = 'mes'
    else:
        # Ano inteiro (ano corrente)
        inicio = date(hoje.year, 1, 1)
        fim = date(hoje.year + 1, 1, 1)
        label = 'ano'

    cat_ti_id = _id_cat_transferencias_internas()

    transacoes = Transacao.query.filter(
        Transacao.data >= inicio,
        Transacao.data < fim,
    ).all()

    # Excluir transferências internas dos totais
    total_entradas = sum(t.valor for t in transacoes if _is_entrada_real(t, cat_ti_id))
    total_saidas = sum(t.valor for t in transacoes if _is_saida_real(t, cat_ti_id))
    saldo = total_entradas + total_saidas

    # Período anterior para comparação
    delta = fim - inicio
    inicio_ant = inicio - delta
    fim_ant = inicio

    transacoes_ant = Transacao.query.filter(
        Transacao.data >= inicio_ant,
        Transacao.data < fim_ant,
    ).all()
    saldo_ant = sum(t.valor for t in transacoes_ant)

    var_saldo = 0
    if saldo_ant != 0:
        var_saldo = round((saldo - saldo_ant) / abs(saldo_ant) * 100, 1)

    return jsonify({
        'total_entradas': total_entradas / 100,
        'total_saidas': abs(total_saidas) / 100,
        'saldo': saldo / 100,
        'var_saldo': var_saldo,
        'periodo': label,
        'valor_carteira': 0,
    })


@bp.route('/dashboard/saldo-mensal', methods=['GET'])
def saldo_mensal():
    meses = int(request.args.get('meses', 6))
    hoje = date.today()
    ano_mes_cursor = mes_financeiro_rotulo(hoje)
    labels_meses = []
    for _ in range(meses):
        labels_meses.append(ano_mes_cursor)
        ano_mes_cursor = mes_financeiro_anterior(ano_mes_cursor)
    labels_meses.reverse()

    resultado = []
    for k in labels_meses:
        a, m = map(int, k.split('-'))
        inicio, fim = ano_mes_to_dates(k)

        transacoes = Transacao.query.filter(
            Transacao.data >= inicio,
            Transacao.data < fim,
        ).all()

        cat_ti_id = _id_cat_transferencias_internas()
        entradas = sum(t.valor for t in transacoes if _is_entrada_real(t, cat_ti_id))
        saidas = sum(t.valor for t in transacoes if _is_saida_real(t, cat_ti_id))
        resultado.append({
            'mes': date(a, m, 1).strftime('%b'),
            'ano': a,
            'saldo': (entradas + saidas) / 100,
            'entradas': entradas / 100,
            'saidas': abs(saidas) / 100,
        })

    return jsonify(resultado)


@bp.route('/dashboard/gastos-categoria', methods=['GET'])
def gastos_categoria():
    mes_param = request.args.get('mes')
    if mes_param:
        try:
            inicio_mes, fim_mes = ano_mes_to_dates(mes_param)
        except (ValueError, TypeError):
            inicio_mes, fim_mes = ano_mes_to_dates(mes_financeiro_rotulo(date.today()))
    else:
        inicio_mes, fim_mes = ano_mes_to_dates(mes_financeiro_rotulo(date.today()))

    cat_ti_id = _id_cat_transferencias_internas()
    transacoes = Transacao.query.filter(
        Transacao.data >= inicio_mes,
        Transacao.data < fim_mes,
    ).all()

    por_cat = {}
    for t in transacoes:
        if not _is_saida_real(t, cat_ti_id):
            continue
        nome = t.categoria.nome if t.categoria else 'Sem categoria'
        cor = t.categoria.cor if t.categoria else '#64748b'
        if nome not in por_cat:
            por_cat[nome] = {'nome': nome, 'cor': cor, 'total': 0}
        por_cat[nome]['total'] += abs(t.valor)

    resultado = sorted(por_cat.values(), key=lambda x: x['total'], reverse=True)
    total_geral = sum(r['total'] for r in resultado)

    for r in resultado:
        r['total'] = r['total'] / 100
        r['percentagem'] = round(r['total'] / (total_geral / 100) * 100, 1) if total_geral > 0 else 0

    return jsonify(resultado)


@bp.route('/dashboard/ultimas-transacoes', methods=['GET'])
def ultimas_transacoes():
    limite = request.args.get('limite', 10, type=int)
    transacoes = Transacao.query.order_by(
        Transacao.data.desc(), Transacao.id.desc()
    ).limit(limite).all()
    return jsonify([t.to_dict() for t in transacoes])


@bp.route('/dashboard/insights', methods=['GET'])
def dashboard_insights():
    """Gera insights financeiros: taxa de poupança, top gastos, tendências, sugestões."""
    cat_transf_id = _id_cat_transferencias_internas()
    hoje = date.today()

    # Últimos 3 meses financeiros completos (excluindo o actual)
    meses_analise = []
    cursor = mes_financeiro_rotulo(hoje)
    for _ in range(3):
        cursor = mes_financeiro_anterior(cursor)
        meses_analise.append(cursor)

    insights = {'taxa_poupanca': None, 'top_gastos': [], 'tendencias': [], 'sugestoes': []}

    # Pré-carregar categorias numa só query — elimina N+1
    cats_map = {c.id: c for c in Categoria.query.all()}

    # Taxa de poupança (último mês completo) — range de datas usa índice
    ultimo_ano_mes = meses_analise[0]
    ini, fim = ano_mes_to_dates(ultimo_ano_mes)
    trans_mes = Transacao.query.filter(
        Transacao.data >= ini, Transacao.data < fim,
    ).all()

    entradas_cent = float(sum(t.valor for t in trans_mes if _is_entrada_real(t, cat_transf_id)))
    saidas_cent = abs(float(sum(t.valor for t in trans_mes if _is_saida_real(t, cat_transf_id))))
    entradas = entradas_cent / 100
    saidas = saidas_cent / 100

    if entradas > 0:
        taxa = round(((entradas - saidas) / entradas) * 100, 1)
        insights['taxa_poupanca'] = {
            'percentagem': taxa,
            'entradas': round(entradas, 2),
            'saidas': round(saidas, 2),
            'poupanca': round(entradas - saidas, 2),
            'mes': ultimo_ano_mes,
        }

    # Top 5 categorias — sem N+1 (cats_map já em memória)
    gastos_por_cat = {}
    for t in trans_mes:
        if not _is_saida_real(t, cat_transf_id):
            continue
        cat = cats_map.get(t.categoria_id)
        if not cat or cat.tipo != 'saida':
            continue
        if cat.id not in gastos_por_cat:
            gastos_por_cat[cat.id] = {'nome': cat.nome, 'cor': cat.cor, 'icone': cat.icone, 'total': 0}
        gastos_por_cat[cat.id]['total'] += abs(float(t.valor))

    top_gastos_list = sorted(gastos_por_cat.values(), key=lambda x: x['total'], reverse=True)[:5]
    insights['top_gastos'] = [{
        'nome': g['nome'], 'cor': g['cor'], 'icone': g['icone'],
        'total': round(g['total'] / 100, 2),
    } for g in top_gastos_list]

    # Tendência 3 meses — 1 query cobre tudo
    meses_ordenados = sorted(meses_analise)
    ini_total, _ = ano_mes_to_dates(meses_ordenados[0])
    _, fim_total = ano_mes_to_dates(meses_ordenados[-1])
    todas_3m = Transacao.query.filter(
        Transacao.data >= ini_total, Transacao.data < fim_total,
    ).all()

    for k in meses_analise:
        ini_m, fim_m = ano_mes_to_dates(k)
        trans_periodo = [t for t in todas_3m if ini_m <= t.data < fim_m]
        total_saidas_periodo = sum(t.valor for t in trans_periodo if _is_saida_real(t, cat_transf_id))
        insights['tendencias'].append({
            'mes': k,
            'total_gastos': round(abs(float(total_saidas_periodo)) / 100, 2),
        })
    insights['tendencias'].reverse()

    # Sugestões
    sugestoes = []
    if insights['taxa_poupanca']:
        taxa = insights['taxa_poupanca']['percentagem']
        if taxa < 0:
            sugestoes.append({'tipo': 'alerta', 'titulo': 'Gastas mais do que ganhas',
                'texto': f'No último mês gastaste {abs(taxa):.0f}% mais do que recebeste. Revê os gastos não essenciais.'})
        elif taxa < 10:
            sugestoes.append({'tipo': 'aviso', 'titulo': 'Taxa de poupança baixa',
                'texto': f'A tua taxa de poupança é {taxa:.0f}%. O ideal é poupar pelo menos 20% do rendimento.'})
        elif taxa >= 20:
            sugestoes.append({'tipo': 'positivo', 'titulo': 'Boa taxa de poupança',
                'texto': f'Estás a poupar {taxa:.0f}% do rendimento — acima da meta de 20%. Continua assim!'})

    if len(insights['tendencias']) >= 2:
        t = insights['tendencias']
        if t[-1]['total_gastos'] > t[-2]['total_gastos'] * 1.15:
            aumento = ((t[-1]['total_gastos'] - t[-2]['total_gastos']) / t[-2]['total_gastos'] * 100) if t[-2]['total_gastos'] else 0
            sugestoes.append({'tipo': 'aviso', 'titulo': 'Gastos em aumento',
                'texto': f'Os gastos subiram {aumento:.0f}% face ao mês anterior. Verifica se há despesas extraordinárias.'})
        elif t[-1]['total_gastos'] < t[-2]['total_gastos'] * 0.85:
            sugestoes.append({'tipo': 'positivo', 'titulo': 'Gastos em queda',
                'texto': 'Os gastos desceram significativamente face ao mês anterior. Bom trabalho!'})

    if insights['top_gastos']:
        maior = insights['top_gastos'][0]
        if saidas > 0:
            pct_maior = round(maior['total'] / saidas * 100, 0)
            if pct_maior > 40:
                sugestoes.append({'tipo': 'aviso', 'titulo': f'{maior["nome"]} domina os gastos',
                    'texto': f'{maior["nome"]} representa {pct_maior:.0f}% das despesas. Considera se há margem para reduzir.'})

    sem_cat = Transacao.query.filter(
        (Transacao.categoria_id == None) | (Transacao.categoria_id == 0)
    ).count()
    if sem_cat > 0:
        sugestoes.append({'tipo': 'info', 'titulo': f'{sem_cat} transações sem categoria',
            'texto': 'Categoriza estas transações para teres uma visão completa dos teus gastos.'})

    insights['sugestoes'] = sugestoes
    return jsonify(insights)


# ── Importação de extratos ──────────────────────────

@bp.route('/importar/extrato', methods=['POST'])
def importar_extrato():
    if 'ficheiro' not in request.files:
        return jsonify({'erro': 'Nenhum ficheiro enviado.'}), 400

    ficheiro = request.files['ficheiro']
    banco = request.form.get('banco', 'santander')

    # Ler conteúdo e calcular hash
    conteudo = ficheiro.read()
    file_hash = hashlib.sha256(conteudo).hexdigest()

    # Verificar se já foi importado
    existente = Importacao.query.filter_by(hash_ficheiro=file_hash).first()
    if existente:
        return jsonify({
            'erro': f'Este ficheiro já foi importado em {existente.importada_em.strftime("%d/%m/%Y %H:%M")} ({existente.num_transacoes} transações).',
        }), 400

    # Recriar ficheiro para o parser
    import io
    ficheiro_fake = io.BytesIO(conteudo)
    ficheiro_fake.filename = ficheiro.filename

    from ..services.parsers import parse_extrato
    try:
        resultado = parse_extrato(ficheiro_fake, banco)
        return jsonify({
            'linhas': resultado['linhas'],
            'saldo_final': resultado.get('saldo_final'),
            'data_extrato': resultado.get('data_extrato'),
            'banco_detectado': resultado.get('banco_detectado'),
            'iban_detectado': resultado.get('iban_detectado'),
            'hash': file_hash,
            'nome_ficheiro': ficheiro.filename,
        })
    except Exception as e:
        return jsonify({'erro': str(e)}), 400


@bp.route('/importar/confirmar', methods=['POST'])
def confirmar_importacao():
    """Confirma importação de extrato.

    Reconciliação interna (Fase 1): se possível, valida que
       saldo_anterior_extracto + Σ_novas_transações == saldo_final_extracto
    Devolve `warning` no payload se houver desvio > €0.01.
    Comparação de datas como `date`, nunca como string.
    """

    data = request.get_json()
    linhas = data.get('linhas', [])
    conta = data.get('conta', 'manual')
    file_hash = data.get('hash')
    nome_ficheiro = data.get('nome_ficheiro', 'extrato')

    # Parse data_extrato como date (não string)
    raw_data_ext = data.get('data_extrato')
    data_ext = None
    if raw_data_ext:
        if isinstance(raw_data_ext, date):
            data_ext = raw_data_ext
        else:
            try:
                data_ext = date.fromisoformat(raw_data_ext)
            except (ValueError, TypeError):
                data_ext = None

    saldo_final = data.get('saldo_final')

    try:
        imp = None
        if file_hash:
            imp = Importacao(
                nome_ficheiro=nome_ficheiro,
                tipo='extrato',
                banco=conta,
                num_transacoes=0,
                hash_ficheiro=file_hash,
            )
            db.session.add(imp)
            db.session.flush()

        soma_novas_centimos = 0
        importadas = 0
        ids_novas = []
        for linha in linhas:
            valor_centimos = eur_to_centimos(linha['valor'])
            soma_novas_centimos += valor_centimos
            data_trans = date.fromisoformat(linha['data'])
            categoria_manual = linha.get('categoria_id') or None
            t = Transacao(
                data=data_trans,
                descricao=linha['descricao'],
                valor=valor_centimos,
                categoria_id=categoria_manual,
                conta=conta,
                importada=True,
                importacao_id=imp.id if imp else None,
            )
            db.session.add(t)
            db.session.flush()
            if categoria_manual:
                aprender_regra(t.descricao, categoria_manual, origem='manual', confianca=100)
            ids_novas.append((t.id, t.data, valor_centimos, t.descricao, t.categoria_id))
            importadas += 1

        if imp:
            imp.num_transacoes = importadas

        warning = None
        if saldo_final is not None:
            saldo_final_centimos = eur_to_centimos(saldo_final)
            saldo_reg = SaldoConta.query.filter_by(conta=conta).first()
            saldo_anterior_centimos = saldo_reg.saldo_centimos if saldo_reg else 0

            # Reconciliação interna (eixo temporal — só faz sentido se houver saldo
            # anterior conhecido e novo extracto for posterior)
            pode_reconciliar = (
                saldo_reg is not None
                and saldo_reg.data_extrato is not None
                and data_ext is not None
                and data_ext > saldo_reg.data_extrato
            )
            if pode_reconciliar:
                esperado = saldo_anterior_centimos + soma_novas_centimos
                delta = saldo_final_centimos - esperado
                if abs(delta) > 1:  # tolerância 1 cêntimo
                    warning = {
                        'tipo': 'reconciliacao_temporal',
                        'mensagem': (
                            f'Saldo anterior {centimos_to_eur(saldo_anterior_centimos)} € + '
                            f'movimentos {centimos_to_eur(soma_novas_centimos)} € = '
                            f'{centimos_to_eur(esperado)} €, mas extracto diz {centimos_to_eur(saldo_final_centimos)} €. '
                            f'Gap de {centimos_to_eur(delta)} € (provável: comissão omitida, juros, ou extracto parcial).'
                        ),
                        'delta_eur': centimos_to_eur(delta),
                    }

            # Actualizar SaldoConta — bloqueia se data_ext ausente E já existe registo (regressão)
            if saldo_reg:
                if data_ext is None:
                    if saldo_reg.data_extrato is None:
                        saldo_reg.saldo_centimos = saldo_final_centimos
                        saldo_reg.saldo = centimos_to_eur(saldo_final_centimos)
                        saldo_reg.atualizado_em = datetime.utcnow()
                else:
                    if saldo_reg.data_extrato is None or data_ext >= saldo_reg.data_extrato:
                        saldo_reg.saldo_centimos = saldo_final_centimos
                        saldo_reg.saldo = centimos_to_eur(saldo_final_centimos)
                        saldo_reg.data_extrato = data_ext
                        saldo_reg.atualizado_em = datetime.utcnow()
            else:
                descritivo, tipo = CONTAS_CONHECIDAS.get(conta, (None, 'asset'))
                saldo_reg = SaldoConta(
                    conta=conta,
                    saldo=centimos_to_eur(saldo_final_centimos),
                    saldo_centimos=saldo_final_centimos,
                    tipo=tipo,
                    descritivo=descritivo,
                    data_extrato=data_ext,
                )
                db.session.add(saldo_reg)

        db.session.commit()

        # Emitir eventos para cada nova transação (event sourcing — Fase 4)
        for tid, dta, val, desc, cat_id in ids_novas:
            emit('transacao_importada', {
                'transacao_id': tid, 'data': dta.isoformat(),
                'descricao': desc, 'valor_centimos': val,
                'categoria_id': cat_id, 'conta': conta,
                'importacao_id': imp.id if imp else None, 'tipo': 'normal',
            }, source='parser', data_evento=dta)

        # Snapshot saldo + evento (Fase 4)
        if saldo_final is not None and data_ext is not None:
            existe_snap = SnapshotSaldo.query.filter_by(
                conta=conta, data=data_ext, origem='extracto',
            ).first()
            if not existe_snap:
                db.session.add(SnapshotSaldo(
                    conta=conta, data=data_ext,
                    saldo_centimos=eur_to_centimos(saldo_final),
                    origem='extracto', importacao_id=imp.id if imp else None,
                ))
                db.session.commit()
            emit('snapshot_saldo', {
                'conta': conta, 'data': data_ext.isoformat(),
                'saldo_centimos': eur_to_centimos(saldo_final), 'origem': 'extracto',
            }, source='parser', data_evento=data_ext)

        # Cartão de crédito → criar factura + tentar pairing automático (Fase 3)
        factura_info = None
        pairing_info = None
        if conta in CONTAS_CARTAO and saldo_final is not None and data_ext is not None:
            valor_factura_cent = abs(eur_to_centimos(saldo_final))
            if valor_factura_cent > 0:
                f = criar_factura_de_extracto(
                    cartao=conta,
                    data_fecho=data_ext,
                    valor_centimos=valor_factura_cent,
                    importacao_id=imp.id if imp else None,
                    transacoes_ids=[tid for tid, *_ in ids_novas],
                )
                if f:
                    factura_info = f.to_dict()
                    emit('factura_cartao_emitida', {
                        'factura_id': f.id, 'cartao': f.cartao,
                        'data_fecho': f.data_fecho.isoformat(),
                        'data_debito': f.data_debito.isoformat() if f.data_debito else None,
                        'valor_centimos': f.valor_centimos,
                        'importacao_id': f.importacao_id,
                    }, source='parser', data_evento=f.data_fecho)
                    pairing_info = pairing_automatico()

        # Contas próprias (à ordem/investimento) → tentar parear transferências entre elas
        transferencias_info = None
        if conta in CONTAS_PROPRIAS_TRANSFERENCIA:
            from ..services.transferencias import pairing_automatico as pairing_automatico_transferencias
            transferencias_info = pairing_automatico_transferencias()

        payload = {'importadas': importadas}
        if warning:
            payload['warning'] = warning
        if factura_info:
            payload['factura'] = factura_info
        if pairing_info:
            payload['pairing'] = pairing_info
        if transferencias_info:
            payload['transferencias'] = transferencias_info
        return jsonify(payload)
    except Exception as e:
        db.session.rollback()
        return jsonify({'erro': f'Erro ao importar: {str(e)}'}), 500


@bp.route('/importar/xtb', methods=['POST'])
def importar_xtb():
    if 'ficheiro' not in request.files:
        return jsonify({'erro': 'Nenhum ficheiro enviado.'}), 400

    ficheiro = request.files['ficheiro']

    conteudo = ficheiro.read()
    file_hash = hashlib.sha256(conteudo).hexdigest()

    existente = Importacao.query.filter_by(hash_ficheiro=file_hash).first()
    if existente:
        return jsonify({
            'erro': f'Este ficheiro já foi importado em {existente.importada_em.strftime("%d/%m/%Y %H:%M")} ({existente.num_transacoes} transações).',
        }), 400

    import io
    ficheiro_fake = io.BytesIO(conteudo)
    ficheiro_fake.filename = ficheiro.filename

    from ..services.parsers import parse_xtb
    try:
        resultado = parse_xtb(ficheiro_fake)
        resultado['hash'] = file_hash
        resultado['nome_ficheiro'] = ficheiro.filename
        return jsonify(resultado)
    except Exception as e:
        return jsonify({'erro': str(e)}), 400


@bp.route('/importar/xtb/confirmar', methods=['POST'])
def confirmar_importacao_xtb():
    data = request.get_json()
    linhas = data.get('linhas', [])
    file_hash = data.get('hash')
    nome_ficheiro = data.get('nome_ficheiro', 'xtb')

    imp = None
    if file_hash:
        imp = Importacao(
            nome_ficheiro=nome_ficheiro,
            tipo='xtb',
            banco='xtb',
            num_transacoes=0,
            hash_ficheiro=file_hash,
        )
        db.session.add(imp)
        db.session.flush()

    importadas = 0
    ativos_criados = 0

    for linha in linhas:
        ticker = linha.get('ticker', '').strip()
        if not ticker:
            continue

        tipo = linha.get('tipo', 'compra')
        if tipo == 'dividendo':
            continue

        # Criar ou encontrar o ativo
        ativo = Ativo.query.filter_by(ticker=ticker).first()
        if not ativo:
            moeda = 'USD' if ticker.endswith('.US') else 'EUR'
            nome = linha.get('nome', ticker)
            if nome == 'nan' or not nome or nome == ticker:
                nome = ticker
            ativo = Ativo(
                ticker=ticker,
                nome=nome,
                tipo='etf' if any(x in ticker for x in ['EUNL', 'SXR8', 'XAIX', 'GOAI', 'EXUS', 'SEC0', 'VVSM', 'IMAE']) else 'acao',
                moeda=moeda,
            )
            db.session.add(ativo)
            db.session.flush()
            ativos_criados += 1
        else:
            # Atualizar nome se o existente é só o ticker
            nome = linha.get('nome', '')
            if nome and nome != 'nan' and nome != ativo.ticker and ativo.nome == ativo.ticker:
                ativo.nome = nome

        data_trans = date.fromisoformat(linha['data'])
        qty = float(linha['quantidade'])
        preco = float(linha['preco'])

        t = TransacaoInvestimento(
            ativo_id=ativo.id,
            data=data_trans,
            tipo=tipo,
            quantidade=qty,
            preco_unitario=preco,
            moeda=ativo.moeda,
            comissao=0,
            notas=linha.get('comment', ''),
            importacao_id=imp.id if imp else None,
        )
        db.session.add(t)
        importadas += 1

    # Guardar saldo da conta se disponível
    saldo_val = data.get('saldo')
    moeda_conta = data.get('moeda_conta', 'EUR')
    if saldo_val is not None:
        saldo_reg = SaldoCorretora.query.filter_by(corretora='xtb', moeda=moeda_conta).first()
        if saldo_reg:
            saldo_reg.saldo = float(saldo_val)
            saldo_reg.atualizado_em = datetime.utcnow()
        else:
            saldo_reg = SaldoCorretora(corretora='xtb', moeda=moeda_conta, saldo=float(saldo_val))
            db.session.add(saldo_reg)

    if imp:
        imp.num_transacoes = importadas
        if importadas == 0:
            db.session.delete(imp)

    db.session.commit()
    return jsonify({
        'importadas': importadas,
        'ativos_criados': ativos_criados,
        'saldo_guardado': saldo_val is not None,
    })


@bp.route('/investimentos/saldo', methods=['POST'])
def atualizar_saldo_corretora():
    """Atualiza manualmente o saldo disponível na corretora."""
    data = request.get_json()
    moeda = data.get('moeda', 'EUR')
    saldo = data.get('saldo')
    if saldo is None:
        return jsonify({'erro': 'Saldo não fornecido'}), 400

    saldo_reg = SaldoCorretora.query.filter_by(corretora='xtb', moeda=moeda).first()
    if saldo_reg:
        saldo_reg.saldo = float(saldo)
        saldo_reg.atualizado_em = datetime.utcnow()
    else:
        saldo_reg = SaldoCorretora(corretora='xtb', moeda=moeda, saldo=float(saldo))
        db.session.add(saldo_reg)
    db.session.commit()
    return jsonify({'ok': True, 'moeda': moeda, 'saldo': float(saldo)})


# ── Histórico de importações ───────────────────────

@bp.route('/importacoes', methods=['GET'])
def listar_importacoes():
    imps = Importacao.query.order_by(Importacao.importada_em.desc()).all()
    return jsonify([i.to_dict() for i in imps])


@bp.route('/importacoes/<int:imp_id>', methods=['DELETE'])
def apagar_importacao(imp_id):
    imp = Importacao.query.get_or_404(imp_id)

    # Apagar transações financeiras associadas
    trans_apagadas = Transacao.query.filter_by(importacao_id=imp.id).delete()

    # Apagar transações de investimento associadas
    invest_apagadas = TransacaoInvestimento.query.filter_by(importacao_id=imp.id).delete()

    db.session.delete(imp)
    db.session.commit()
    return jsonify({
        'ok': True,
        'transacoes_apagadas': trans_apagadas,
        'investimentos_apagados': invest_apagadas,
    })


# ── Workolic Recomendações (arquivo de PDFs, sem resumo nem extracção) ──

@bp.route('/workolic', methods=['GET'])
def api_workolic_listar():
    docs = DocumentoWorkolic.query.order_by(DocumentoWorkolic.criado_em.desc()).all()
    return jsonify([d.to_dict() for d in docs])


@bp.route('/workolic/importar', methods=['POST'])
def api_workolic_importar():
    if 'ficheiro' not in request.files:
        return jsonify({'erro': 'Nenhum ficheiro enviado (campo "ficheiro").'}), 400

    ficheiro = request.files['ficheiro']
    conteudo = ficheiro.read()
    if not conteudo:
        return jsonify({'erro': 'Ficheiro vazio.'}), 400
    file_hash = hashlib.sha256(conteudo).hexdigest()

    existente = DocumentoWorkolic.query.filter_by(hash_ficheiro=file_hash).first()
    if existente:
        return jsonify({'erro': f'Este ficheiro já foi importado em {existente.criado_em.strftime("%d/%m/%Y %H:%M")}.'}), 400

    doc = DocumentoWorkolic(nome_ficheiro=ficheiro.filename or 'workolic.pdf', hash_ficheiro=file_hash)
    db.session.add(doc)
    db.session.commit()
    return jsonify(doc.to_dict())


@bp.route('/workolic/<int:doc_id>', methods=['PUT'])
def api_workolic_renomear(doc_id):
    doc = DocumentoWorkolic.query.get_or_404(doc_id)
    nome = (request.get_json() or {}).get('nome_ficheiro', '').strip()
    if not nome:
        return jsonify({'erro': 'Nome não pode ficar vazio.'}), 400
    doc.nome_ficheiro = nome
    db.session.commit()
    return jsonify(doc.to_dict())


@bp.route('/workolic/<int:doc_id>', methods=['DELETE'])
def api_workolic_apagar(doc_id):
    doc = DocumentoWorkolic.query.get_or_404(doc_id)
    db.session.delete(doc)
    db.session.commit()
    return jsonify({'ok': True})


@bp.route('/workolic/<int:doc_id>/ficheiro', methods=['GET'])
def api_workolic_ficheiro(doc_id):
    # Em dev o PDF nunca é arquivado (sem Supabase Storage) — só disponível em produção.
    return jsonify({'erro': 'Ficheiro só disponível em produção (arquivado no Supabase Storage).'}), 404


# ── Casa: Inventário ─────────────────────────────────

@bp.route('/casa/inventario', methods=['GET'])
def api_casa_inventario_listar():
    itens = ItemInventario.query.order_by(ItemInventario.local, ItemInventario.categoria, ItemInventario.artigo).all()
    return jsonify([i.to_dict() for i in itens])


@bp.route('/casa/inventario', methods=['POST'])
def api_casa_inventario_criar():
    dados = request.get_json() or {}
    if not dados.get('artigo') or not dados.get('local'):
        return jsonify({'erro': 'Artigo e local são obrigatórios.'}), 400
    item = ItemInventario(
        local=dados['local'], categoria=dados.get('categoria', 'Outros'), artigo=dados['artigo'],
        quantidade=float(dados.get('quantidade', 0)), unidade=dados.get('unidade', 'un.'),
        quantidade_minima=(float(dados['quantidade_minima']) if dados.get('quantidade_minima') not in (None, '') else None),
        estado=dados.get('estado', 'OK'), notas=dados.get('notas'),
    )
    item.estado = item.calcular_estado()
    db.session.add(item)
    db.session.commit()
    return jsonify(item.to_dict())


@bp.route('/casa/inventario/<int:item_id>', methods=['PUT'])
def api_casa_inventario_editar(item_id):
    item = ItemInventario.query.get_or_404(item_id)
    dados = request.get_json() or {}
    for campo in ('local', 'categoria', 'artigo', 'unidade', 'estado', 'notas'):
        if campo in dados:
            setattr(item, campo, dados[campo])
    if 'quantidade' in dados:
        item.quantidade = float(dados['quantidade'])
    if 'quantidade_minima' in dados:
        item.quantidade_minima = float(dados['quantidade_minima']) if dados['quantidade_minima'] not in (None, '') else None
    item.estado = item.calcular_estado()
    db.session.commit()
    return jsonify(item.to_dict())


@bp.route('/casa/inventario/<int:item_id>', methods=['DELETE'])
def api_casa_inventario_apagar(item_id):
    item = ItemInventario.query.get_or_404(item_id)
    db.session.delete(item)
    db.session.commit()
    return jsonify({'ok': True})


# ── Casa: Receitas ───────────────────────────────────

@bp.route('/casa/receitas', methods=['GET'])
def api_casa_receitas_listar():
    receitas = Receita.query.order_by(Receita.nome).all()
    return jsonify([r.to_dict() for r in receitas])


@bp.route('/casa/receitas', methods=['POST'])
def api_casa_receitas_criar():
    dados = request.get_json() or {}
    if not dados.get('nome'):
        return jsonify({'erro': 'Nome da receita é obrigatório.'}), 400
    receita = Receita(
        nome=dados['nome'], acompanhamento=dados.get('acompanhamento'),
        porcoes_base=int(dados.get('porcoes_base', 2)), notas=dados.get('notas'),
        link_cookidoo=dados.get('link_cookidoo'),
    )
    for ing in dados.get('ingredientes', []):
        if not ing.get('nome'):
            continue
        receita.ingredientes.append(ReceitaIngrediente(
            nome=ing['nome'], quantidade=float(ing.get('quantidade', 0)), unidade=ing.get('unidade', 'un.'),
        ))
    db.session.add(receita)
    db.session.commit()
    return jsonify(receita.to_dict())


@bp.route('/casa/receitas/<int:receita_id>', methods=['PUT'])
def api_casa_receitas_editar(receita_id):
    receita = Receita.query.get_or_404(receita_id)
    dados = request.get_json() or {}
    if 'nome' in dados:
        receita.nome = dados['nome']
    if 'acompanhamento' in dados:
        receita.acompanhamento = dados['acompanhamento']
    if 'porcoes_base' in dados:
        receita.porcoes_base = int(dados['porcoes_base'])
    if 'notas' in dados:
        receita.notas = dados['notas']
    if 'link_cookidoo' in dados:
        receita.link_cookidoo = dados['link_cookidoo']
    if 'ingredientes' in dados:
        receita.ingredientes.clear()
        for ing in dados['ingredientes']:
            if not ing.get('nome'):
                continue
            receita.ingredientes.append(ReceitaIngrediente(
                nome=ing['nome'], quantidade=float(ing.get('quantidade', 0)), unidade=ing.get('unidade', 'un.'),
            ))
    db.session.commit()
    return jsonify(receita.to_dict())


@bp.route('/casa/receitas/<int:receita_id>', methods=['DELETE'])
def api_casa_receitas_apagar(receita_id):
    receita = Receita.query.get_or_404(receita_id)
    db.session.delete(receita)
    db.session.commit()
    return jsonify({'ok': True})


# ── Casa: Plano de refeições ─────────────────────────

@bp.route('/casa/refeicoes', methods=['GET'])
def api_casa_refeicoes_listar():
    mes = request.args.get('mes')  # YYYY-MM
    query = RefeicaoPlaneada.query
    if mes:
        ano, mm = (int(x) for x in mes.split('-'))
        import calendar as _cal
        primeiro = date(ano, mm, 1)
        ultimo = date(ano, mm, _cal.monthrange(ano, mm)[1])
        query = query.filter(RefeicaoPlaneada.data >= primeiro, RefeicaoPlaneada.data <= ultimo)
    refeicoes = query.order_by(RefeicaoPlaneada.data, RefeicaoPlaneada.tipo).all()
    return jsonify([r.to_dict() for r in refeicoes])


@bp.route('/casa/refeicoes', methods=['POST'])
def api_casa_refeicoes_criar():
    dados = request.get_json() or {}
    if not dados.get('data') or not dados.get('tipo'):
        return jsonify({'erro': 'Data e tipo são obrigatórios.'}), 400
    refeicao = RefeicaoPlaneada(
        data=datetime.strptime(dados['data'], '%Y-%m-%d').date(), tipo=dados['tipo'],
        receita_id=dados.get('receita_id'), nome_livre=dados.get('nome_livre'),
        porcoes=int(dados.get('porcoes', 2)),
    )
    db.session.add(refeicao)
    db.session.commit()
    return jsonify(refeicao.to_dict())


@bp.route('/casa/refeicoes/<int:refeicao_id>', methods=['PUT'])
def api_casa_refeicoes_editar(refeicao_id):
    refeicao = RefeicaoPlaneada.query.get_or_404(refeicao_id)
    dados = request.get_json() or {}
    if 'data' in dados:
        refeicao.data = datetime.strptime(dados['data'], '%Y-%m-%d').date()
    if 'tipo' in dados:
        refeicao.tipo = dados['tipo']
    if 'receita_id' in dados:
        refeicao.receita_id = dados['receita_id']
    if 'nome_livre' in dados:
        refeicao.nome_livre = dados['nome_livre']
    if 'porcoes' in dados:
        refeicao.porcoes = int(dados['porcoes'])
    db.session.commit()
    return jsonify(refeicao.to_dict())


@bp.route('/casa/refeicoes/<int:refeicao_id>', methods=['DELETE'])
def api_casa_refeicoes_apagar(refeicao_id):
    refeicao = RefeicaoPlaneada.query.get_or_404(refeicao_id)
    db.session.delete(refeicao)
    db.session.commit()
    return jsonify({'ok': True})


@bp.route('/casa/refeicoes/gerar-ia', methods=['POST'])
def api_casa_refeicoes_gerar_ia():
    mes = request.args.get('mes')
    resultado = gerar_plano_ia(mes)
    if resultado.get('erro'):
        return jsonify(resultado), 400
    return jsonify(resultado)


# ── Casa: Lista de compras ───────────────────────────

@bp.route('/casa/compras', methods=['GET'])
def api_casa_compras_listar():
    itens = ItemListaCompras.query.order_by(ItemListaCompras.comprado.asc(), ItemListaCompras.categoria.asc(), ItemListaCompras.nome.asc()).all()
    return jsonify([i.to_dict() for i in itens])


@bp.route('/casa/compras', methods=['POST'])
def api_casa_compras_criar():
    dados = request.get_json() or {}
    if not dados.get('nome'):
        return jsonify({'erro': 'Nome é obrigatório.'}), 400
    item = ItemListaCompras(
        nome=dados['nome'], categoria=dados.get('categoria'), quantidade=float(dados.get('quantidade', 1)),
        unidade=dados.get('unidade'), origem='manual',
    )
    db.session.add(item)
    db.session.commit()
    return jsonify(item.to_dict())


@bp.route('/casa/compras/<int:item_id>', methods=['PUT'])
def api_casa_compras_editar(item_id):
    item = ItemListaCompras.query.get_or_404(item_id)
    dados = request.get_json() or {}
    if 'comprado' in dados:
        item = marcar_comprado(item, bool(dados['comprado']))
    for campo in ('nome', 'categoria', 'unidade'):
        if campo in dados:
            setattr(item, campo, dados[campo])
    if 'quantidade' in dados:
        item.quantidade = float(dados['quantidade'])
    db.session.commit()
    return jsonify(item.to_dict())


@bp.route('/casa/compras/<int:item_id>', methods=['DELETE'])
def api_casa_compras_apagar(item_id):
    item = ItemListaCompras.query.get_or_404(item_id)
    db.session.delete(item)
    db.session.commit()
    return jsonify({'ok': True})


@bp.route('/casa/compras/recalcular', methods=['POST'])
def api_casa_compras_recalcular():
    mes = request.args.get('mes')
    itens = recalcular_lista_compras(mes)
    return jsonify([i.to_dict() for i in itens])


@bp.route('/casa/compras/limpar-comprados', methods=['POST'])
def api_casa_compras_limpar_comprados():
    apagados = ItemListaCompras.query.filter_by(comprado=True).delete()
    db.session.commit()
    return jsonify({'ok': True, 'apagados': apagados})


# ── Gestão de Ativos ───────────────────────────────

# ── Checklist de Importações ────────────────────────

CONTAS_CHECKLIST = [
    {'key': 'santander', 'label': 'Santander (conta)'},
    {'key': 'credito_santander', 'label': 'Santander (CC)'},
    {'key': 'bankinter', 'label': 'Bankinter (conta)'},
    {'key': 'bankinter_cc', 'label': 'Bankinter (CC)'},
    {'key': 'cetelem', 'label': 'Cetelem Black'},
    {'key': 'trade_republic', 'label': 'Trade Republic'},
    {'key': 'bpi', 'label': 'BPI ordem'},
    {'key': 'xtb_eur', 'label': 'XTB (EUR)'},
    {'key': 'xtb_usd', 'label': 'XTB (USD)'},
]


@bp.route('/checklist-importacoes', methods=['GET'])
def checklist_importacoes():
    """Retorna checklist: quais contas têm extratos importados por mês."""
    from sqlalchemy import func

    ano = request.args.get('ano', date.today().year, type=int)
    ini_ano = date(ano, 1, 1)
    fim_ano = date(ano + 1, 1, 1)

    # Transações bancárias importadas: agrupar por (mês, conta)
    banco_data = db.session.query(
        Transacao.data,
        Transacao.conta,
    ).filter(
        Transacao.importada == True,
        Transacao.data >= ini_ano,
        Transacao.data < fim_ano,
    ).all()

    # Transações XTB: agrupar por (mês, moeda do ativo)
    xtb_data = db.session.query(
        TransacaoInvestimento.data,
        Ativo.moeda,
    ).join(Ativo).filter(
        TransacaoInvestimento.data >= ini_ano,
        TransacaoInvestimento.data < fim_ano,
    ).all()

    # Construir mapa: {mês: [contas importadas]}
    importados = {}
    for data_t, conta in banco_data:
        mes_key = f'{ano}-{data_t.month:02d}'
        if mes_key not in importados:
            importados[mes_key] = []
        if conta not in importados[mes_key]:
            importados[mes_key].append(conta)

    for data_ti, moeda in xtb_data:
        mes_key = f'{ano}-{data_ti.month:02d}'
        xtb_key = f'xtb_{moeda.lower()}'
        if mes_key not in importados:
            importados[mes_key] = []
        if xtb_key not in importados[mes_key]:
            importados[mes_key].append(xtb_key)

    # Meses: Janeiro a mês atual (ou Dezembro se ano passado)
    hoje = date.today()
    ultimo_mes = hoje.month if ano == hoje.year else 12
    meses = [f'{ano}-{m:02d}' for m in range(ultimo_mes, 0, -1)]

    return jsonify({
        'contas': CONTAS_CHECKLIST,
        'meses': meses,
        'importados': importados,
        'ano': ano,
    })


@bp.route('/ativos', methods=['GET'])
def listar_ativos():
    ativos = Ativo.query.order_by(Ativo.ticker).all()
    return jsonify([a.to_dict() for a in ativos])


@bp.route('/ativos/<int:ativo_id>', methods=['PUT'])
def editar_ativo(ativo_id):
    ativo = Ativo.query.get_or_404(ativo_id)
    data = request.get_json()
    if 'nome' in data:
        ativo.nome = data['nome']
    if 'tipo' in data:
        ativo.tipo = data['tipo']
    if 'yahoo_ticker' in data:
        ativo.yahoo_ticker = data['yahoo_ticker'] or None
    if 'ativo' in data:
        ativo.ativo = data['ativo']
    db.session.commit()
    return jsonify(ativo.to_dict())


# ── Investimentos / Carteira ────────────────────────

@bp.route('/investimentos/carteira', methods=['GET'])
def carteira():
    """Calcula o estado atual da carteira: quantidade, preço médio, valor total por ativo."""
    ativos = Ativo.query.filter_by(ativo=True).all()
    resultado = []

    for ativo in ativos:
        transacoes = TransacaoInvestimento.query.filter_by(
            ativo_id=ativo.id
        ).order_by(TransacaoInvestimento.data).all()

        if not transacoes:
            continue

        # Calcular quantidade total e preço médio ponderado (FIFO simplificado)
        qty_total = 0.0
        custo_total = 0.0

        for t in transacoes:
            if t.tipo == 'compra':
                custo_total += t.quantidade * t.preco_unitario + t.comissao
                qty_total += t.quantidade
            elif t.tipo == 'venda':
                if qty_total > 0:
                    preco_medio_atual = custo_total / qty_total
                    custo_total -= t.quantidade * preco_medio_atual
                qty_total -= t.quantidade

        if qty_total <= 0.0001:
            continue

        preco_medio = custo_total / qty_total if qty_total > 0 else 0
        valor_investido = custo_total

        resultado.append({
            'id': ativo.id,
            'ticker': ativo.ticker,
            'nome': ativo.nome,
            'tipo': ativo.tipo,
            'moeda': ativo.moeda,
            'quantidade': round(qty_total, 6),
            'preco_medio': round(preco_medio, 4),
            'valor_investido': round(valor_investido, 2),
            'num_transacoes': len(transacoes),
        })

    # Totais
    total_investido = sum(r['valor_investido'] for r in resultado)

    return jsonify({
        'ativos': resultado,
        'total_investido': round(total_investido, 2),
        'num_ativos': len(resultado),
    })


@bp.route('/investimentos/transacoes', methods=['GET'])
def transacoes_investimento():
    """Lista todas as transações de investimento com filtros."""
    query = TransacaoInvestimento.query

    ticker = request.args.get('ticker')
    if ticker:
        ativo = Ativo.query.filter_by(ticker=ticker).first()
        if ativo:
            query = query.filter_by(ativo_id=ativo.id)

    tipo = request.args.get('tipo')
    if tipo:
        query = query.filter_by(tipo=tipo)

    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 25, type=int)

    pag = query.order_by(TransacaoInvestimento.data.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )

    return jsonify({
        'transacoes': [t.to_dict() for t in pag.items],
        'total': pag.total,
        'pages': pag.pages,
        'page': pag.page,
    })


@bp.route('/investimentos/precos', methods=['GET'])
def precos_atuais():
    """Retorna preços de fecho + cálculo de P&L. Detecta mercado fechado."""

    ativos = Ativo.query.filter_by(ativo=True).all()
    tickers = [a.ticker for a in ativos]

    precos = obter_precos(tickers)
    eurusd = obter_taxa_cambio()
    variacoes = obter_variacao_periodos(tickers)

    # Verificar estado do mercado
    mercado_aberto = False
    estado_mercado = 'CLOSED'
    for p in precos.values():
        estado_mercado = p.get('estado_mercado', 'CLOSED')
        if p.get('mercado_aberto'):
            mercado_aberto = True
        break

    resultado = []
    for ativo in ativos:
        transacoes = TransacaoInvestimento.query.filter_by(
            ativo_id=ativo.id
        ).order_by(TransacaoInvestimento.data).all()

        qty_total = 0.0
        custo_total = 0.0
        for t in transacoes:
            if t.tipo == 'compra':
                custo_total += t.quantidade * t.preco_unitario + t.comissao
                qty_total += t.quantidade
            elif t.tipo == 'venda':
                if qty_total > 0:
                    pm = custo_total / qty_total
                    custo_total -= t.quantidade * pm
                qty_total -= t.quantidade

        if qty_total <= 0.0001:
            continue

        preco_medio = custo_total / qty_total
        preco_info = precos.get(ativo.ticker, {})
        preco_fecho = preco_info.get('preco', 0)
        data_fecho = preco_info.get('data_fecho', '')

        # Variação último dia de trading (sexta vs quinta se for fim de semana)
        var_ultimo_dia_pct = preco_info.get('variacao_dia_pct', 0)
        var_ultimo_dia_val = preco_info.get('variacao_dia_val', 0)

        valor_atual = qty_total * preco_fecho
        valor_investido = custo_total
        lucro_total = valor_atual - valor_investido
        lucro_total_pct = (lucro_total / valor_investido * 100) if valor_investido > 0 else 0

        # Variação do último dia em valor da posição
        lucro_ultimo_dia = qty_total * var_ultimo_dia_val

        # Variações por período
        var_periodos = variacoes.get(ativo.ticker, {})

        # Converter USD → EUR
        valor_atual_eur = valor_atual
        valor_investido_eur = valor_investido
        lucro_total_eur = lucro_total
        lucro_ultimo_dia_eur = lucro_ultimo_dia
        if ativo.moeda == 'USD' and eurusd > 0:
            valor_atual_eur = valor_atual / eurusd
            valor_investido_eur = valor_investido / eurusd
            lucro_total_eur = lucro_total / eurusd
            lucro_ultimo_dia_eur = lucro_ultimo_dia / eurusd

        resultado.append({
            'ticker': ativo.ticker,
            'nome': ativo.nome,
            'tipo': ativo.tipo,
            'moeda': ativo.moeda,
            'quantidade': round(qty_total, 6),
            'preco_medio': round(preco_medio, 4),
            'preco_fecho': round(preco_fecho, 4),
            'data_fecho': data_fecho,
            'valor_investido': round(valor_investido, 2),
            'valor_atual': round(valor_atual, 2),
            'lucro_total': round(lucro_total, 2),
            'lucro_total_pct': round(lucro_total_pct, 2),
            'lucro_total_eur': round(lucro_total_eur, 2),
            'var_ultimo_dia_pct': round(var_ultimo_dia_pct, 2),
            'lucro_ultimo_dia': round(lucro_ultimo_dia, 2),
            'lucro_ultimo_dia_eur': round(lucro_ultimo_dia_eur, 2),
            'valor_atual_eur': round(valor_atual_eur, 2),
            'valor_investido_eur': round(valor_investido_eur, 2),
            'var_1w': var_periodos.get('1w'),
            'var_1m': var_periodos.get('1m'),
            'var_3m': var_periodos.get('3m'),
            'var_1y': var_periodos.get('1y'),
        })

    # Totais por moeda (valores na moeda original)
    eur_ativos = [r for r in resultado if r['moeda'] == 'EUR']
    usd_ativos = [r for r in resultado if r['moeda'] == 'USD']

    totais_eur = {
        'valor_atual': round(sum(r['valor_atual'] for r in eur_ativos), 2),
        'valor_investido': round(sum(r['valor_investido'] for r in eur_ativos), 2),
        'lucro_total': round(sum(r['lucro_total'] for r in eur_ativos), 2),
    }
    totais_eur['lucro_total_pct'] = round(
        (totais_eur['lucro_total'] / totais_eur['valor_investido'] * 100)
        if totais_eur['valor_investido'] > 0 else 0, 2)

    totais_usd = {
        'valor_atual': round(sum(r['valor_atual'] for r in usd_ativos), 2),
        'valor_investido': round(sum(r['valor_investido'] for r in usd_ativos), 2),
        'lucro_total': round(sum(r['lucro_total'] for r in usd_ativos), 2),
    }
    totais_usd['lucro_total_pct'] = round(
        (totais_usd['lucro_total'] / totais_usd['valor_investido'] * 100)
        if totais_usd['valor_investido'] > 0 else 0, 2)

    # Conversão USD → EUR para o somatório
    totais_usd['valor_atual_eur'] = round(totais_usd['valor_atual'] / eurusd, 2) if eurusd > 0 else 0
    totais_usd['valor_investido_eur'] = round(totais_usd['valor_investido'] / eurusd, 2) if eurusd > 0 else 0
    totais_usd['lucro_total_eur'] = round(totais_usd['lucro_total'] / eurusd, 2) if eurusd > 0 else 0

    # Somatório geral (tudo em EUR)
    total_valor_atual = totais_eur['valor_atual'] + totais_usd['valor_atual_eur']
    total_investido = totais_eur['valor_investido'] + totais_usd['valor_investido_eur']
    total_lucro = total_valor_atual - total_investido
    total_lucro_pct = (total_lucro / total_investido * 100) if total_investido > 0 else 0
    total_lucro_ultimo_dia = sum(r['lucro_ultimo_dia_eur'] for r in resultado)

    # CAGR ponderado pelo capital × tempo de holding (em EUR)
    hoje_dt = date.today()
    peso_capital_anos = 0.0
    capital_total_eur = 0.0
    for ativo in ativos:
        compras = TransacaoInvestimento.query.filter_by(ativo_id=ativo.id, tipo='compra').all()
        for t in compras:
            cap = t.quantidade * t.preco_unitario + (t.comissao or 0)
            if ativo.moeda == 'USD' and eurusd > 0:
                cap = cap / eurusd
            anos_h = max(0.01, (hoje_dt - t.data).days / 365.25)
            peso_capital_anos += cap * anos_h
            capital_total_eur += cap

    cagr_anualizado_pct = None
    anos_holding_medio = None
    if capital_total_eur > 0 and total_investido > 0 and total_valor_atual > 0:
        anos_medios = peso_capital_anos / capital_total_eur
        if anos_medios > 0:
            try:
                cagr_anualizado_pct = round((pow(total_valor_atual / total_investido, 1.0 / anos_medios) - 1) * 100, 2)
                anos_holding_medio = round(anos_medios, 2)
            except (ValueError, ZeroDivisionError, OverflowError):
                pass

    # Saldos disponíveis na corretora
    saldos = SaldoCorretora.query.filter_by(corretora='xtb').all()
    saldo_eur = 0
    saldo_usd = 0
    for s in saldos:
        if s.moeda == 'EUR':
            saldo_eur = s.saldo
        elif s.moeda == 'USD':
            saldo_usd = s.saldo

    saldo_usd_em_eur = round(saldo_usd / eurusd, 2) if eurusd > 0 else 0
    saldo_total_eur = round(saldo_eur + saldo_usd_em_eur, 2)

    # Patrimonio total = valor da carteira + saldo disponível
    patrimonio_total = round(total_valor_atual + saldo_total_eur, 2)

    return jsonify({
        'ativos': resultado,
        'totais': {
            'valor_atual': round(total_valor_atual, 2),
            'valor_investido': round(total_investido, 2),
            'lucro_total': round(total_lucro, 2),
            'lucro_total_pct': round(total_lucro_pct, 2),
            'lucro_ultimo_dia': round(total_lucro_ultimo_dia, 2),
            'cagr_anualizado_pct': cagr_anualizado_pct,
            'anos_holding_medio': anos_holding_medio,
        },
        'totais_eur': totais_eur,
        'totais_usd': totais_usd,
        'saldos': {
            'eur': round(saldo_eur, 2),
            'usd': round(saldo_usd, 2),
            'usd_em_eur': saldo_usd_em_eur,
            'total_eur': saldo_total_eur,
        },
        'patrimonio_total': patrimonio_total,
        'eurusd': round(eurusd, 4),
        'num_ativos': len(resultado),
        'mercado_aberto': mercado_aberto,
        'estado_mercado': estado_mercado,
    })


@bp.route('/investimentos/evolucao', methods=['GET'])
def evolucao_carteira():
    """Valor de mercado da carteira (EUR) reconstruído mês a mês desde a 1ª compra.

    Fechos mensais via Yahoo; cash não incluído (sem histórico de saldo).
    """
    ativos = Ativo.query.filter_by(ativo=True).all()
    todas = TransacaoInvestimento.query.order_by(TransacaoInvestimento.data).all()
    if not todas:
        return jsonify({'serie': [], 'moeda': 'EUR'})

    data_min = min(t.data for t in todas)
    hoje = date.today()

    meses = []
    y, mo = data_min.year, data_min.month
    while (y, mo) <= (hoje.year, hoje.month):
        meses.append(f'{y}-{mo:02d}')
        mo += 1
        if mo > 12:
            mo = 1
            y += 1

    fechos = {a.ticker: obter_fechos_mensais(_yahoo_ticker(a.ticker, a.yahoo_ticker)) for a in ativos}
    eurusd_mensal = obter_fechos_mensais('EURUSD=X')

    def ultimo_conhecido(mapa, mes):
        if mapa.get(mes) is not None:
            return mapa[mes]
        anteriores = [k for k in mapa if k <= mes]
        return mapa[max(anteriores)] if anteriores else None

    def posicao(trans):
        qty, custo = 0.0, 0.0
        for t in trans:
            if t.tipo == 'compra':
                custo += t.quantidade * t.preco_unitario + (t.comissao or 0)
                qty += t.quantidade
            elif t.tipo == 'venda':
                if qty > 0:
                    custo -= t.quantidade * (custo / qty)
                qty -= t.quantidade
        return qty, custo

    serie = []
    for mes in meses:
        yy, mm = int(mes[:4]), int(mes[5:])
        fim_mes = date(yy + (mm // 12), (mm % 12) + 1, 1) - timedelta(days=1)
        eurusd = ultimo_conhecido(eurusd_mensal, mes) or 0
        valor_mercado, investido = 0.0, 0.0
        for a in ativos:
            trans = [t for t in todas if t.ativo_id == a.id and t.data <= fim_mes]
            if not trans:
                continue
            qty, custo = posicao(trans)
            if qty <= 0.0001:
                continue
            preco = ultimo_conhecido(fechos.get(a.ticker, {}), mes)
            if preco is None:
                continue
            val, cst = qty * preco, custo
            if a.moeda == 'USD' and eurusd > 0:
                val, cst = val / eurusd, cst / eurusd
            valor_mercado += val
            investido += cst
        serie.append({'mes': mes, 'valor_mercado': round(valor_mercado, 2), 'investido': round(investido, 2)})

    return jsonify({'serie': serie, 'moeda': 'EUR'})


# ── Notícias ────────────────────────────────────────

@bp.route('/noticias/feed', methods=['GET'])
def noticias_feed():
    from ..services.news import obter_noticias
    tickers = [a.ticker for a in Ativo.query.filter_by(ativo=True).all()]
    filtro = request.args.get('filtro', 'todas')
    force = request.args.get('force', '0') == '1'
    noticias = obter_noticias(tickers if filtro == 'carteira' else None, limite=30, force_refresh=force)
    return jsonify(noticias)


@bp.route('/noticias/indices', methods=['GET'])
def noticias_indices():
    from ..services.news import obter_indices
    return jsonify(obter_indices())


@bp.route('/noticias/resumo', methods=['POST'])
def noticias_resumo():
    """Gera resumo do mercado. Usa Claude API se disponível, senão gera análise automática."""
    from ..services.news import obter_noticias, obter_indices, invalidar_cache
    from ..config import Config

    # Invalidar cache para obter notícias frescas
    invalidar_cache()

    tickers = [a.ticker for a in Ativo.query.filter_by(ativo=True).all()]
    noticias = obter_noticias(tickers, limite=15, force_refresh=True)
    indices = obter_indices()

    resumo_texto = None
    fonte = 'auto'

    # Tentar Claude API primeiro
    if Config.ANTHROPIC_API_KEY:
        try:
            import anthropic
            titulos = '\n'.join(f"- {n['titulo']} ({n['fonte']})" for n in noticias[:15])
            ativos_str = ', '.join(tickers[:10])
            client = anthropic.Anthropic(api_key=Config.ANTHROPIC_API_KEY)
            msg = client.messages.create(
                model=Config.ANTHROPIC_MODEL,
                max_tokens=800,
                messages=[{
                    'role': 'user',
                    'content': f'És um analista financeiro. Escreve um resumo em português (PT) de 3-4 parágrafos sobre o mercado hoje, com base nestas notícias e contextualizado para alguém que tem investimentos em: {ativos_str}.\n\nNotícias:\n{titulos}'
                }]
            )
            resumo_texto = msg.content[0].text
            fonte = 'ia'
        except Exception as e:
            print(f'Erro ao chamar Claude API: {e}')

    # Fallback: resumo automático baseado nos dados reais
    if not resumo_texto:
        linhas = []

        if indices:
            positivos = [i for i in indices if i['variacao'] > 0]
            negativos = [i for i in indices if i['variacao'] < 0]
            if len(positivos) > len(negativos):
                linhas.append(f"Os mercados apresentam uma tendência positiva na última sessão. "
                             f"{', '.join(i['nome'] for i in positivos)} fecharam em alta, "
                             f"com destaque para {max(positivos, key=lambda x: x['variacao'])['nome']} "
                             f"(+{max(positivos, key=lambda x: x['variacao'])['variacao']:.2f}%).")
            elif negativos:
                linhas.append(f"Os mercados registaram uma sessão negativa. "
                             f"{', '.join(i['nome'] for i in negativos)} fecharam em baixa, "
                             f"com {min(negativos, key=lambda x: x['variacao'])['nome']} "
                             f"a cair {abs(min(negativos, key=lambda x: x['variacao'])['variacao']):.2f}%.")
            else:
                linhas.append("Os mercados encerraram a sessão sem variações significativas.")

            eurusd = next((i for i in indices if 'EUR/USD' in i['nome']), None)
            if eurusd:
                direcao = 'valorizar' if eurusd['variacao'] > 0 else 'desvalorizar'
                linhas.append(f"O euro continua a {direcao} face ao dólar, cotado a {eurusd['preco']:.4f} "
                             f"({eurusd['variacao']:+.2f}%). Isto afeta diretamente o valor dos investimentos em USD na tua carteira.")

        if tickers:
            linhas.append(f"A tua carteira tem posições em {len(tickers)} ativos. "
                         f"Acompanha a evolução dos preços na página de Investimentos para avaliar o desempenho de cada posição.")

        if noticias:
            destaques = [n['titulo'] for n in noticias[:5]]
            linhas.append(f"Destaques das últimas horas ({len(noticias)} notícias):")
            for titulo in destaques:
                linhas.append(f"• {titulo}")

        resumo_texto = '\n\n'.join(linhas) if linhas else 'Sem dados suficientes para gerar resumo. Importa transações e atualiza as notícias.'

    # Guardar na BD (ResumoDiario) — substituir registo do dia se existir
    try:
        from ..models import ResumoDiario
        from .. import db
        import json
        hoje = date.today()
        registo = ResumoDiario.query.filter_by(data=hoje).first()
        if registo:
            registo.resumo_ia = resumo_texto
            registo.ativos_incluidos = json.dumps(tickers[:10]) if tickers else None
            registo.criado_em = datetime.utcnow()
        else:
            registo = ResumoDiario(
                data=hoje,
                resumo_ia=resumo_texto,
                ativos_incluidos=json.dumps(tickers[:10]) if tickers else None,
            )
            db.session.add(registo)
        db.session.commit()
    except Exception as e:
        print(f'Erro ao guardar ResumoDiario: {e}')

    return jsonify({'resumo': resumo_texto, 'fonte': fonte})


# ── Reconciliação tridimensional (Fase 2) ──────────────

@bp.route('/reconciliacao/saude', methods=['GET'])
def api_reconciliacao_saude():
    from ..services.reconciliacao import saude_global
    return jsonify(saude_global())


@bp.route('/reconciliacao/<conta>', methods=['GET'])
def api_reconciliacao_conta(conta):
    from ..services.reconciliacao import reconciliar_conta, reconciliar_cruzado
    return jsonify({
        'conta': conta,
        **reconciliar_conta(conta),
        'cruzado': reconciliar_cruzado(),
    })


@bp.route('/reconciliacao/ajuste', methods=['POST'])
def api_reconciliacao_ajuste():
    from ..services.reconciliacao import criar_ajuste
    data = request.get_json() or {}
    conta = data.get('conta')
    valor_eur = data.get('valor')
    descricao = data.get('descricao') or 'Ajuste manual de reconciliação'
    data_str = data.get('data')
    if not conta or valor_eur is None:
        return jsonify({'erro': 'conta e valor são obrigatórios'}), 400
    valor_cent = eur_to_centimos(valor_eur)
    data_aj = date.fromisoformat(data_str) if data_str else date.today()
    t = criar_ajuste(conta, valor_cent, descricao, data_aj)
    emit('ajuste_manual_criado', {
        'transacao_id': t.id, 'conta': conta, 'valor_centimos': valor_cent,
        'descricao': descricao, 'data': data_aj.isoformat(),
        'categoria_id': t.categoria_id,
    }, source='manual', data_evento=data_aj)
    return jsonify({'ok': True, 'transacao': t.to_dict()})


# ── Cartões de crédito + Liquidez Real (Fase 3) ────────

@bp.route('/cartoes/facturas', methods=['GET'])
def api_cartoes_facturas():
    facturas = FacturaCartao.query.order_by(FacturaCartao.data_fecho.desc()).all()
    return jsonify([f.to_dict() for f in facturas])


@bp.route('/cartoes/pendentes', methods=['GET'])
def api_cartoes_pendentes():
    from ..services.cartoes import cartoes_em_uso
    return jsonify(cartoes_em_uso())


@bp.route('/cartoes/pairing', methods=['POST'])
def api_cartoes_pairing():
    from ..services.cartoes import pairing_manual
    data = request.get_json() or {}
    transacao_id = data.get('transacao_id')
    factura_id = data.get('factura_id')
    if not transacao_id or not factura_id:
        return jsonify({'erro': 'transacao_id e factura_id são obrigatórios'}), 400
    res = pairing_manual(transacao_id, factura_id)
    if not res:
        return jsonify({'erro': 'Pagamento ou factura não encontrados'}), 404
    emit('pairing_cc_estabelecido', {
        'transacao_id': transacao_id, 'factura_id': factura_id, 'manual': True,
    }, source='manual')
    return jsonify(res)


@bp.route('/cartoes/pairing/automatico', methods=['POST'])
def api_cartoes_pairing_auto():
    from ..services.cartoes import pairing_automatico
    return jsonify(pairing_automatico())


@bp.route('/dashboard/liquidez', methods=['GET'])
def api_dashboard_liquidez():
    import json as _json
    from ..services.cartoes import liquidez_real
    d = liquidez_real()
    # Mesmas regras do Patrimonio (supabase/functions/_shared/liquidez.ts): chao de emergencia no BPI/Trade Republic e
    # liquidez propria; o resto dessas contas (ate aos emprestimos) e a liquidez da XTB sao reserva.
    obj = Objetivo.query.filter_by(chave='patrimonio_config').first()
    cfg = _json.loads(obj.payload_json) if obj else {}
    contas = cfg.get('contas_reserva') or ['bpi', 'trade_republic']
    saldo_res = sum(centimos_to_eur(c.saldo_centimos) for c in SaldoConta.query.filter(SaldoConta.conta.in_(contas), SaldoConta.tipo == 'asset').all())
    emprestimos = sum(centimos_to_eur(b.valor_centimos) for b in Bem.query.filter_by(grupo='passivo', categoria='emprestimo').all())
    chao = max(0.0, min(float(cfg.get('chao_emergencia', 18000)), saldo_res))
    banco = max(0.0, min(saldo_res - chao, emprestimos))
    bolsa = float(sum(s.saldo for s in SaldoCorretora.query.filter_by(moeda='EUR').all()))
    d['reserva'] = {'total': round(banco + bolsa, 2), 'banco': round(banco, 2), 'bolsa': round(bolsa, 2), 'chao': round(chao, 2)}
    return jsonify(d)


# ── Transferências entre contas próprias ───────────────

@bp.route('/transferencias/pendentes', methods=['GET'])
def api_transferencias_pendentes():
    from ..services.transferencias import transferencias_pendentes
    return jsonify(transferencias_pendentes())


@bp.route('/transferencias/pairing', methods=['POST'])
def api_transferencias_pairing():
    from ..services.transferencias import pairing_manual
    data = request.get_json() or {}
    transacao_id = data.get('transacao_id')
    par_id = data.get('par_id')
    if not transacao_id or not par_id:
        return jsonify({'erro': 'transacao_id e par_id são obrigatórios'}), 400
    res = pairing_manual(transacao_id, par_id)
    if not res:
        return jsonify({'erro': 'Transacções não encontradas ou não são um par válido (contas próprias, sinais opostos)'}), 400
    return jsonify(res)


@bp.route('/transferencias/pairing/automatico', methods=['POST'])
def api_transferencias_pairing_auto():
    from ..services.transferencias import pairing_automatico
    return jsonify(pairing_automatico())


@bp.route('/transferencias/rejeitar', methods=['POST'])
def api_transferencias_rejeitar():
    from ..services.transferencias import rejeitar_transferencia
    data = request.get_json() or {}
    transacao_id = data.get('transacao_id')
    categoria_id = data.get('categoria_id')
    if not transacao_id:
        return jsonify({'erro': 'transacao_id é obrigatório'}), 400
    res = rejeitar_transferencia(transacao_id, categoria_id)
    if not res:
        return jsonify({'erro': 'Transacção não encontrada'}), 404
    return jsonify(res)


# ── Event Sourcing (Fase 4) ────────────────────────────

@bp.route('/eventos', methods=['GET'])
def api_eventos_listar():
    from ..services.event_store import listar_eventos
    conta = request.args.get('conta')
    tipo = request.args.get('tipo')
    limite = int(request.args.get('limite', 200))
    return jsonify(listar_eventos(conta=conta, tipo=tipo, limite=limite))


@bp.route('/eventos/replay', methods=['POST'])
def api_eventos_replay():
    from ..services.event_store import replay
    return jsonify(replay())


@bp.route('/saldo/<conta>', methods=['GET'])
def api_saldo_em_data(conta):
    from ..services.event_store import saldo_em_data
    data_str = request.args.get('data')
    if not data_str:
        return jsonify({'erro': 'parâmetro data=YYYY-MM-DD obrigatório'}), 400
    try:
        d = date.fromisoformat(data_str)
    except ValueError:
        return jsonify({'erro': 'data inválida'}), 400
    cents = saldo_em_data(conta, d)
    return jsonify({
        'conta': conta,
        'data': d.isoformat(),
        'saldo': centimos_to_eur(cents),
        'saldo_centimos': cents,
    })


# ── Categorização IA + Orçamentos + Forecast (Fase 5) ──

@bp.route('/categorizar/auto', methods=['POST'])
def api_categorizar_auto():
    from ..services.categorizador_ia import categorizar_transacoes_pendentes
    data = request.get_json() or {}
    limite = int(data.get('limite', 1000))
    return jsonify(categorizar_transacoes_pendentes(limite=limite))


@bp.route('/categorizar/regra', methods=['POST'])
def api_categorizar_regra():
    data = request.get_json() or {}
    descritivo = data.get('descritivo')
    categoria_id = data.get('categoria_id')
    if not descritivo or not categoria_id:
        return jsonify({'erro': 'descritivo e categoria_id obrigatórios'}), 400
    regra = aprender_regra(descritivo, int(categoria_id), origem='manual', confianca=100)
    if not regra:
        return jsonify({'erro': 'Não foi possível criar regra'}), 400
    emit('regra_aprendida', {
        'padrao_norm': regra.padrao_norm,
        'categoria_id': regra.categoria_id, 'origem': regra.origem,
    }, source='manual')
    return jsonify(regra.to_dict())


@bp.route('/regras-categoria', methods=['GET'])
def api_listar_regras():
    regras = RegraCategoria.query.order_by(RegraCategoria.vezes_aplicada.desc()).limit(500).all()
    return jsonify([r.to_dict() for r in regras])


@bp.route('/orcamento/<ano_mes>', methods=['GET'])
def api_orcamento_mes(ano_mes):
    from ..services.orcamentos import consumo_mes_completo
    return jsonify(consumo_mes_completo(ano_mes))


@bp.route('/orcamento', methods=['POST'])
def api_orcamento_definir():
    from ..services.orcamentos import definir_orcamento
    data = request.get_json() or {}
    ano_mes = data.get('ano_mes')
    categoria_id = data.get('categoria_id')
    limite = data.get('limite')
    if not ano_mes or not categoria_id or limite is None:
        return jsonify({'erro': 'ano_mes, categoria_id, limite obrigatórios'}), 400
    orc = definir_orcamento(ano_mes, int(categoria_id), float(limite))
    emit('orcamento_definido', {
        'ano_mes': ano_mes, 'categoria_id': categoria_id, 'limite_centimos': orc.limite_centimos,
    }, source='manual')
    return jsonify(orc.to_dict())


@bp.route('/orcamento/sugerir', methods=['GET'])
def api_orcamento_sugerir():
    from ..services.orcamentos import propor_orcamentos_por_media
    ano_mes = request.args.get('ano_mes', mes_financeiro_rotulo(date.today()))
    meses = int(request.args.get('meses', 3))
    return jsonify(propor_orcamentos_por_media(ano_mes, meses))


@bp.route('/forecast/mes-actual', methods=['GET'])
def api_forecast():
    from ..services.forecast import burn_rate_mes_actual
    return jsonify(burn_rate_mes_actual())


@bp.route('/calendario-debitos', methods=['GET'])
def api_calendario():
    from ..services.forecast import calendario_debitos_proximos
    dias = int(request.args.get('dias', 30))
    return jsonify(calendario_debitos_proximos(dias))


@bp.route('/recorrencias', methods=['GET'])
def api_recorrencias():
    from ..services.forecast import recorrencias_detectadas
    return jsonify(recorrencias_detectadas())


@bp.route('/anomalias', methods=['GET'])
def api_anomalias():
    from ..services.anomalias import anomalias_por_categoria
    meses = int(request.args.get('meses', 6))
    return jsonify(anomalias_por_categoria(meses=meses))


@bp.route('/savings-rate', methods=['GET'])
def api_savings_rate():
    from ..services.savings_rate import savings_rate, savings_rate_serie
    ano_mes = request.args.get('periodo')
    incluir_serie = request.args.get('serie', '0') == '1'
    res = savings_rate(ano_mes)
    if incluir_serie:
        res['serie_12m'] = savings_rate_serie(12)
    return jsonify(res)


@bp.route('/subscricoes', methods=['GET'])
def api_subscricoes():
    from ..services.subscricoes import subscricoes_activas, subscricoes_esquecidas
    return jsonify({
        'activas': subscricoes_activas(),
        'esquecidas': subscricoes_esquecidas(),
    })


@bp.route('/checklist/extratos-em-falta', methods=['GET'])
def api_checklist_extratos_em_falta():
    from ..services.checklist_extratos import resumo_global
    return jsonify(resumo_global())


# ── Importar via foto/screenshot (Claude Vision) ──

@bp.route('/importar/foto/preview', methods=['POST'])
def api_importar_foto_preview():
    """Recebe imagem + conta, devolve transacções extraídas via Claude Vision (sem gravar)."""
    from ..services.visao_transacoes import (
        extrair_transacoes_de_imagem, detectar_duplicados, hash_imagem,
    )
    if 'ficheiro' not in request.files:
        return jsonify({'erro': 'Nenhuma imagem enviada (campo "ficheiro").'}), 400

    ficheiro = request.files['ficheiro']
    conta = request.form.get('conta', '').strip()
    if not conta:
        return jsonify({'erro': 'Campo "conta" obrigatório.'}), 400

    conteudo = ficheiro.read()
    file_hash = hash_imagem(conteudo)

    # Já foi importada esta imagem?
    existente = Importacao.query.filter_by(hash_ficheiro=file_hash).first()
    if existente:
        return jsonify({
            'erro': f'Esta imagem já foi importada em {existente.importada_em.strftime("%d/%m/%Y %H:%M")} '
                    f'({existente.num_transacoes} transacções).',
        }), 400

    resultado = extrair_transacoes_de_imagem(conteudo, conta_destino=conta)
    if 'erro' in resultado:
        return jsonify(resultado), 400

    # Detectar duplicados
    transacoes_com_dup = detectar_duplicados(resultado['transacoes'], conta_destino=conta)

    return jsonify({
        'transacoes': transacoes_com_dup,
        'saldo_final_detectado': resultado.get('saldo_final_detectado'),
        'data_extrato_detectada': resultado.get('data_extrato_detectada'),
        'banco_inferido': resultado.get('banco_inferido'),
        'custo_usd': resultado.get('custo_usd'),
        'tokens_input': resultado.get('tokens_input'),
        'tokens_output': resultado.get('tokens_output'),
        'hash': file_hash,
        'nome_ficheiro': ficheiro.filename or 'foto',
        'tamanho_bytes': len(conteudo),
    })


@bp.route('/importar/foto/confirmar', methods=['POST'])
def api_importar_foto_confirmar():
    """Confirma e grava as transacções extraídas, com auto-categorização."""

    data = request.get_json() or {}
    linhas = data.get('linhas', [])
    conta = data.get('conta')
    file_hash = data.get('hash')
    nome_ficheiro = data.get('nome_ficheiro', 'foto')

    if not conta or not file_hash or not linhas:
        return jsonify({'erro': 'conta, hash e linhas obrigatórios.'}), 400

    # Verificar de novo idempotência
    if Importacao.query.filter_by(hash_ficheiro=file_hash).first():
        return jsonify({'erro': 'Esta imagem já foi importada anteriormente.'}), 400

    try:
        imp = Importacao(
            nome_ficheiro=nome_ficheiro, tipo='foto',
            banco=conta, num_transacoes=0, hash_ficheiro=file_hash,
        )
        db.session.add(imp)
        db.session.flush()

        cats = Categoria.query.all()
        importadas = 0
        ids_novas = []
        for linha in linhas:
            if linha.get('skip'):
                continue
            valor_cent = eur_to_centimos(linha['valor'])
            data_trans = date.fromisoformat(linha['data'])
            descricao = linha['descricao']

            # Categoria explícita do utilizador? Senão auto.
            cat_id = linha.get('categoria_id')
            if cat_id:
                aprender_regra(descricao, cat_id, origem='manual', confianca=100)
            else:
                cat_id, origem = categorizar_via_regras(descricao)
                if not cat_id:
                    cat_kw = categorizar_via_keyword(descricao, cats)
                    if cat_kw:
                        cat_id = cat_kw
                        aprender_regra(descricao, cat_id, origem='keyword', confianca=85)

            t = Transacao(
                data=data_trans, descricao=descricao, valor=valor_cent,
                categoria_id=cat_id, conta=conta,
                importada=True, importacao_id=imp.id,
            )
            db.session.add(t)
            db.session.flush()
            ids_novas.append((t.id, data_trans, valor_cent, descricao, cat_id))
            importadas += 1

        imp.num_transacoes = importadas
        db.session.commit()

        # Auto-categorização Claude para transacções sem categoria (igual ao fluxo CSV/PDF)
        relatorio_cat = categorizar_transacoes_pendentes(limite=importadas)

        # Emitir eventos
        for tid, dta, val, desc, cid in ids_novas:
            emit('transacao_importada', {
                'transacao_id': tid, 'data': dta.isoformat(),
                'descricao': desc, 'valor_centimos': val,
                'categoria_id': cid, 'conta': conta,
                'importacao_id': imp.id, 'tipo': 'normal',
                'origem': 'foto',
            }, source='parser', data_evento=dta)

        return jsonify({
            'ok': True, 'importadas': importadas, 'importacao_id': imp.id,
            'categorizacao': relatorio_cat,
        })
    except Exception as e:
        db.session.rollback()
        return jsonify({'erro': f'Erro ao importar: {str(e)}'}), 500


# ── Fase 6 / Nível C: Maslow + H/U + Latte + Narrativa + Pesquisa + Agrupamentos ──

@bp.route('/maslow', methods=['GET'])
def api_maslow():
    from ..services.maslow import piramide_maslow
    ano_mes = request.args.get('periodo')
    return jsonify(piramide_maslow(ano_mes))


@bp.route('/latte-factor', methods=['GET'])
def api_latte_factor():
    from ..services.latte_factor import latte_factor_detectado
    meses = int(request.args.get('meses', 6))
    valor_max = int(request.args.get('valor_max', 1500))
    freq_min = int(request.args.get('freq_min', 8))
    return jsonify(latte_factor_detectado(meses=meses, valor_max_centimos=valor_max, freq_min=freq_min))


@bp.route('/narrativa-mes', methods=['GET'])
def api_narrativa_mes():
    from ..services.narrativa import gerar_narrativa
    ano_mes = request.args.get('periodo')
    forcar = request.args.get('forcar', '0') == '1'
    return jsonify(gerar_narrativa(ano_mes, forcar=forcar))


# O relatorio mensal corre o codigo da Edge Function (ver services/edge_local.py).
@bp.route('/relatorio-mensal/resumo', methods=['GET'])
def api_relatorio_mensal_resumo():
    from ..services.edge_local import chamar
    payload, status = chamar('relatorio-mensal/resumo')
    return jsonify(payload), status


@bp.route('/relatorio-mensal/<ano_mes>', methods=['GET'])
def api_relatorio_mensal(ano_mes):
    from ..services.edge_local import chamar
    if not re.fullmatch(r'\d{4}-\d{2}', ano_mes):
        return jsonify({'erro': 'Mês inválido (formato AAAA-MM).'}), 400
    payload, status = chamar(f'relatorio-mensal/{ano_mes}')
    return jsonify(payload), status


@bp.route('/orcamento-anual/<ano>', methods=['GET'])
def api_orcamento_anual(ano):
    from ..services.edge_local import chamar
    if not re.fullmatch(r'\d{4}', ano):
        return jsonify({'erro': 'Ano inválido (formato AAAA).'}), 400
    payload, status = chamar(f'orcamento-anual/{ano}')
    return jsonify(payload), status


@bp.route('/relatorio-anual/<ano>/leitura', methods=['GET'])
def api_relatorio_anual_leitura(ano):
    from ..services.edge_local import chamar
    if not re.fullmatch(r'\d{4}', ano):
        return jsonify({'erro': 'Ano inválido (formato AAAA).'}), 400
    payload, status = chamar(f'relatorio-anual/{ano}/leitura')
    return jsonify(payload), status


@bp.route('/relatorio-anual/<ano>', methods=['GET'])
def api_relatorio_anual(ano):
    from ..services.edge_local import chamar
    if not re.fullmatch(r'\d{4}', ano):
        return jsonify({'erro': 'Ano inválido (formato AAAA).'}), 400
    payload, status = chamar(f'relatorio-anual/{ano}')
    return jsonify(payload), status


# Balanco do Patrimonio: corre o codigo da Edge Function (ver services/edge_local.py).
@bp.route('/patrimonio/balanco', methods=['GET'])
def api_patrimonio_balanco():
    from ..services.edge_local import chamar
    payload, status = chamar('patrimonio/balanco')
    return jsonify(payload), status


@bp.route('/investimentos/desempenho', methods=['GET'])
def api_investimentos_desempenho():
    from ..services.edge_local import chamar
    payload, status = chamar('investimentos/desempenho')
    return jsonify(payload), status


@bp.route('/investimentos/decisoes', methods=['GET'])
def api_investimentos_decisoes():
    from ..services.edge_local import chamar
    payload, status = chamar('investimentos/decisoes')
    return jsonify(payload), status


@bp.route('/objetivos/plano', methods=['GET'])
def api_objetivos_plano():
    from ..services.edge_local import chamar
    payload, status = chamar('objetivos/plano')
    return jsonify(payload), status


@bp.route('/patrimonio/config', methods=['PUT'])
def api_patrimonio_config():
    import json as _json
    data = request.get_json() or {}
    if 'taxa_conta' in data:
        return jsonify({'erro': 'A taxa das contas só se altera na app online.'}), 400
    obj = Objetivo.query.filter_by(chave='patrimonio_config').first()
    actual = _json.loads(obj.payload_json) if obj else {}
    for k, (lo, hi) in {'divisao_imobiliario_pct': (0, 100), 'taxa_indicada_pct': (0, 20), 'chao_emergencia': (0, 1e7), 'despesa_mensal': (0, 1e6)}.items():
        if k in data:
            try:
                v = float(data[k])
            except (TypeError, ValueError):
                return jsonify({'erro': f'Valor inválido em {k}.'}), 400
            if not lo <= v <= hi:
                return jsonify({'erro': f'Valor inválido em {k}.'}), 400
            actual[k] = v
    if not obj:
        obj = Objetivo(chave='patrimonio_config')
        db.session.add(obj)
    obj.payload_json = _json.dumps(actual)
    db.session.commit()
    return jsonify(actual)


@bp.route('/pesquisa/semantica', methods=['POST'])
def api_pesquisa_semantica():
    from ..services.pesquisa_semantica import interpretar_query
    data = request.get_json() or {}
    q = data.get('query', '')
    return jsonify(interpretar_query(q))


@bp.route('/categorias/resumo-mes/<ano_mes>', methods=['GET'])
def api_categorias_resumo_mes(ano_mes):
    """Vista enriquecida para 'Despesas por Categoria': inclui orçamento,
    delta vs média 3M, top comerciantes top 3, separação fixa/variável.

    Exclui categorias de fluxo (TI, Créditos, Transf Terceiros) — não são
    despesas reais; são movimentos entre contas ou pagamentos de cartões já
    contabilizados nas utilizações originais.
    """
    from collections import defaultdict
    from ..services.orcamentos import consumo_mes_completo
    from ..services.categorizador_ia import normalizar_descritivo

    EXCLUIR_NOMES = {
        'Transferências Internas',
        'Créditos',
        'Transferências para Terceiros',
        'Reembolsos',
        'Ajuste de Reconciliação',
    }
    cats_excluir_ids = {c.id for c in Categoria.query.filter(Categoria.nome.in_(EXCLUIR_NOMES)).all()}

    base = consumo_mes_completo(ano_mes)
    inicio_mes, fim_mes = ano_mes_to_dates(ano_mes)

    def _soma_real_no_periodo(inicio, fim):
        return -(db.session.query(db.func.coalesce(db.func.sum(Transacao.valor), 0)).filter(
            Transacao.data >= inicio, Transacao.data < fim,
            Transacao.valor < 0,
            ~Transacao.categoria_id.in_(cats_excluir_ids) if cats_excluir_ids else True,
        ).scalar() or 0)

    # Mês anterior (para delta)
    inicio_prev, fim_prev = ano_mes_to_dates(mes_financeiro_anterior(ano_mes))
    gasto_prev_cent = _soma_real_no_periodo(inicio_prev, fim_prev)

    # Média 3M anteriores por categoria (excluindo categorias de fluxo)
    cursor_3m = ano_mes
    for _ in range(3):
        cursor_3m = mes_financeiro_anterior(cursor_3m)
    inicio_3m, _ = ano_mes_to_dates(cursor_3m)
    rows = db.session.query(
        Transacao.categoria_id,
        db.func.sum(Transacao.valor),
    ).filter(
        Transacao.data >= inicio_3m, Transacao.data < inicio_mes, Transacao.valor < 0
    ).group_by(Transacao.categoria_id).all()
    media_3m_por_cat = {cid: -(s or 0) / 3 for cid, s in rows}

    # Top 3 comerciantes por categoria no mês (só categorias de despesa real)
    rows = Transacao.query.filter(
        Transacao.data >= inicio_mes, Transacao.data < fim_mes, Transacao.valor < 0
    ).all()
    grupos = defaultdict(lambda: defaultdict(int))
    for t in rows:
        if t.categoria_id in cats_excluir_ids:
            continue
        grupos[t.categoria_id][normalizar_descritivo(t.descricao or '')] += -t.valor
    top_por_cat = {}
    for cid, g in grupos.items():
        top = sorted(g.items(), key=lambda x: -x[1])[:3]
        top_por_cat[cid] = [
            {'comerciante': k.title()[:35] if k else '(sem nome)', 'valor': centimos_to_eur(v)} for k, v in top
        ]

    # Filtrar categorias de fluxo do resumo
    categorias_filtradas = [c for c in base['categorias'] if c['categoria_id'] not in cats_excluir_ids]
    cat_ids = {c['categoria_id'] for c in categorias_filtradas}
    cats_db = {c.id: c for c in Categoria.query.filter(Categoria.id.in_(cat_ids)).all()}
    fixas, variaveis = [], []
    for c in categorias_filtradas:
        cat_db = cats_db.get(c['categoria_id'])
        media_3m_cent = media_3m_por_cat.get(c['categoria_id'], 0)
        delta_pct = None
        if media_3m_cent > 0:
            delta_pct = round((c['gasto_centimos'] - media_3m_cent) / media_3m_cent * 100, 0)
        c['camada_maslow'] = cat_db.camada_maslow if cat_db else 3
        c['peso_hedonico'] = cat_db.peso_hedonico if cat_db else 0.5
        c['media_3m'] = centimos_to_eur(int(media_3m_cent))
        c['delta_pct'] = delta_pct
        c['top_comerciantes'] = top_por_cat.get(c['categoria_id'], [])
        (fixas if c['fixa'] else variaveis).append(c)

    fixas.sort(key=lambda x: -x['gasto'])
    variaveis.sort(key=lambda x: -x['gasto'])
    total_gasto_real = centimos_to_eur(_soma_real_no_periodo(inicio_mes, fim_mes))

    return jsonify({
        'ano_mes': ano_mes,
        'total_gasto': total_gasto_real,
        'total_gasto_anterior': centimos_to_eur(int(gasto_prev_cent)),
        'delta_total_pct': round((total_gasto_real - centimos_to_eur(int(gasto_prev_cent))) / centimos_to_eur(int(gasto_prev_cent)) * 100, 0) if gasto_prev_cent > 0 else None,
        'fixas': fixas,
        'variaveis': variaveis,
        'total_fixas': sum(c['gasto'] for c in fixas),
        'total_variaveis': sum(c['gasto'] for c in variaveis),
    })


@bp.route('/transacoes/agrupado', methods=['GET'])
def api_transacoes_agrupado():
    from ..services.agrupamentos import por_comerciante, por_dia_semana, por_forma_pagamento, por_categoria
    por = request.args.get('por', 'comerciante')
    ano_mes = request.args.get('periodo')
    tipo = request.args.get('tipo', 'saida')
    if por == 'comerciante':
        limite = int(request.args.get('limite', 50))
        return jsonify(por_comerciante(ano_mes=ano_mes, tipo=tipo, limite=limite))
    elif por == 'dia_semana':
        return jsonify(por_dia_semana(ano_mes=ano_mes, tipo=tipo))
    elif por == 'forma_pagamento':
        return jsonify(por_forma_pagamento(ano_mes=ano_mes, tipo=tipo))
    elif por == 'categoria':
        limite = int(request.args.get('limite', 30))
        return jsonify(por_categoria(ano_mes=ano_mes, tipo=tipo, limite=limite))
    return jsonify({'erro': 'Parâmetro `por` deve ser comerciante|dia_semana|forma_pagamento|categoria'}), 400


@bp.route('/categoria/<int:categoria_id>/drilldown', methods=['GET'])
def api_categoria_drilldown(categoria_id):
    from ..services.agrupamentos import por_categoria_drilldown
    ano_mes = request.args.get('periodo')
    res = por_categoria_drilldown(categoria_id, ano_mes)
    if not res:
        return jsonify({'erro': 'Categoria não encontrada'}), 404
    return jsonify(res)


@bp.route('/transacoes/recategorizar-bulk', methods=['POST'])
def api_recategorizar_bulk():
    """Re-categoriza um conjunto de transacções e aprende uma única regra."""
    data = request.get_json() or {}
    ids = data.get('transacao_ids', [])
    nova_cat = data.get('categoria_id')
    if not ids or not nova_cat:
        return jsonify({'erro': 'transacao_ids e categoria_id obrigatórios'}), 400
    nova_cat = int(nova_cat)
    actualizadas = 0
    descritivos_unicos = set()
    for t in Transacao.query.filter(Transacao.id.in_(ids)).all():
        t.categoria_id = nova_cat
        descritivos_unicos.add(t.descricao)
        actualizadas += 1
    db.session.commit()
    # Aprender uma regra por descritivo único
    for desc in descritivos_unicos:
        aprender_regra(desc, nova_cat, origem='manual', confianca=100)
    emit('recategorizacao_bulk', {
        'transacoes': len(ids), 'categoria_id': nova_cat, 'descritivos_unicos': len(descritivos_unicos),
    }, source='manual')
    return jsonify({'ok': True, 'actualizadas': actualizadas, 'regras_criadas': len(descritivos_unicos)})


# ── Coach Financeiro IA ──────────────────────────────
@bp.route('/coach', methods=['GET'])
def api_coach():
    """Coach financeiro IA — 4-6 frases accionáveis sobre o mês."""
    from ..services.coach import gerar_coach
    ano_mes = request.args.get('mes')
    return jsonify(gerar_coach(ano_mes))


# ── Net Worth ────────────────────────────────────────
@bp.route('/networth', methods=['GET'])
def api_networth_actual():
    from ..services.fire_networth import networth_actual
    return jsonify(networth_actual())


@bp.route('/networth/serie', methods=['GET'])
def api_networth_serie():
    from ..services.fire_networth import networth_serie
    return jsonify(networth_serie())


@bp.route('/networth/<mes>', methods=['GET'])
def api_networth_mes(mes):
    from ..services.fire_networth import networth_mes
    return jsonify(networth_mes(mes))


@bp.route('/networth', methods=['POST'])
def api_networth_upsert():
    from ..services.fire_networth import networth_snapshot_upsert
    d = request.get_json() or {}
    if not all(k in d for k in ('mes', 'grupo', 'rubrica', 'valor')):
        return jsonify({'erro': 'mes, grupo, rubrica e valor são obrigatórios'}), 400
    if d['grupo'] not in ('ativo', 'passivo'):
        return jsonify({'erro': 'grupo deve ser "ativo" ou "passivo"'}), 400
    snap = networth_snapshot_upsert(
        mes=d['mes'], grupo=d['grupo'], rubrica=d['rubrica'],
        valor_centimos=eur_to_centimos(d['valor']),
    )
    return jsonify(snap), 201


@bp.route('/networth/<mes>/<rubrica>', methods=['DELETE'])
def api_networth_apagar(mes, rubrica):
    snap = NetworthSnapshot.query.filter_by(mes=mes, rubrica=rubrica).first()
    if not snap:
        return jsonify({'erro': 'Rubrica não encontrada'}), 404
    db.session.delete(snap)
    db.session.commit()
    return jsonify({'ok': True})


# ── Objetivos ────────────────────────────────────────
@bp.route('/objetivos', methods=['GET'])
def api_objetivos_todos():
    from ..services.fire_networth import objetivos_todos
    return jsonify(objetivos_todos())


@bp.route('/objetivos/<chave>', methods=['GET'])
def api_objetivo_get(chave):
    from ..services.fire_networth import objetivo_get
    return jsonify(objetivo_get(chave))


@bp.route('/objetivos/<chave>', methods=['PUT'])
def api_objetivo_set(chave):
    from ..services.fire_networth import objetivo_set
    payload = request.get_json() or {}
    return jsonify(objetivo_set(chave, payload))


@bp.route('/fundo-emergencia', methods=['GET'])
def api_fundo_emergencia():
    from ..services.fire_networth import calcular_fundo_emergencia
    return jsonify(calcular_fundo_emergencia())


# ── FIRE ─────────────────────────────────────────────
@bp.route('/fire', methods=['GET'])
def api_fire():
    from ..services.fire_networth import projecao_fire, objetivo_get
    p = objetivo_get('fire')
    return jsonify(projecao_fire(p))


@bp.route('/fire/monte-carlo', methods=['POST'])
def api_fire_monte_carlo():
    from ..services.fire_networth import monte_carlo_fire, objetivo_get
    body = request.get_json() or {}
    p = objetivo_get('fire')
    return jsonify(monte_carlo_fire(
        p,
        n=int(body.get('n', 1000)),
        sigma=float(body.get('sigma', 0.16)),
        horizonte=int(body.get('horizonte', 40)),
    ))


# ── Património: bens próprios (imóveis, veículos, poupanças, dívidas) ──
# Espelha supabase/functions/api/routes/bens.ts (paridade dev/produção).
_BENS_CATEGORIAS = ['imovel', 'veiculo', 'poupanca', 'credito_habitacao',
                    'emprestimo', 'divida', 'outro']
_BENS_CATEGORIAS_PASSIVO = {'credito_habitacao', 'emprestimo', 'divida'}


def _bem_grupo_de(categoria, grupo=None):
    if grupo in ('ativo', 'passivo'):
        return grupo
    return 'passivo' if categoria in _BENS_CATEGORIAS_PASSIVO else 'ativo'


@bp.route('/patrimonio/bens', methods=['GET'])
def listar_bens():
    bens = Bem.query.order_by(Bem.grupo, Bem.valor_centimos.desc()).all()
    ativos = sum(b.valor_centimos for b in bens if b.grupo == 'ativo')
    passivos = sum(b.valor_centimos for b in bens if b.grupo == 'passivo')
    return jsonify({
        'bens': [b.to_dict() for b in bens],
        'total_ativos': centimos_to_eur(ativos),
        'total_passivos': centimos_to_eur(passivos),
        'total': centimos_to_eur(ativos - passivos),
    })


@bp.route('/patrimonio/bens', methods=['POST'])
def criar_bem():
    body = request.get_json() or {}
    nome = str(body.get('nome', '')).strip()
    categoria = str(body.get('categoria', 'outro'))
    if not nome:
        return jsonify({'erro': 'Nome obrigatório.'}), 400
    if categoria not in _BENS_CATEGORIAS:
        return jsonify({'erro': 'Categoria inválida.'}), 400
    if body.get('valor') is None:
        return jsonify({'erro': 'Valor obrigatório.'}), 400
    b = Bem(
        nome=nome,
        grupo=_bem_grupo_de(categoria, body.get('grupo')),
        categoria=categoria,
        valor_centimos=eur_to_centimos(float(body['valor'])),
    )
    db.session.add(b)
    db.session.commit()
    return jsonify(b.to_dict()), 201


@bp.route('/patrimonio/bens/<int:bem_id>', methods=['PUT'])
def editar_bem(bem_id):
    b = Bem.query.get(bem_id)
    if not b:
        return jsonify({'erro': 'Bem não encontrado.'}), 404
    body = request.get_json() or {}
    if 'nome' in body:
        b.nome = str(body['nome']).strip()
    if 'categoria' in body:
        if str(body['categoria']) not in _BENS_CATEGORIAS:
            return jsonify({'erro': 'Categoria inválida.'}), 400
        b.categoria = str(body['categoria'])
    if 'grupo' in body or 'categoria' in body:
        b.grupo = _bem_grupo_de(b.categoria, body.get('grupo'))
    if 'valor' in body:
        b.valor_centimos = eur_to_centimos(float(body['valor']))
    b.atualizado_em = datetime.utcnow()
    db.session.commit()
    return jsonify(b.to_dict())


@bp.route('/patrimonio/bens/<int:bem_id>', methods=['DELETE'])
def apagar_bem(bem_id):
    b = Bem.query.get(bem_id)
    if not b:
        return jsonify({'erro': 'Bem não encontrado.'}), 404
    db.session.delete(b)
    db.session.commit()
    return jsonify({'ok': True})
