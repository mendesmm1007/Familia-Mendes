"""Facturas de cartão de crédito + auto-pairing com pagamento na conta à ordem.

Todos os cartões deste utilizador são pagos a partir da conta Santander à ordem.
Pairing automático: pagamento "Créditos" na santander com valor == |factura.valor|
e |data − data_debito| ≤ 7 dias → liga.
"""
from datetime import date, timedelta
from collections import defaultdict
from ..models import db, Transacao, FacturaCartao, SaldoConta, Categoria, SaldoCorretora
from .money import centimos_to_eur


CONTAS_CARTAO = {'credito_santander', 'bankinter_cc', 'cetelem'}
CONTA_PAGAMENTO_CC = 'santander'  # default, mas o pairing percorre todas
TOLERANCIA_DIAS_PAIRING = 7

# Mapeamento descritivo → cartão destino. Usado para identificar a que cartão
# se refere cada pagamento (categoria 'Créditos') na conta de origem.
# Cada chave é uma substring do descritivo; a primeira que dê match define o cartão.
MAPEAMENTO_DESCRITIVO_CARTAO = {
    '31005126737670011': 'credito_santander',  # Santander à ordem → Cartão Santander
    'CARTOES BKCF':       'bankinter_cc',       # Bankinter à ordem → Cartão Bankinter
    'PAG.CTA.CART.':      'credito_santander',  # fallback genérico Santander
    'CETELEM':            'cetelem',            # match directo se aparecer "CETELEM" no descritivo
    '*5551 20839':        'cetelem',            # entidade MB 5551 referência 20839 → Cetelem
}

# Padrões que NÃO são pagamentos de cartão mesmo que apareçam categorizados 'Créditos'.
# Exclusão dura — protege a invariante "Σ pagamentos ≤ Σ utilizações".
DESCRITIVOS_NAO_SAO_PAGAMENTO_CARTAO = (
    'PAG. ANTECIPADO',  # amortização de capital de crédito pessoal
    'PAG ANTECIPADO',
    'JUROS ULTRAP',     # juros, não pagamento
    'IMPOSTO SELO',     # imposto, não pagamento
)


def _detectar_cartao_pagamento(transacao):
    """Determina a que cartão pertence um pagamento, com base no descritivo."""
    desc = (transacao.descricao or '').upper()
    for chave, cartao in MAPEAMENTO_DESCRITIVO_CARTAO.items():
        if chave.upper() in desc:
            return cartao
    return None


def _id_cat_creditos():
    cat = Categoria.query.filter_by(nome='Créditos').first()
    return cat.id if cat else None


def criar_factura_de_extracto(cartao, data_fecho, valor_centimos, importacao_id=None, transacoes_ids=None):
    """Cria uma FacturaCartao para um extracto importado.
    valor_centimos é o módulo da dívida (positivo).
    Vincula transações à factura via factura_cartao_id.
    """
    if not data_fecho or valor_centimos == 0:
        return None
    # Já existe factura para este cartão neste fecho? (idempotência)
    existente = FacturaCartao.query.filter_by(cartao=cartao, data_fecho=data_fecho).first()
    if existente:
        return existente
    # Estimar data de débito: dia 8 do mês seguinte (heurística PT comum)
    if data_fecho.month == 12:
        data_debito = date(data_fecho.year + 1, 1, 8)
    else:
        data_debito = date(data_fecho.year, data_fecho.month + 1, 8)
    f = FacturaCartao(
        cartao=cartao,
        data_fecho=data_fecho,
        data_debito=data_debito,
        valor_centimos=abs(int(valor_centimos)),
        estado='fechada',
        importacao_id=importacao_id,
    )
    db.session.add(f)
    db.session.flush()
    if transacoes_ids:
        Transacao.query.filter(Transacao.id.in_(transacoes_ids)).update(
            {Transacao.factura_cartao_id: f.id}, synchronize_session=False
        )
    db.session.commit()
    return f


def pairing_automatico():
    """Conta-corrente FIFO por cartão.

    Lógica de gestor financeiro: cada pagamento abate à factura mais antiga
    em aberto desse cartão. Suporta:
      - pagamento total (cobre 1 factura completamente)
      - pagamento parcial (factura fica 'parcialmente_paga')
      - pagamento que cobre múltiplas facturas
      - pagamento antecipado (sem factura ainda) → fica em crédito

    Identifica o cartão de cada pagamento pelo descritivo
    (MAPEAMENTO_DESCRITIVO_CARTAO).
    """
    cat_id = _id_cat_creditos()
    if not cat_id:
        return {'pareados': 0, 'parcial': 0, 'sem_factura_destino': 0, 'cartoes_processados': 0, 'detalhe': []}

    # Recolher TODOS os pagamentos categoria Créditos em qualquer conta de origem
    pagamentos = Transacao.query.filter(
        Transacao.categoria_id == cat_id,
        Transacao.valor < 0,
    ).order_by(Transacao.data).all()
    pagamentos = [p for p in pagamentos if -p.valor >= 100]  # ignora < €1
    # Filtrar descritivos que NÃO são pagamentos de cartão (amortizações, juros, etc.)
    pagamentos = [
        p for p in pagamentos
        if not any(padrao in (p.descricao or '').upper() for padrao in DESCRITIVOS_NAO_SAO_PAGAMENTO_CARTAO)
    ]

    # Limpar pairings antigos para começar do zero (idempotente)
    for f in FacturaCartao.query.all():
        if f.estado != 'paga' and f.valor_pago_centimos > 0:
            continue  # mantém estado paga inalterado
    # NOTE: vamos recalcular tudo. Reset suave dos campos de pagamento:
    for f in FacturaCartao.query.all():
        f.valor_pago_centimos = 0
        f.transacao_pagamento_id = None
        if f.estado == 'paga' or f.estado == 'parcialmente_paga':
            f.estado = 'fechada'
    for p in pagamentos:
        p.factura_cartao_id = None
    db.session.flush()

    # Agrupar pagamentos por cartão
    por_cartao = defaultdict(list)
    sem_factura_destino = 0
    for p in pagamentos:
        cartao = _detectar_cartao_pagamento(p)
        if not cartao:
            sem_factura_destino += 1
            continue
        por_cartao[cartao].append(p)

    pareados = 0
    parcial = 0
    detalhe = []

    for cartao, pagts in por_cartao.items():
        facturas = FacturaCartao.query.filter_by(cartao=cartao).order_by(FacturaCartao.data_fecho).all()
        if not facturas:
            continue

        idx_factura = 0
        credito_excedente = 0  # pagamento adiantado sem factura ainda
        for pgto in pagts:
            valor_pgto_restante = -pgto.valor + credito_excedente
            credito_excedente = 0
            primeira_factura_aplicada = None

            while valor_pgto_restante > 0 and idx_factura < len(facturas):
                f = facturas[idx_factura]
                # Só aplicar se a factura tiver fechado antes ou na mesma altura do pagamento
                # (tolerância de 30 dias antes do pagamento, para apanhar pagamentos antecipados)
                janela_inicio = (pgto.data - f.data_fecho).days
                if janela_inicio < -30:
                    # Pagamento ANTES de a factura existir → guardar como crédito
                    break
                em_aberto = f.valor_centimos - f.valor_pago_centimos
                if em_aberto <= 0:
                    idx_factura += 1
                    continue
                aplicar = min(valor_pgto_restante, em_aberto)
                f.valor_pago_centimos += aplicar
                valor_pgto_restante -= aplicar
                if primeira_factura_aplicada is None:
                    primeira_factura_aplicada = f
                if f.valor_pago_centimos >= f.valor_centimos:
                    f.estado = 'paga'
                    pareados += 1
                    detalhe.append({
                        'pagamento_id': pgto.id, 'data': pgto.data.isoformat(),
                        'valor': -pgto.valor / 100,
                        'factura_id': f.id, 'cartao': f.cartao,
                        'tipo': 'cobertura_total',
                    })
                    idx_factura += 1
                else:
                    f.estado = 'parcialmente_paga'

            if primeira_factura_aplicada:
                pgto.factura_cartao_id = primeira_factura_aplicada.id
                if primeira_factura_aplicada.transacao_pagamento_id is None:
                    primeira_factura_aplicada.transacao_pagamento_id = pgto.id

            if valor_pgto_restante > 0:
                credito_excedente = valor_pgto_restante
                detalhe.append({
                    'pagamento_id': pgto.id, 'data': pgto.data.isoformat(),
                    'valor_excedente_eur': valor_pgto_restante / 100,
                    'cartao': cartao, 'tipo': 'pagamento_antecipado_ou_excedente',
                })

        # Contar facturas parcialmente pagas no fim
        for f in facturas:
            if f.estado == 'parcialmente_paga':
                parcial += 1

    db.session.commit()
    return {
        'pareados': pareados,
        'parcial': parcial,
        'sem_factura_destino': sem_factura_destino,
        'cartoes_processados': len(por_cartao),
        'detalhe': detalhe,
    }


def pairing_manual(transacao_id, factura_id):
    """Liga explicitamente um pagamento a uma factura."""
    p = Transacao.query.get(transacao_id)
    f = FacturaCartao.query.get(factura_id)
    if not p or not f:
        return None
    p.factura_cartao_id = f.id
    f.transacao_pagamento_id = p.id
    f.estado = 'paga'
    db.session.commit()
    return {'pagamento': p.to_dict(), 'factura': f.to_dict()}


def liquidez_real():
    """Calcula a Liquidez Real Disponível.
    = Σ saldos asset (à ordem + Trade Republic + corretoras EUR)
      − Σ utilizações em factura aberta (gastos não-facturados deste mês)
      − Σ facturas fechadas não pagas (compromissos próximos)
    """
    activos_centimos = 0
    detalhe = {'asset': {}, 'cc_aberta': {}, 'cc_pendente': {}, 'corretora': 0}

    # Asset
    for sc in SaldoConta.query.filter_by(tipo='asset').all():
        activos_centimos += sc.saldo_centimos
        detalhe['asset'][sc.conta] = {
            'nome': sc.descritivo or sc.conta,
            'saldo': centimos_to_eur(sc.saldo_centimos),
        }

    # Saldo corretora EUR (não temos data, snapshot)
    for s in SaldoCorretora.query.filter_by(moeda='EUR').all():
        cents = int(round(s.saldo * 100))
        activos_centimos += cents
        detalhe['corretora'] += centimos_to_eur(cents)

    # Facturas fechadas não pagas → dívida certa
    facturas_pendentes_cent = 0
    for f in FacturaCartao.query.filter_by(estado='fechada').all():
        facturas_pendentes_cent += f.valor_centimos
        detalhe['cc_pendente'][str(f.id)] = {
            'cartao': f.cartao,
            'data_fecho': f.data_fecho.isoformat(),
            'data_debito': f.data_debito.isoformat() if f.data_debito else None,
            'valor': centimos_to_eur(f.valor_centimos),
        }

    # Utilização em factura aberta (extracto CC actual com saldo negativo)
    # Aproximação Fase 3: usa saldo_centimos negativo das contas CC sem factura emitida no mês actual.
    cc_aberta_cent = 0
    hoje = date.today()
    for sc in SaldoConta.query.filter_by(tipo='credit').all():
        if sc.saldo_centimos >= 0:
            continue
        # Verifica se já há factura fechada para este cartão depois ou na data deste saldo
        ult_factura = FacturaCartao.query.filter_by(cartao=sc.conta).order_by(FacturaCartao.data_fecho.desc()).first()
        if ult_factura and sc.data_extrato and ult_factura.data_fecho >= sc.data_extrato:
            continue
        # Saldo CC negativo sem factura fechada posterior → utilização em ciclo aberto
        utilizacao = -sc.saldo_centimos
        # Subtrai facturas pendentes deste cartão (já contadas em cc_pendente)
        ja_facturado = sum(
            f.valor_centimos for f in FacturaCartao.query.filter_by(cartao=sc.conta, estado='fechada').all()
        )
        liq = max(0, utilizacao - ja_facturado)
        if liq > 0:
            cc_aberta_cent += liq
            detalhe['cc_aberta'][sc.conta] = {
                'nome': sc.descritivo or sc.conta,
                'utilizacao_aberta': centimos_to_eur(liq),
                'snapshot_data': sc.data_extrato.isoformat() if sc.data_extrato else None,
            }

    liquidez_cent = activos_centimos - facturas_pendentes_cent - cc_aberta_cent
    return {
        'liquidez_real': centimos_to_eur(liquidez_cent),
        'liquidez_centimos': liquidez_cent,
        'activos': centimos_to_eur(activos_centimos),
        'facturas_pendentes': centimos_to_eur(facturas_pendentes_cent),
        'cartao_aberto': centimos_to_eur(cc_aberta_cent),
        'detalhe': detalhe,
    }


def cartoes_em_uso():
    """Devolve, por cartão: factura aberta (utilização actual) + facturas pendentes."""
    resultado = {}
    hoje = date.today()
    for cartao in CONTAS_CARTAO:
        sc = SaldoConta.query.filter_by(conta=cartao).first()
        facturas = FacturaCartao.query.filter_by(cartao=cartao).order_by(FacturaCartao.data_fecho.desc()).all()
        pendentes = [f.to_dict() for f in facturas if f.estado == 'fechada']
        pagas = [f.to_dict() for f in facturas if f.estado == 'paga']
        utilizacao_aberta = 0
        if sc and sc.saldo_centimos < 0:
            utilizacao_total = -sc.saldo_centimos
            ja_facturado = sum(f.valor_centimos for f in facturas if f.estado == 'fechada')
            utilizacao_aberta = max(0, utilizacao_total - ja_facturado)
        resultado[cartao] = {
            'cartao': cartao,
            'descritivo': (sc.descritivo if sc else cartao),
            'utilizacao_aberta': centimos_to_eur(utilizacao_aberta),
            'facturas_pendentes': pendentes,
            'facturas_pagas_recentes': pagas[:3],
            'total_pendente': centimos_to_eur(sum(f.get('valor_centimos', 0) for f in pendentes)),
            'snapshot_saldo': centimos_to_eur(sc.saldo_centimos) if sc else None,
            'snapshot_data': sc.data_extrato.isoformat() if sc and sc.data_extrato else None,
        }
    return resultado
