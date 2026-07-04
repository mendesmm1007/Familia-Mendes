"""Corre o pareamento de transferências entre contas próprias (Santander/
Bankinter/Trade Republic) sobre TODO o histórico já importado.

Substitui o script one-off scripts/recategorizar_transferencias_internas.py
(mantido por histórico, não apagar) — agora persiste o pareamento via
transferencia_par_id/estado_transferencia em vez de só recategorizar.

Idempotente — pode correr várias vezes; não desfaz pares já 'confirmada'
(automáticos ou manuais) nem transacções já 'rejeitada'.

Uso local:      AUTH_DISABLED=1 python scripts/backfill_pareamento_transferencias.py
Uso produção:   DATABASE_URL=... python scripts/backfill_pareamento_transferencias.py
  (fazer pg_dump de segurança antes de correr contra o Postgres de produção)
"""
import os, sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.services.transferencias import pairing_automatico, transferencias_pendentes


def run():
    app = create_app()
    with app.app_context():
        print("== Backfill: pareamento de transferências entre contas próprias ==\n")
        resultado = pairing_automatico()
        print(f"Pares confirmados: {resultado['pareados']}")
        for d in resultado['detalhe']:
            print(f"  {d['data']}  {d['conta_entrada']:14s} +{d['valor']:>8.2f}€  <->  {d['conta_saida']}")
        print(f"\nPendentes (já categorizados 'Transferências Internas' mas sem par encontrado): {resultado['pendentes']}")
        print(f"Ambíguos (múltiplos candidatos iguais, marcados pendentes): {resultado['ambiguos']}")

        pendentes = transferencias_pendentes()
        if pendentes:
            print("\nTransacções pendentes de revisão manual:")
            for p in pendentes:
                print(f"  {p['data']}  {p['conta']:14s} {p['valor']/100:>10.2f}€  '{p['descricao'][:50]}'  ({len(p['sugestoes'])} sugestão/ões)")
            print("\nRever em /importar (secção 'Transferências pendentes') ou via POST /api/transferencias/pairing | /api/transferencias/rejeitar")

        print(f"\n✓ Concluído.")


if __name__ == '__main__':
    run()
