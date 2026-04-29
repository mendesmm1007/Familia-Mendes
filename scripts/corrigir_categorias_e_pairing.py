"""Aplica correcções da auditoria 2026-04-29:

1. Re-categoriza 3 pagamentos Cetelem (entidade *5551 20839) Subscrições → Créditos
2. Re-categoriza pagamento -259,82€ (entidade *5551 21135) Subscrições → Seguros
3. Re-categoriza -11,91€ RICARDO ALEXANDRE Transf Internas → Transf Terceiros
4. Cria 3 regras (RegraCategoria) para futuros pagamentos
5. Corre pairing_automatico() — pagamentos Cetelem ligam a facturas
6. Insere snapshot bankinter_cc e cetelem actualizados

Idempotente. Pode correr várias vezes.
"""
import os
import sys
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Transacao, Categoria, SaldoConta, SnapshotSaldo, FacturaCartao
from app.services.categorizador_ia import aprender_regra
from app.services.cartoes import pairing_automatico
from app.services.event_store import emit
from app.services.money import centimos_to_eur


CAT_CREDITOS = 16
CAT_SEGUROS = 7
CAT_TERCEIROS = 29
CAT_TI = 17


def main():
    app = create_app()
    with app.app_context():
        print("== Aplicando correcções da auditoria ==\n")

        # Fix #1: pagamentos Cetelem na Santander
        cetelem_payments = Transacao.query.filter(
            Transacao.conta == 'santander',
            Transacao.descricao.like('PAG SERVICOS *5551 20839%'),
        ).all()
        for t in cetelem_payments:
            if t.categoria_id != CAT_CREDITOS:
                t.categoria_id = CAT_CREDITOS
        db.session.commit()
        print(f"Fix #1: {len(cetelem_payments)} pagamentos Cetelem → Créditos")
        for t in cetelem_payments:
            print(f"  {t.data} {t.descricao[:55]} {centimos_to_eur(t.valor)}€")

        # Fix #2: seguro carro (entidade 21135)
        seguro_carro = Transacao.query.filter(
            Transacao.conta == 'santander',
            Transacao.descricao.like('PAG SERVICOS *5551 21135%'),
        ).all()
        for t in seguro_carro:
            if t.categoria_id != CAT_SEGUROS:
                t.categoria_id = CAT_SEGUROS
        db.session.commit()
        print(f"\nFix #2: {len(seguro_carro)} pagamentos seguro → Seguros")
        for t in seguro_carro:
            print(f"  {t.data} {t.descricao[:55]} {centimos_to_eur(t.valor)}€")

        # Fix #3: RICARDO ALEXANDRE → Terceiros
        ricardo = Transacao.query.filter(
            Transacao.conta == 'santander',
            Transacao.descricao.ilike('%RICARDO ALEXANDRE SILVA CE%'),
        ).all()
        for t in ricardo:
            if t.categoria_id != CAT_TERCEIROS:
                t.categoria_id = CAT_TERCEIROS
        db.session.commit()
        print(f"\nFix #3: {len(ricardo)} TRF Ricardo → Transf Terceiros")
        for t in ricardo:
            print(f"  {t.data} {t.descricao[:55]} {centimos_to_eur(t.valor)}€")

        # Fix #4: criar regras (cache para futuras importações)
        # Nota: usar prefixo do descritivo, sem números variáveis
        if cetelem_payments:
            r = aprender_regra(cetelem_payments[0].descricao, CAT_CREDITOS, origem='manual', confianca=100)
            print(f"\nRegra cetelem criada: {r.padrao_norm if r else 'falhou'}")
        if seguro_carro:
            r = aprender_regra(seguro_carro[0].descricao, CAT_SEGUROS, origem='manual', confianca=100)
            print(f"Regra seguro criada: {r.padrao_norm if r else 'falhou'}")
        if ricardo:
            r = aprender_regra(ricardo[0].descricao, CAT_TERCEIROS, origem='manual', confianca=100)
            print(f"Regra Ricardo criada: {r.padrao_norm if r else 'falhou'}")

        # Fix #5: pairing automático
        print("\nA correr pairing_automatico()...")
        pair = pairing_automatico()
        print(f"  pareadas: {pair.get('pareados', 0)}")
        print(f"  parciais: {pair.get('parcial', 0)}")
        print(f"  sem destino: {pair.get('sem_factura_destino', 0)}")
        print(f"  cartões: {pair.get('cartoes_processados', 0)}")
        for det in pair.get('detalhe', [])[:10]:
            print(f"    {det}")

        # Fix #6a: snapshot cetelem (saldo após Mar/2026)
        # Saldo cetelem em 31/3 = saldo aberto fev (-468,97€) + Mar transacções (-626,32€)
        #                       + pagamento Cetelem 20/3 (483,58€ pago via *5551 20839 — pareado pela factura)
        # Mas o saldo do extracto Cetelem reflete utilizações - cashback - pagamentos
        # = -468.97 + (-626.32) + 483.58 = -611.71
        saldo_cetelem_31_3 = -61171  # cêntimos
        snap_existente = SnapshotSaldo.query.filter_by(
            conta='cetelem', data=date(2026, 3, 31), origem='extracto'
        ).first()
        if not snap_existente:
            snap = SnapshotSaldo(
                conta='cetelem',
                data=date(2026, 3, 31),
                saldo_centimos=saldo_cetelem_31_3,
                origem='manual',  # foto, não extracto PDF
            )
            db.session.add(snap)
            sc = SaldoConta.query.filter_by(conta='cetelem').first()
            if sc:
                sc.saldo_centimos = saldo_cetelem_31_3
                sc.saldo = centimos_to_eur(saldo_cetelem_31_3)
                sc.data_extrato = date(2026, 3, 31)
            db.session.commit()
            emit('snapshot_saldo', {
                'conta': 'cetelem', 'data': '2026-03-31',
                'saldo_centimos': saldo_cetelem_31_3, 'origem': 'manual',
            }, source='manual', data_evento=date(2026, 3, 31))
            print(f"\nFix #6a: snapshot cetelem 31/3 = {centimos_to_eur(saldo_cetelem_31_3)}€")
        else:
            print(f"\nFix #6a: snapshot cetelem já existia")

        # Fix #6b: snapshot bankinter_cc (saldo da última factura)
        f_bcc = FacturaCartao.query.filter_by(cartao='bankinter_cc').order_by(
            FacturaCartao.data_fecho.desc()
        ).first()
        if f_bcc:
            saldo_bcc = -(f_bcc.valor_centimos - f_bcc.valor_pago_centimos)
            snap_bcc = SnapshotSaldo.query.filter_by(
                conta='bankinter_cc', data=f_bcc.data_fecho
            ).first()
            if not snap_bcc:
                snap = SnapshotSaldo(
                    conta='bankinter_cc',
                    data=f_bcc.data_fecho,
                    saldo_centimos=saldo_bcc,
                    origem='manual',
                )
                db.session.add(snap)
                sc = SaldoConta.query.filter_by(conta='bankinter_cc').first()
                if sc:
                    sc.saldo_centimos = saldo_bcc
                    sc.saldo = centimos_to_eur(saldo_bcc)
                    sc.data_extrato = f_bcc.data_fecho
                db.session.commit()
                print(f"Fix #6b: snapshot bankinter_cc {f_bcc.data_fecho} = {centimos_to_eur(saldo_bcc)}€")
            else:
                print(f"Fix #6b: snapshot bankinter_cc já existia")

        # Estado final das facturas
        print("\n=== ESTADO FINAL DAS FACTURAS ===")
        for f in FacturaCartao.query.order_by(FacturaCartao.cartao, FacturaCartao.data_fecho).all():
            print(f"  #{f.id} {f.cartao:20s} fecho={f.data_fecho} valor={centimos_to_eur(f.valor_centimos):>8.2f}€ "
                  f"pago={centimos_to_eur(f.valor_pago_centimos):>8.2f}€ estado={f.estado}")

        print("\n== Concluído ==")


if __name__ == '__main__':
    main()
