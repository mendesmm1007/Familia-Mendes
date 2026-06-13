"""Migração: adicionar tabelas networth_snapshots e objetivos.

Idempotente — verifica se as tabelas já existem antes de criar.
Uso: AUTH_DISABLED=1 python scripts/migrate_fase7_networth_fire.py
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
            criadas = []

            if 'networth_snapshots' not in existing:
                if is_pg:
                    conn.execute(db.text("""
                        CREATE TABLE networth_snapshots (
                            id SERIAL PRIMARY KEY,
                            mes VARCHAR(7) NOT NULL,
                            grupo VARCHAR(10) NOT NULL,
                            rubrica VARCHAR(80) NOT NULL,
                            valor_centimos INTEGER NOT NULL DEFAULT 0,
                            atualizado_em TIMESTAMP DEFAULT NOW(),
                            CONSTRAINT uq_networth_mes_rubrica UNIQUE (mes, rubrica)
                        )
                    """))
                    conn.execute(db.text("CREATE INDEX ix_networth_snapshots_mes ON networth_snapshots(mes)"))
                else:
                    conn.execute(db.text("""
                        CREATE TABLE networth_snapshots (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            mes VARCHAR(7) NOT NULL,
                            grupo VARCHAR(10) NOT NULL,
                            rubrica VARCHAR(80) NOT NULL,
                            valor_centimos INTEGER NOT NULL DEFAULT 0,
                            atualizado_em DATETIME,
                            UNIQUE (mes, rubrica)
                        )
                    """))
                    conn.execute(db.text("CREATE INDEX ix_networth_snapshots_mes ON networth_snapshots(mes)"))
                conn.commit()
                criadas.append('networth_snapshots')
                print("✓ Tabela networth_snapshots criada.")
            else:
                print("· networth_snapshots já existe.")

            if 'objetivos' not in existing:
                if is_pg:
                    conn.execute(db.text("""
                        CREATE TABLE objetivos (
                            id SERIAL PRIMARY KEY,
                            chave VARCHAR(40) NOT NULL UNIQUE,
                            payload_json TEXT NOT NULL DEFAULT '{}',
                            atualizado_em TIMESTAMP DEFAULT NOW()
                        )
                    """))
                    conn.execute(db.text("CREATE INDEX ix_objetivos_chave ON objetivos(chave)"))
                else:
                    conn.execute(db.text("""
                        CREATE TABLE objetivos (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            chave VARCHAR(40) NOT NULL UNIQUE,
                            payload_json TEXT NOT NULL DEFAULT '{}',
                            atualizado_em DATETIME
                        )
                    """))
                    conn.execute(db.text("CREATE INDEX ix_objetivos_chave ON objetivos(chave)"))
                conn.commit()
                criadas.append('objetivos')
                print("✓ Tabela objetivos criada.")
            else:
                print("· objetivos já existe.")

        if criadas:
            print(f"\nMigração concluída: {', '.join(criadas)}")
        else:
            print("\nNada a fazer — tabelas já existiam.")


if __name__ == '__main__':
    run()
