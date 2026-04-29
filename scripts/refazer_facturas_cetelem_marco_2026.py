"""Refaz a factura Cetelem Mar/2026 dividindo em 2 ciclos.

Regra: o ciclo da Cetelem fecha no dia em que aparece 'Pagamento por ENT/REF'
no extracto. Em Mar/2026 foi 20/3. Logo:
  Ciclo A: 1-19/3  → factura fechada (paga pelo +483,58€ Santander que pareia)
  Ciclo B: 20-31/3 → factura aberta (paga no próximo ciclo)

Idempotente: se já existirem 2 facturas Mar/2026, aborta. Se existir só 1
(a errada de 626,32€), apaga-a e cria as 2 correctas.
"""
import os
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Transacao, FacturaCartao
from app.services.money import centimos_to_eur
from app.services.cartoes import criar_factura_de_extracto, pairing_automatico
from app.services.event_store import emit


CARTAO = 'cetelem'
DATA_PAGAMENTO_ENTREF = date(2026, 3, 20)  # dia que fecha o ciclo A
MES_INICIO = date(2026, 3, 1)
MES_FIM = date(2026, 3, 31)


def main():
    app = create_app()
    with app.app_context():
        print("== Refazer facturas Cetelem Mar/2026 em 2 ciclos ==\n")

        # Pre-flight
        transacoes = Transacao.query.filter(
            Transacao.conta == CARTAO,
            Transacao.data >= MES_INICIO,
            Transacao.data <= MES_FIM,
        ).order_by(Transacao.data, Transacao.id).all()
        n_total = len(transacoes)
        if n_total != 46:
            print(f"ABORTADO: esperava 46 transacções cetelem em Mar/2026, tenho {n_total}")
            sys.exit(1)

        # Ciclo A: data <= 19/3 (antes do pagamento)
        ciclo_a = [t for t in transacoes if t.data < DATA_PAGAMENTO_ENTREF]
        ciclo_b = [t for t in transacoes if t.data >= DATA_PAGAMENTO_ENTREF]
        soma_a = sum(t.valor for t in ciclo_a)
        soma_b = sum(t.valor for t in ciclo_b)
        print(f"Ciclo A (1-19/3): {len(ciclo_a)} transacções, soma {centimos_to_eur(soma_a)} €")
        print(f"Ciclo B (20-31/3): {len(ciclo_b)} transacções, soma {centimos_to_eur(soma_b)} €")
        if len(ciclo_a) != 19 or len(ciclo_b) != 27:
            print(f"ABORTADO: contagem por ciclo errada (esperava 19+27, tenho {len(ciclo_a)}+{len(ciclo_b)})")
            sys.exit(1)

        # Idempotência: se já existem 2 facturas Mar/2026, abortar
        facturas_existentes = FacturaCartao.query.filter(
            FacturaCartao.cartao == CARTAO,
            FacturaCartao.data_fecho >= MES_INICIO,
            FacturaCartao.data_fecho <= MES_FIM,
        ).all()
        if len(facturas_existentes) >= 2:
            print(f"ABORTADO: já existem {len(facturas_existentes)} facturas Mar/2026 (esperado=2 já refeitas).")
            for f in facturas_existentes:
                print(f"  #{f.id}: {f.data_fecho} {centimos_to_eur(f.valor_centimos)} € {f.estado}")
            sys.exit(1)

        # Identificar a factura única errada (a apagar)
        factura_errada = None
        importacao_id = None
        for f in facturas_existentes:
            if f.data_fecho == MES_FIM and f.valor_centimos == abs(soma_a + soma_b):
                factura_errada = f
                importacao_id = f.importacao_id
                break
        if not factura_errada:
            print(f"ABORTADO: não encontrei a factura única antiga para apagar")
            for f in facturas_existentes:
                print(f"  #{f.id}: {f.data_fecho} {centimos_to_eur(f.valor_centimos)} € {f.estado}")
            sys.exit(1)
        print(f"\nFactura errada a apagar: #{factura_errada.id} ({centimos_to_eur(factura_errada.valor_centimos)} €)")

        # Reapontar transacoes para NULL e apagar factura
        Transacao.query.filter(Transacao.factura_cartao_id == factura_errada.id).update(
            {Transacao.factura_cartao_id: None}, synchronize_session=False
        )
        db.session.delete(factura_errada)
        db.session.commit()
        print("→ Apagada e transacções desligadas.\n")

        # Ciclo A
        factura_a = criar_factura_de_extracto(
            cartao=CARTAO,
            data_fecho=DATA_PAGAMENTO_ENTREF,
            valor_centimos=abs(soma_a),
            importacao_id=importacao_id,
            transacoes_ids=[t.id for t in ciclo_a],
        )
        print(f"Factura A: id={factura_a.id}, data_fecho={factura_a.data_fecho}, "
              f"data_debito={factura_a.data_debito}, valor={centimos_to_eur(factura_a.valor_centimos)} €, "
              f"estado={factura_a.estado}")
        emit('factura_cartao_emitida', {
            'factura_id': factura_a.id, 'cartao': factura_a.cartao,
            'data_fecho': factura_a.data_fecho.isoformat(),
            'data_debito': factura_a.data_debito.isoformat() if factura_a.data_debito else None,
            'valor_centimos': factura_a.valor_centimos,
            'importacao_id': factura_a.importacao_id,
        }, source='manual', data_evento=factura_a.data_fecho)

        # Ciclo B (criada manualmente para forçar estado='aberta')
        factura_b = FacturaCartao(
            cartao=CARTAO,
            data_fecho=MES_FIM,
            data_debito=None,
            valor_centimos=abs(soma_b),
            estado='aberta',
            importacao_id=importacao_id,
        )
        db.session.add(factura_b)
        db.session.flush()
        Transacao.query.filter(
            Transacao.id.in_([t.id for t in ciclo_b])
        ).update({Transacao.factura_cartao_id: factura_b.id}, synchronize_session=False)
        db.session.commit()
        print(f"Factura B: id={factura_b.id}, data_fecho={factura_b.data_fecho}, "
              f"data_debito={factura_b.data_debito}, valor={centimos_to_eur(factura_b.valor_centimos)} €, "
              f"estado={factura_b.estado}")
        emit('factura_cartao_emitida', {
            'factura_id': factura_b.id, 'cartao': factura_b.cartao,
            'data_fecho': factura_b.data_fecho.isoformat(),
            'data_debito': None,
            'valor_centimos': factura_b.valor_centimos,
            'importacao_id': factura_b.importacao_id,
        }, source='manual', data_evento=factura_b.data_fecho)

        # Pairing automático
        print("\nPairing automático:")
        pair = pairing_automatico()
        print(f"  pareadas: {pair.get('pareados', 0)}, parciais: {pair.get('parcial', 0)}, "
              f"sem destino: {pair.get('sem_factura_destino', 0)}, "
              f"cartões: {pair.get('cartoes_processados', 0)}")

        # Invariante
        n_a = Transacao.query.filter_by(factura_cartao_id=factura_a.id).count()
        n_b = Transacao.query.filter_by(factura_cartao_id=factura_b.id).count()
        s_a = db.session.query(db.func.sum(Transacao.valor)).filter_by(factura_cartao_id=factura_a.id).scalar() or 0
        s_b = db.session.query(db.func.sum(Transacao.valor)).filter_by(factura_cartao_id=factura_b.id).scalar() or 0
        print(f"\nInvariante: {n_a}+{n_b}={n_a+n_b} (esperado 46) | "
              f"{centimos_to_eur(s_a)} + {centimos_to_eur(s_b)} = {centimos_to_eur(s_a+s_b)} € "
              f"(esperado -626,32 €)")

        print("\n== Concluído. ==")


if __name__ == '__main__':
    main()
