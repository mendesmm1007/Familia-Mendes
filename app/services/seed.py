"""Seed e marcação de categorias e contas críticas do sistema.

Garante que existem categorias com nomes exactos esperados pela lógica
da app (Transferências Internas, Créditos, etc.) e marca-as como
`sistema=True` para protecção contra apagamento/renomeação.

Garante também que cada conta conhecida tem registo em `SaldoConta`
com o `tipo` correcto (asset/credit).
"""
from ..models import db, Categoria, SaldoConta


# Categorias críticas — nomes que a lógica de filtros (api.py) procura
CATEGORIAS_SISTEMA = [
    {'nome': 'Transferências Internas', 'tipo': 'saida',   'cor': '#1e293b', 'icone': '🔄'},
    {'nome': 'Créditos',                'tipo': 'saida',   'cor': '#991b1b', 'icone': '💳'},
    {'nome': 'Reembolsos',              'tipo': 'entrada', 'cor': '#14b8a6', 'icone': '↩️'},
    {'nome': 'Comissões Bancárias',     'tipo': 'saida',   'cor': '#334155', 'icone': '🏦'},
    {'nome': 'Imposto Selo Cartão',     'tipo': 'saida',   'cor': '#7f1d1d', 'icone': '🏛️'},
    {'nome': 'Ajuste de Reconciliação', 'tipo': 'saida',   'cor': '#475569', 'icone': '⚖️'},
    {'nome': 'Transferências para Terceiros', 'tipo': 'saida', 'cor': '#0f172a', 'icone': '↗️'},
    {'nome': 'Operações de Capital',    'tipo': 'saida',   'cor': '#475569', 'icone': '🏛️'},
]


# Contas conhecidas — nome → (descritivo, tipo)
CONTAS_CONHECIDAS = {
    'santander':         ('Santander à ordem',     'asset'),
    'bankinter':         ('Bankinter à ordem',     'asset'),
    'trade_republic':    ('Trade Republic',        'asset'),
    'bpi':               ('BPI ordem',             'asset'),
    'credito_santander': ('Cartão Santander',      'credit'),
    'bankinter_cc':      ('Cartão Bankinter',      'credit'),
    'cetelem':           ('Cartão Cetelem',        'credit'),
}


def seed_categorias_sistema():
    """Cria/actualiza categorias críticas e marca-as como sistema."""
    for cat_def in CATEGORIAS_SISTEMA:
        existente = Categoria.query.filter_by(nome=cat_def['nome']).first()
        if existente:
            if not existente.sistema:
                existente.sistema = True
        else:
            db.session.add(Categoria(sistema=True, **cat_def))
    db.session.commit()


def seed_contas_conhecidas():
    """Cria registos SaldoConta com tipo correcto para contas conhecidas
    que ainda não tenham registo (a saldo zero). Não toca em saldos existentes."""
    for conta, (descritivo, tipo) in CONTAS_CONHECIDAS.items():
        sc = SaldoConta.query.filter_by(conta=conta).first()
        if not sc:
            sc = SaldoConta(
                conta=conta,
                saldo=0.0,
                saldo_centimos=0,
                tipo=tipo,
                descritivo=descritivo,
            )
            db.session.add(sc)
        else:
            # Actualiza tipo e descritivo se vazios/incorrectos
            if not sc.tipo or sc.tipo == 'asset' and tipo == 'credit':
                sc.tipo = tipo
            if not sc.descritivo:
                sc.descritivo = descritivo
    db.session.commit()
