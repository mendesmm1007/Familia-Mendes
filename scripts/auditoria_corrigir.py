"""Auditoria completa + correcções:

  1. Recriar facturas com utilização REAL do ciclo (soma das transacções dessa
     importação), não saldo cumulativo do extracto.
  2. Reclassificar pagamentos mal-categorizados:
     - 'PAG. ANTECIPADO' → categoria nova 'Empréstimos' (amortização)
     - Pagamentos cat. 'Créditos' < €1 → 'Comissões Bancárias' (juros)
  3. Re-correr pairing FIFO.
  4. Validar invariante: Σ pagamentos_emparelhados ≤ Σ utilizações_facturadas.
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Categoria, Transacao, FacturaCartao, Importacao
from app.services.cartoes import (
    criar_factura_de_extracto, pairing_automatico, CONTAS_CARTAO,
)
from app.services.event_store import emit
from app.services.money import centimos_to_eur
from app.services.categorizador_ia import aprender_regra
from datetime import date


def garantir_categoria_emprestimos():
    cat = Categoria.query.filter_by(nome='Empréstimos').first()
    if not cat:
        cat = Categoria(
            nome='Empréstimos', tipo='saida', cor='#7c3aed', icone='🏛️',
            sistema=True, fixa=True, camada_maslow=5, peso_hedonico=0.0,
        )
        db.session.add(cat)
        db.session.commit()
        print(f"  + Categoria nova 'Empréstimos' (id={cat.id})")
    else:
        print(f"  = Categoria 'Empréstimos' já existe (id={cat.id})")
    return cat


def reclassificar_pagamentos(cat_emprestimos):
    """Move 'PAG. ANTECIPADO' → Empréstimos. Move pequenos < €1 → Comissões."""
    cat_creditos = Categoria.query.filter_by(nome='Créditos').first()
    cat_comissoes = Categoria.query.filter_by(nome='Comissões Bancárias').first()
    if not cat_creditos or not cat_comissoes:
        return 0

    print("\n  Reclassificações:")
    movidas = 0
    # 1. PAG. ANTECIPADO → Empréstimos
    candidatas = Transacao.query.filter(
        Transacao.categoria_id == cat_creditos.id,
        Transacao.descricao.like('%PAG. ANTECIPADO%'),
    ).all()
    for t in candidatas:
        print(f"    - '{t.descricao}' €{t.valor/100:.2f} → Empréstimos")
        t.categoria_id = cat_emprestimos.id
        aprender_regra(t.descricao, cat_emprestimos.id, origem='manual', confianca=100)
        movidas += 1

    # 2. Pequenos pagamentos < €1 → Comissões
    pequenos = Transacao.query.filter(
        Transacao.categoria_id == cat_creditos.id,
        Transacao.valor > -100,  # < €1 absoluto
        Transacao.valor < 0,
    ).all()
    for t in pequenos:
        print(f"    - '{t.descricao}' €{t.valor/100:.4f} → Comissões Bancárias")
        t.categoria_id = cat_comissoes.id
        aprender_regra(t.descricao, cat_comissoes.id, origem='manual', confianca=100)
        movidas += 1

    db.session.commit()
    return movidas


def recriar_facturas_com_utilizacao_incremental():
    """Apaga facturas antigas e recria usando Σ transacções de cada importação
    como valor (modelo correcto: utilização do ciclo, não saldo cumulativo)."""
    # Reset
    for f in FacturaCartao.query.all():
        f.valor_pago_centimos = 0
        f.transacao_pagamento_id = None
    Transacao.query.update({Transacao.factura_cartao_id: None}, synchronize_session=False)
    db.session.flush()
    FacturaCartao.query.delete()
    db.session.commit()
    print("  · Facturas antigas apagadas")

    importacoes_cc = Importacao.query.filter(
        Importacao.tipo == 'extrato',
        Importacao.banco.in_(list(CONTAS_CARTAO)),
    ).order_by(Importacao.banco, Importacao.importada_em).all()

    facturas_criadas = []
    for imp in importacoes_cc:
        cartao = imp.banco
        trans = Transacao.query.filter_by(importacao_id=imp.id).all()
        if not trans:
            continue

        # Utilização real do ciclo: Σ saídas − Σ entradas (cashback)
        saidas = sum(-t.valor for t in trans if t.valor < 0)
        entradas = sum(t.valor for t in trans if t.valor > 0)
        utilizacao_liquida = saidas - entradas
        if utilizacao_liquida <= 0:
            print(f"  ! {cartao} imp={imp.id}: utilização líquida ≤ 0, skip")
            continue

        data_fecho = max(t.data for t in trans)
        f = criar_factura_de_extracto(
            cartao=cartao, data_fecho=data_fecho,
            valor_centimos=int(utilizacao_liquida),
            importacao_id=imp.id,
            transacoes_ids=[t.id for t in trans],
        )
        if f:
            facturas_criadas.append(f)
            emit('factura_cartao_emitida', {
                'factura_id': f.id, 'cartao': f.cartao,
                'data_fecho': f.data_fecho.isoformat(),
                'data_debito': f.data_debito.isoformat() if f.data_debito else None,
                'valor_centimos': f.valor_centimos,
                'origem': 'auditoria_corrigir',
            }, source='migracao', data_evento=f.data_fecho)
            print(f"  + {cartao:20s} {data_fecho}  utilização líquida=€{centimos_to_eur(int(utilizacao_liquida))}")
    return facturas_criadas


def validar_invariante():
    """Σ pagamentos emparelhados (alocados) deve ser ≤ Σ utilizações facturadas."""
    cat_creditos = Categoria.query.filter_by(nome='Créditos').first()
    if not cat_creditos:
        return None
    pagamentos = Transacao.query.filter(
        Transacao.categoria_id == cat_creditos.id,
        Transacao.valor < 0,
    ).all()
    pagamentos_relevantes = [p for p in pagamentos if -p.valor >= 100]
    soma_pagamentos = -sum(p.valor for p in pagamentos_relevantes)

    facturas = FacturaCartao.query.all()
    soma_utilizacoes = sum(f.valor_centimos for f in facturas)
    soma_alocado = sum(f.valor_pago_centimos for f in facturas)

    print(f"\n  Σ pagamentos (cat. Créditos):       €{centimos_to_eur(soma_pagamentos):>9.2f}")
    print(f"  Σ utilizações facturadas:           €{centimos_to_eur(soma_utilizacoes):>9.2f}")
    print(f"  Σ alocado (pagamentos→facturas):    €{centimos_to_eur(soma_alocado):>9.2f}")
    if soma_pagamentos > soma_utilizacoes + 100:
        print(f"  ⚠ INVARIANTE VIOLADA: pagaste €{centimos_to_eur(soma_pagamentos - soma_utilizacoes)} a mais do que as facturas conhecidas.")
        print(f"    Provável causa: facturas anteriores em meses não importados.")
    elif abs(soma_pagamentos - soma_alocado) <= 100:
        print(f"  ✓ Invariante respeitada (Σ pagamentos ≈ Σ alocado)")
    else:
        falta_alocar = soma_pagamentos - soma_alocado
        print(f"  ! Faltam alocar €{centimos_to_eur(falta_alocar)} (provável crédito adiantado para factura futura)")


def detalhe_por_cartao():
    print("\n  Detalhe por cartão:")
    for cartao in CONTAS_CARTAO:
        facturas = FacturaCartao.query.filter_by(cartao=cartao).order_by(FacturaCartao.data_fecho).all()
        if not facturas:
            continue
        print(f"\n    {cartao}:")
        soma_total = 0
        soma_pago = 0
        for f in facturas:
            ab = f.valor_centimos - f.valor_pago_centimos
            soma_total += f.valor_centimos
            soma_pago += f.valor_pago_centimos
            print(f"      · {f.data_fecho}  utilização=€{centimos_to_eur(f.valor_centimos):>7.2f}  pago=€{centimos_to_eur(f.valor_pago_centimos):>7.2f}  em aberto=€{centimos_to_eur(ab):>7.2f}  [{f.estado}]")
        print(f"      ── Σ utilização: €{centimos_to_eur(soma_total):.2f}  Σ pago: €{centimos_to_eur(soma_pago):.2f}")


def main():
    app = create_app()
    with app.app_context():
        print("══════════════════════════════════════════════════════════")
        print("AUDITORIA E CORRECÇÃO COMPLETA")
        print("══════════════════════════════════════════════════════════")

        print("\n[1] Categoria 'Empréstimos':")
        cat_emp = garantir_categoria_emprestimos()

        print("\n[2] Reclassificação de pagamentos mal-categorizados:")
        n = reclassificar_pagamentos(cat_emp)
        print(f"  → {n} transacção(ões) movida(s)")

        print("\n[3] Recriar facturas com utilização incremental:")
        facturas = recriar_facturas_com_utilizacao_incremental()
        print(f"  → {len(facturas)} factura(s) criada(s)")

        print("\n[4] Re-correr pairing FIFO:")
        res = pairing_automatico()
        print(f"  Cartões processados:  {res['cartoes_processados']}")
        print(f"  Facturas pagas:       {res['pareados']}")
        print(f"  Parcialmente pagas:   {res['parcial']}")

        print("\n[5] Validar invariante (Σ pagamentos ≤ Σ utilizações):")
        validar_invariante()

        detalhe_por_cartao()

        print("\n══════════════════════════════════════════════════════════")
        print("AUDITORIA CONCLUÍDA")
        print("══════════════════════════════════════════════════════════")


if __name__ == '__main__':
    main()
