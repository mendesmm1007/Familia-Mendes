"""Migração: adicionar colunas transferencia_par_id/estado_transferencia a transacoes.

Idempotente — verifica se as colunas já existem antes de alterar.
Uso: AUTH_DISABLED=1 python scripts/migrate_fase8_transferencias.py
"""
import os, sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db


def run():
    app = create_app()
    with app.app_context():
        engine = db.engine
        is_pg = str(engine.url).startswith('postgresql')
        with engine.connect() as conn:
            if is_pg:
                cols = {r[0] for r in conn.execute(db.text(
                    "SELECT column_name FROM information_schema.columns WHERE table_name='transacoes'"
                ))}
            else:
                cols = {r[1] for r in conn.execute(db.text("PRAGMA table_info(transacoes)"))}

            adicionadas = []

            if 'transferencia_par_id' not in cols:
                if is_pg:
                    conn.execute(db.text(
                        "ALTER TABLE transacoes ADD COLUMN transferencia_par_id INTEGER "
                        "REFERENCES transacoes(id) ON DELETE SET NULL"
                    ))
                else:
                    conn.execute(db.text("ALTER TABLE transacoes ADD COLUMN transferencia_par_id INTEGER"))
                conn.execute(db.text(
                    "CREATE INDEX ix_transacoes_transferencia_par_id ON transacoes(transferencia_par_id)"
                ))
                conn.commit()
                adicionadas.append('transferencia_par_id')
                print("✓ Coluna transferencia_par_id criada.")
            else:
                print("· transferencia_par_id já existe.")

            if 'estado_transferencia' not in cols:
                conn.execute(db.text("ALTER TABLE transacoes ADD COLUMN estado_transferencia VARCHAR(20)"))
                conn.execute(db.text(
                    "CREATE INDEX ix_transacoes_estado_transferencia ON transacoes(estado_transferencia)"
                ))
                conn.commit()
                adicionadas.append('estado_transferencia')
                print("✓ Coluna estado_transferencia criada.")
            else:
                print("· estado_transferencia já existe.")

        if adicionadas:
            print(f"\nMigração concluída: {', '.join(adicionadas)}")
        else:
            print("\nNada a fazer — colunas já existiam.")


if __name__ == '__main__':
    run()
