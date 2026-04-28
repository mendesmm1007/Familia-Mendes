"""Backfill total — aplica todas as funcionalidades das Fases 3/5 aos dados existentes:

  1. Cria FacturaCartao retroactiva para cada Importacao de cartão de crédito.
  2. Corre pairing_automatico() para emparelhar pagamentos↔facturas.
  3. Aplica orçamentos sugeridos pela média 3M ao mês actual.
  4. Recategoriza pendentes (idempotente).
  5. Imprime relatório final de reconciliação.

Idempotente. Pode ser corrido múltiplas vezes.
"""
import os
import sys
from datetime import datetime, date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import (
    db, Importacao, Transacao, FacturaCartao, OrcamentoCategoria,
    SaldoConta, SnapshotSaldo, Categoria,
)
from app.services.cartoes import criar_factura_de_extracto, pairing_automatico, CONTAS_CARTAO
from app.services.event_store import emit, saldo_em_data
from app.services.money import centimos_to_eur, eur_to_centimos
from app.services.orcamentos import propor_orcamentos_por_media, definir_orcamento
from app.services.categorizador_ia import categorizar_transacoes_pendentes
from app.services.reconciliacao import saude_global


def backfill_facturas():
    print("== 1) Backfill de facturas de cartão ==")
    importacoes_cc = Importacao.query.filter(
        Importacao.tipo == 'extrato',
        Importacao.banco.in_(list(CONTAS_CARTAO)),
    ).order_by(Importacao.importada_em).all()

    if not importacoes_cc:
        print("  (sem importações de cartão de crédito)")
        return []

    facturas_criadas = []
    for imp in importacoes_cc:
        cartao = imp.banco
        # Transacoes desta importacao
        trans = Transacao.query.filter_by(importacao_id=imp.id).all()
        if not trans:
            print(f"  ! Importação {imp.id} ({cartao}) sem transações — skip")
            continue

        data_fecho = max(t.data for t in trans)
        # Verifica se já existe factura para este cartão neste fecho
        existente = FacturaCartao.query.filter_by(cartao=cartao, data_fecho=data_fecho).first()
        if existente:
            print(f"  = {cartao} {data_fecho}: factura já existia (id={existente.id})")
            facturas_criadas.append(existente)
            continue

        # Saldo na data do fecho (time-travel) — usa o snapshot/projecção
        saldo_cent = saldo_em_data(cartao, data_fecho)
        valor_factura_cent = abs(saldo_cent)
        if valor_factura_cent == 0:
            print(f"  ! {cartao} {data_fecho}: saldo zero — skip")
            continue

        f = criar_factura_de_extracto(
            cartao=cartao,
            data_fecho=data_fecho,
            valor_centimos=valor_factura_cent,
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
                'importacao_id': f.importacao_id,
                'origem': 'backfill',
            }, source='migracao', data_evento=f.data_fecho)
            print(f"  + {cartao} fecho={data_fecho} valor=€{centimos_to_eur(f.valor_centimos)} débito={f.data_debito}")

    print(f"  → Total: {len(facturas_criadas)} factura(s).")
    return facturas_criadas


def backfill_pairing():
    print("\n== 2) Pairing automático ==")
    res = pairing_automatico()
    print(f"  + Pareados: {res['pareados']}")
    print(f"  ? Ambíguos: {res['ambiguos']}")
    print(f"  - Sem match: {res['sem_match']}")
    return res


def backfill_orcamentos():
    print("\n== 3) Orçamentos sugeridos para mês actual ==")
    hoje = date.today()
    ano_mes = f'{hoje.year}-{hoje.month:02d}'
    sugestoes = propor_orcamentos_por_media(ano_mes, meses=3)
    if not sugestoes:
        print("  (sem dados históricos)")
        return []
    aplicados = []
    for s in sugestoes:
        if s['sugerido_centimos'] <= 0:
            continue
        # Se já existir orçamento para este mês/categoria, não sobrescrever
        existente = OrcamentoCategoria.query.filter_by(
            ano_mes=ano_mes, categoria_id=s['categoria_id'],
        ).first()
        if existente:
            print(f"  = {s['categoria_nome']:25s} já tinha orçamento (€{centimos_to_eur(existente.limite_centimos)})")
            continue
        orc = definir_orcamento(ano_mes, s['categoria_id'], s['sugerido'])
        emit('orcamento_definido', {
            'ano_mes': ano_mes, 'categoria_id': s['categoria_id'],
            'limite_centimos': orc.limite_centimos, 'origem': 'backfill_media_3m',
        }, source='migracao')
        aplicados.append(orc)
        print(f"  + {s['categoria_nome']:25s} → €{s['sugerido']:.2f} (média 3M: €{s['media']:.2f})")
    print(f"  → Total: {len(aplicados)} orçamento(s) aplicado(s).")
    return aplicados


def backfill_categorizacao():
    print("\n== 4) Recategorização de pendentes ==")
    rel = categorizar_transacoes_pendentes(limite=10000)
    print(f"  Total pendentes: {rel['total_pendentes']}")
    print(f"  Cache local:     {rel['por_regra_local']}")
    print(f"  Keyword:         {rel['por_keyword']}")
    print(f"  Claude:          {rel['por_claude']}")
    print(f"  Custo:           ${rel['custo_usd_total']:.4f}")
    return rel


def relatorio_final():
    print("\n== 5) Reconciliação tridimensional pós-backfill ==")
    s = saude_global()
    print(f"  Estado global: {s['estado']}")
    print(f"  Problemas: {len(s['problemas'])}")
    for p in s['problemas']:
        print(f"    - {p['conta']:18s} eixo={p['eixo']:10s} delta=€{p['delta']}")
    cruzado = s.get('cruzado', {})
    if cruzado:
        print(f"  Cruzado: Σ pagamentos €{cruzado.get('soma_pagamentos',0):.2f} vs Σ facturas pagas €{cruzado.get('soma_facturas_pagas',0):.2f} → Δ €{cruzado.get('delta',0):.2f}")
    return s


def main():
    app = create_app()
    with app.app_context():
        print(f"=========================================")
        print(f"BACKFILL COMPLETO — {datetime.now().isoformat()[:19]}")
        print(f"=========================================\n")

        facturas = backfill_facturas()
        pairing = backfill_pairing() if facturas else None
        orcamentos = backfill_orcamentos()
        cat = backfill_categorizacao()
        s = relatorio_final()

        print("\n=========================================")
        print("CONCLUÍDO")
        print("=========================================")
        print(f"  • Facturas criadas:       {len(facturas)}")
        if pairing:
            print(f"  • Pairings automáticos:   {pairing['pareados']}")
        print(f"  • Orçamentos aplicados:   {len(orcamentos)}")
        print(f"  • Recategorizadas Claude: {cat['por_claude']}")
        print(f"  • Estado reconciliação:   {s['estado']}")


if __name__ == '__main__':
    main()
