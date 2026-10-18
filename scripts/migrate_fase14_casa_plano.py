"""Migração: plano de refeições com preferências, preços de supermercado e ficha da receita.

- cria casa_preferencias e casa_precos
- acrescenta a receitas: passos, tempo_min, kcal, proteina_g, hidratos_g, gordura_g, equipamentos

Idempotente. Depois de correr em Postgres: .venv/bin/python scripts/seguranca_rls.py --aplicar
Uso: AUTH_DISABLED=1 DISABLE_BACKGROUND_JOBS=1 .venv/bin/python scripts/migrate_fase14_casa_plano.py
"""
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db, CasaPreferencias, CasaPreco

COLUNAS_RECEITAS = {
    'passos': 'TEXT', 'tempo_min': 'INTEGER', 'kcal': 'INTEGER', 'proteina_g': 'FLOAT',
    'hidratos_g': 'FLOAT', 'gordura_g': 'FLOAT', 'equipamentos': 'TEXT',
}


def run():
    app = create_app()
    with app.app_context():
        engine = db.engine
        is_pg = str(engine.url).startswith('postgresql')
        CasaPreferencias.__table__.create(engine, checkfirst=True)
        CasaPreco.__table__.create(engine, checkfirst=True)
        print('· tabelas casa_preferencias e casa_precos prontas.')
        with engine.connect() as conn:
            if is_pg:
                existentes = {r[0] for r in conn.execute(db.text(
                    "SELECT column_name FROM information_schema.columns WHERE table_name='receitas'"))}
            else:
                existentes = {r[1] for r in conn.execute(db.text("PRAGMA table_info(receitas)"))}
            for col, tipo in COLUNAS_RECEITAS.items():
                if col in existentes:
                    continue
                conn.execute(db.text(f"ALTER TABLE receitas ADD COLUMN {col} {tipo}"))
                print(f'+ receitas.{col}')
            conn.commit()
        print('Migração concluída.')


if __name__ == '__main__':
    run()
