"""Importação manual das utilizações do cartão Cetelem Black 8385 — Março/2026.

Dados extraídos das fotos do extracto Cetelem fornecidas pelo utilizador.
Os '+0,XX cashback' por utilização são apenas indicativos no extracto Cetelem;
a única transacção de crédito real do mês é a 'Devolução Cashback' de 17/03 (+14,68€).
O 'Pagamento por ENT/REF' (+483,58€) virá da importação Santander e fará pairing.

Idempotente: aborta se já houver transacções cetelem em Mar/2026.
"""
import os
import sys
from datetime import date, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Transacao, Importacao, FacturaCartao
from app.services.money import eur_to_centimos, centimos_to_eur
from app.services.cartoes import criar_factura_de_extracto, pairing_automatico
from app.services.categorizador_ia import categorizar_transacoes_pendentes
from app.services.event_store import emit


CARTAO = 'cetelem'
MES_INICIO = date(2026, 3, 1)
MES_FIM = date(2026, 3, 31)
DATA_FECHO_FACTURA = date(2026, 3, 31)

# (data, descritivo, valor_eur)  — utilizações negativas, devolução positiva
TRANSACOES = [
    (date(2026, 3, 1),  'PONTO CHIC',                 -2.80),
    (date(2026, 3, 1),  'ALBA AGUDA LDA',            -51.10),
    (date(2026, 3, 1),  'PINGO DOCE CANIDELO',      -118.41),
    (date(2026, 3, 2),  'LIDL AGRADECE',              -3.09),
    (date(2026, 3, 2),  'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 3),  'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 3),  'AUCHAN ENERGY CANIDE',      -20.04),
    (date(2026, 3, 3),  'MARGEM DO ATLANTICO',        -6.96),
    (date(2026, 3, 4),  'E1371 E.S. CANIDELO',        -4.90),
    (date(2026, 3, 5),  'SOGENAVE VENDIG',            -0.95),
    (date(2026, 3, 5),  'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 7),  'DOURO MARINA',               -3.50),
    (date(2026, 3, 7),  'BIO COFFEE',                 -9.50),
    (date(2026, 3, 8),  'LIDL AGRADECE',             -24.13),
    (date(2026, 3, 8),  'POSTO BP FOJO',              -5.32),
    (date(2026, 3, 9),  'MERCADONA',                 -19.93),
    (date(2026, 3, 10), 'PINGO DOCE CANIDELO',       -34.77),
    (date(2026, 3, 16), 'SOGENAVE VENDIG',            -1.45),
    (date(2026, 3, 17), 'Devolução Cashback',         14.68),
    (date(2026, 3, 20), 'A1',                         -1.65),
    (date(2026, 3, 20), 'A1 (Utilização Fim Mês)',    -7.15),
    (date(2026, 3, 20), 'JORGE SOUSA & FILHOS',       -1.40),
    (date(2026, 3, 20), 'JORGE SOUSA & FILHOS',       -3.20),
    (date(2026, 3, 20), 'A1',                         -8.80),
    (date(2026, 3, 20), 'AUCHAN ENERGY CANIDE',      -64.92),
    (date(2026, 3, 21), 'E1371 E.S. CANIDELO',        -4.90),
    (date(2026, 3, 22), 'LIDL AGRADECE',              -6.81),
    (date(2026, 3, 22), 'AUCHAN CANIDELO',            -8.00),
    (date(2026, 3, 23), 'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 23), 'AUCHAN ENERGY CANIDE',      -28.19),
    (date(2026, 3, 23), 'LIDL AGRADECE',             -10.34),
    (date(2026, 3, 24), 'E1371 E.S. CANIDELO',        -4.90),
    (date(2026, 3, 25), 'BK17333 NO DO FOJO',        -13.35),
    (date(2026, 3, 26), 'MARGEM DO ATLANTICO',        -6.48),
    (date(2026, 3, 27), 'E1371 E.S. CANIDELO',        -4.90),
    (date(2026, 3, 27), 'VIBRACOES BAR',              -3.60),
    (date(2026, 3, 28), 'RITMOS DA PRIMAVERA',       -12.00),
    (date(2026, 3, 28), 'LIDL AGRADECE',              -2.69),
    (date(2026, 3, 29), 'PINGO DOCE CANIDELO',      -126.01),
    (date(2026, 3, 30), 'SOGENAVE VENDIG',            -1.45),
    (date(2026, 3, 30), 'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 30), 'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 30), 'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 30), 'CAFETERIA INT CHVNG',        -5.15),
    (date(2026, 3, 30), 'NESPRESSO PORTUGAL',         -0.42),
    (date(2026, 3, 30), 'E1371 E.S. CANIDELO',        -4.90),
]


def main():
    app = create_app()
    with app.app_context():
        print(f"== Importação Cetelem Mar/2026 — {datetime.now().isoformat()[:19]} ==\n")

        # Pre-flight: idempotência
        existentes = Transacao.query.filter(
            Transacao.conta == CARTAO,
            Transacao.data >= MES_INICIO,
            Transacao.data <= MES_FIM,
        ).count()
        if existentes:
            print(f"ABORTADO: já existem {existentes} transacções cetelem em Mar/2026.")
            print("Para re-correr, apaga-as primeiro:")
            print(f"  DELETE FROM transacoes WHERE conta='cetelem' AND data BETWEEN '{MES_INICIO}' AND '{MES_FIM}';")
            sys.exit(1)

        # 1. Registo de Importação
        imp = Importacao(
            nome_ficheiro='manual_foto_cetelem_marco_2026',
            tipo='extrato',
            banco=CARTAO,
            num_transacoes=len(TRANSACOES),
        )
        db.session.add(imp)
        db.session.flush()
        print(f"Importação criada: id={imp.id}")

        # 2. Inserir transacções
        ids_criadas = []
        soma_centimos = 0
        for d, desc, eur in TRANSACOES:
            cents = eur_to_centimos(eur)
            t = Transacao(
                data=d,
                descricao=desc,
                valor=cents,
                conta=CARTAO,
                tipo='normal',
                importada=True,
                importacao_id=imp.id,
            )
            db.session.add(t)
            db.session.flush()
            ids_criadas.append((t.id, d, cents, desc))
            soma_centimos += cents
        db.session.commit()
        print(f"Inseridas: {len(ids_criadas)} transacções (soma={centimos_to_eur(soma_centimos)} €)")

        # 3. Categorizar (cache → keyword → Claude)
        print("\nCategorização:")
        rel = categorizar_transacoes_pendentes(limite=500)
        print(f"  cache: {rel['por_regra_local']}, keyword: {rel['por_keyword']}, claude: {rel['por_claude']}, sem: {rel['sem_classificacao']}")
        if rel.get('custo_usd_total'):
            print(f"  custo Claude: ${rel['custo_usd_total']:.5f}")

        # 4. Eventos por transacção (após categorização)
        for tid, dta, val, desc in ids_criadas:
            t = db.session.get(Transacao, tid)
            emit('transacao_importada', {
                'transacao_id': tid, 'data': dta.isoformat(),
                'descricao': desc, 'valor_centimos': val,
                'categoria_id': t.categoria_id if t else None,
                'conta': CARTAO, 'importacao_id': imp.id, 'tipo': 'normal',
            }, source='manual', data_evento=dta)

        # 5. Criar FacturaCartao (módulo do líquido)
        valor_factura = abs(soma_centimos)
        factura = criar_factura_de_extracto(
            cartao=CARTAO,
            data_fecho=DATA_FECHO_FACTURA,
            valor_centimos=valor_factura,
            importacao_id=imp.id,
            transacoes_ids=[tid for tid, *_ in ids_criadas],
        )
        if factura:
            print(f"\nFactura criada: id={factura.id}, valor={centimos_to_eur(factura.valor_centimos)} €, "
                  f"data_fecho={factura.data_fecho}, data_debito={factura.data_debito}, estado={factura.estado}")
            emit('factura_cartao_emitida', {
                'factura_id': factura.id, 'cartao': factura.cartao,
                'data_fecho': factura.data_fecho.isoformat(),
                'data_debito': factura.data_debito.isoformat() if factura.data_debito else None,
                'valor_centimos': factura.valor_centimos,
                'importacao_id': factura.importacao_id,
            }, source='manual', data_evento=factura.data_fecho)

        # 6. Pairing automático (tenta ligar pagamento já existente em Santander)
        print("\nPairing automático:")
        pair = pairing_automatico()
        print(f"  pareadas: {pair.get('pareados', 0)}, parciais: {pair.get('parcial', 0)}, "
              f"sem destino: {pair.get('sem_factura_destino', 0)}, "
              f"cartões: {pair.get('cartoes_processados', 0)}")

        # 7. Estado final da factura
        f_final = FacturaCartao.query.get(factura.id) if factura else None
        if f_final:
            print(f"\nFactura final: estado={f_final.estado}, "
                  f"pago={centimos_to_eur(f_final.valor_pago_centimos)} €, "
                  f"valor={centimos_to_eur(f_final.valor_centimos)} €")

        print("\n== Concluído. Verifica /checklist — Cetelem × Março deve ficar verde. ==")


if __name__ == '__main__':
    main()
