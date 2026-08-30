"""Migração: adiciona a coluna 'link_cookidoo' à tabela receitas.

Idempotente — verifica se a coluna já existe antes de a criar.
Uso: AUTH_DISABLED=1 python scripts/migrate_fase12_cookidoo.py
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
                    "SELECT column_name FROM information_schema.columns WHERE table_name='receitas'"))}
            else:
                existentes = {r[1] for r in conn.execute(db.text("PRAGMA table_info(receitas)"))}

            if 'link_cookidoo' in existentes:
                print("· coluna link_cookidoo já existe.")
                return
            conn.execute(db.text("ALTER TABLE receitas ADD COLUMN link_cookidoo VARCHAR(500)"))
            conn.commit()
            print("✓ Coluna link_cookidoo criada em receitas.")


if __name__ == '__main__':
    run()
