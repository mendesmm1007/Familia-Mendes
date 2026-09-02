"""Relatório financeiro mensal — agrega os serviços existentes num único payload
para a página /relatorio-mensal (leitura rápida + impressão em PDF)."""
from collections import defaultdict
from datetime import date
from ..models import (
    db, Categoria, Transacao, SaldoConta, FacturaCartao,
    Ativo, TransacaoInvestimento, SaldoCorretora,
)
from .money import centimos_to_eur
from .periodo import (
    ano_mes_to_dates as _ano_mes_to_dates, mes_financeiro_rotulo,
    mes_financeiro_anterior, label_mes_financeiro_pt,
)
from .savings_rate import savings_rate
from .narrativa import gerar_narrativa
from .orcamentos import consumo_mes_completo
from .maslow import piramide_maslow
from .anomalias import anomalias_por_categoria
from .subscricoes import subscricoes_activas
from .latte_factor import latte_factor_detectado
from .market_data import obter_precos, obter_taxa_cambio


def _id_cat(nome):
    cat = Categoria.query.filter_by(nome=nome).first()
    return cat.id if cat else None


def _delta_pct(actual, prev):
    if not prev:
        return None
    return round((actual - prev) / abs(prev) * 100, 1)


def _gastos_por_categoria(ano_mes):
    """Cêntimos de saída por categoria, excluindo TI/Créditos e transferências pendentes."""
    inicio, fim = _ano_mes_to_dates(ano_mes)
    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')
    trans = Transacao.query.filter(
        Transacao.data >= inicio, Transacao.data < fim, Transacao.valor < 0,
    ).all()
    out = defaultdict(int)
    for t in trans:
        if t.categoria_id in (cat_ti, cat_creditos, None):
            continue
        if t.estado_transferencia == 'pendente':
            continue
        out[t.categoria_id] += -t.valor
    return out


def _ranking_categorias(ano_mes, mes_anterior, top=8):
    cats_by_id = {c.id: c for c in Categoria.query.all()}
    actual = _gastos_por_categoria(ano_mes)
    anterior = _gastos_por_categoria(mes_anterior)

    itens = []
    for cat_id, cent in actual.items():
        cat = cats_by_id.get(cat_id)
        if not cat or cent <= 0:
            continue
        itens.append({
            'categoria_id': cat_id,
            'nome': cat.nome,
            'cor': cat.cor,
            'valor': centimos_to_eur(cent),
            'delta_pct': _delta_pct(cent, anterior.get(cat_id, 0)),
        })
    itens.sort(key=lambda x: -x['valor'])
    top_itens = itens[:top]
    maior = top_itens[0]['valor'] if top_itens else 0
    for it in top_itens:
        it['pct_do_maior'] = round(it['valor'] / maior * 100, 1) if maior > 0 else 0
    return top_itens


def _transacoes_recentes(ano_mes, limite=12):
    inicio, fim = _ano_mes_to_dates(ano_mes)
    cat_ti = _id_cat('Transferências Internas')
    cat_creditos = _id_cat('Créditos')
    trans = Transacao.query.filter(
        Transacao.data >= inicio, Transacao.data < fim, Transacao.valor < 0,
    ).order_by(Transacao.data.desc(), Transacao.id.desc()).limit(limite * 4).all()

    out = []
    for t in trans:
        if t.categoria_id in (cat_ti, cat_creditos, None):
            continue
        if t.estado_transferencia == 'pendente':
            continue
        out.append({
            'data': t.data.isoformat(),
            'descricao': t.descricao,
            'valor': centimos_to_eur(t.valor),
            'categoria_nome': t.categoria.nome if t.categoria else None,
            'categoria_cor': t.categoria.cor if t.categoria else None,
        })
        if len(out) >= limite:
            break
    return out


def _contas_e_cartoes(ano_mes):
    inicio, fim = _ano_mes_to_dates(ano_mes)
    saldos = SaldoConta.query.all()

    contas = sorted(
        [{'conta': s.conta, 'descritivo': s.descritivo or s.conta, 'saldo': s.saldo_eur}
         for s in saldos if s.tipo == 'asset'],
        key=lambda c: -c['saldo'],
    )

    cartoes = []
    for s in saldos:
        if s.tipo != 'credit':
            continue
        fact = FacturaCartao.query.filter(
            FacturaCartao.cartao == s.conta,
            FacturaCartao.data_fecho >= inicio, FacturaCartao.data_fecho < fim,
        ).order_by(FacturaCartao.data_fecho.desc()).first()
        cartoes.append({
            'cartao': s.conta,
            'descritivo': s.descritivo or s.conta,
            'valor': centimos_to_eur(fact.valor_centimos) if fact else None,
            'estado': fact.estado if fact else 'sem_fatura',
        })
    return contas, cartoes


def _xtb_totais():
    """Réplica simplificada do somatório usado em /api/investimentos/precos:
    valor de mercado da carteira + saldo disponível na corretora, tudo em EUR."""
    try:
        ativos = Ativo.query.filter_by(ativo=True).all()
        tickers = [a.ticker for a in ativos]
        precos = obter_precos(tickers)
        eurusd = obter_taxa_cambio() or 1.0

        valor_atual_eur = 0.0
        valor_investido_eur = 0.0
        for ativo in ativos:
            transacoes = TransacaoInvestimento.query.filter_by(
                ativo_id=ativo.id
            ).order_by(TransacaoInvestimento.data).all()

            qty_total, custo_total = 0.0, 0.0
            for t in transacoes:
                if t.tipo == 'compra':
                    custo_total += t.quantidade * t.preco_unitario + t.comissao
                    qty_total += t.quantidade
                elif t.tipo == 'venda':
                    if qty_total > 0:
                        custo_total -= t.quantidade * (custo_total / qty_total)
                    qty_total -= t.quantidade

            if qty_total <= 0.0001:
                continue

            preco_fecho = precos.get(ativo.ticker, {}).get('preco', 0)
            valor_atual = qty_total * preco_fecho
            valor_investido = custo_total
            if ativo.moeda == 'USD' and eurusd > 0:
                valor_atual /= eurusd
                valor_investido /= eurusd
            valor_atual_eur += valor_atual
            valor_investido_eur += valor_investido

        saldos = SaldoCorretora.query.filter_by(corretora='xtb').all()
        saldo_eur = sum(s.saldo for s in saldos if s.moeda == 'EUR')
        saldo_usd = sum(s.saldo for s in saldos if s.moeda == 'USD')
        saldo_disponivel_eur = saldo_eur + (saldo_usd / eurusd if eurusd > 0 else 0)

        return {
            'disponivel': True,
            'valor_investido': round(valor_investido_eur, 2),
            'valor_atual': round(valor_atual_eur, 2),
            'saldo_disponivel': round(saldo_disponivel_eur, 2),
            'total': round(valor_atual_eur + saldo_disponivel_eur, 2),
        }
    except Exception:
        return {'disponivel': False, 'valor_investido': 0, 'valor_atual': 0, 'saldo_disponivel': 0, 'total': 0}


def gerar_relatorio_mensal(ano_mes: str = None):
    if not ano_mes:
        ano_mes = mes_financeiro_rotulo(date.today())
    mes_anterior = mes_financeiro_anterior(ano_mes)

    sr_actual = savings_rate(ano_mes)
    sr_anterior = savings_rate(mes_anterior)

    narr = gerar_narrativa(ano_mes)
    narrativa_texto = narr.get('texto')

    orcamento = consumo_mes_completo(ano_mes)
    maslow = piramide_maslow(ano_mes)
    categorias = _ranking_categorias(ano_mes, mes_anterior)
    contas, cartoes = _contas_e_cartoes(ano_mes)
    xtb = _xtb_totais()

    latte = latte_factor_detectado(meses=3)

    return {
        'ano_mes': ano_mes,
        'periodo_label': label_mes_financeiro_pt(ano_mes),
        'mes_anterior': mes_anterior,
        'kpis': {
            'entradas': sr_actual['entradas'],
            'entradas_delta_pct': _delta_pct(sr_actual['entradas_centimos'], sr_anterior['entradas_centimos']),
            'saidas': sr_actual['saidas'],
            'saidas_delta_pct': _delta_pct(sr_actual['saidas_centimos'], sr_anterior['saidas_centimos']),
            'poupanca': sr_actual['poupanca'],
            'poupanca_delta_pct': _delta_pct(sr_actual['poupanca_centimos'], sr_anterior['poupanca_centimos']),
            'taxa': sr_actual['taxa'],
            'taxa_delta_pp': (
                round(sr_actual['taxa'] - sr_anterior['taxa'], 1)
                if sr_actual['taxa'] is not None and sr_anterior['taxa'] is not None else None
            ),
        },
        'narrativa': narrativa_texto,
        'orcamento': orcamento,
        'categorias': categorias,
        'maslow': maslow,
        'alertas': {
            'anomalias': anomalias_por_categoria(meses=6)[:3],
            'subscricoes': subscricoes_activas(),
            'latte_factor': {
                'lista': latte['lista'][:3],
                'impacto_total_30y': round(latte['impacto_total_30y'], 2),
            },
        },
        'contas': contas,
        'cartoes': cartoes,
        'xtb': xtb,
        'transacoes_recentes': _transacoes_recentes(ano_mes),
    }
