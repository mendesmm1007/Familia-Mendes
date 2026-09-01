"""Migração: adiciona a coluna 'quantidade_minima' à tabela itens_inventario.

Quando definida, o estado (OK/Repor/Em falta) passa a ser calculado automaticamente
a partir da quantidade actual, em vez de ser sempre manual.

Idempotente. Uso: AUTH_DISABLED=1 python scripts/migrate_fase13_quantidade_minima.py
"""
import sys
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
                existentes = {r[0] for r in conn.execute(db.text(
                    "SELECT column_name FROM information_schema.columns WHERE table_name='itens_inventario'"))}
            else:
                existentes = {r[1] for r in conn.execute(db.text("PRAGMA table_info(itens_inventario)"))}

            if 'quantidade_minima' in existentes:
                print("· coluna quantidade_minima já existe.")
                return
            conn.execute(db.text("ALTER TABLE itens_inventario ADD COLUMN quantidade_minima FLOAT"))
            conn.commit()
            print("✓ Coluna quantidade_minima criada em itens_inventario.")


if __name__ == '__main__':
    run()
