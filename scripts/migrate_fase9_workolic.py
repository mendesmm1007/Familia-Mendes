"""Migração: adicionar tabela documentos_workolic.

Idempotente — verifica se a tabela já existe antes de criar.
Uso: AUTH_DISABLED=1 python scripts/migrate_fase9_workolic.py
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
                existing = {r[0] for r in conn.execute(db.text("SELECT tablename FROM pg_tables WHERE schemaname='public'"))}
            else:
                existing = {r[0] for r in conn.execute(db.text("SELECT name FROM sqlite_master WHERE type='table'"))}

            if 'documentos_workolic' not in existing:
                if is_pg:
                    conn.execute(db.text("""
                        CREATE TABLE documentos_workolic (
                            id SERIAL PRIMARY KEY,
                            nome_ficheiro VARCHAR(300) NOT NULL,
                            hash_ficheiro VARCHAR(64) UNIQUE,
                            resumo TEXT NOT NULL,
                            modelo VARCHAR(50),
                            custo_usd DOUBLE PRECISION,
                            ficheiro_path VARCHAR(512),
                            criado_em TIMESTAMP DEFAULT NOW()
                        )
                    """))
                else:
                    conn.execute(db.text("""
                        CREATE TABLE documentos_workolic (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            nome_ficheiro VARCHAR(300) NOT NULL,
                            hash_ficheiro VARCHAR(64) UNIQUE,
                            resumo TEXT NOT NULL,
                            modelo VARCHAR(50),
                            custo_usd FLOAT,
                            ficheiro_path VARCHAR(512),
                            criado_em DATETIME
                        )
                    """))
                conn.commit()
                print("✓ Tabela documentos_workolic criada.")
            else:
                print("· documentos_workolic já existe.")


if __name__ == '__main__':
    run()
