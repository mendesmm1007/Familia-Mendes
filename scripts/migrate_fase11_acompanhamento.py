"""Migração: adiciona a coluna 'acompanhamento' à tabela receitas.

Idempotente — verifica se a coluna já existe antes de a criar. Faz também o
backfill das receitas importadas do plano de 30 jantares, que tinham o
acompanhamento embutido no início das notas ("Acompanhamento: X. ...").
Uso: AUTH_DISABLED=1 python scripts/migrate_fase11_acompanhamento.py
"""
import re
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db, Receita

PADRAO_ACOMPANHAMENTO = re.compile(r'^Acompanhamento:\s*(.+?)\.\s*(Origem:.*)?$', re.DOTALL)


def adicionar_coluna():
    engine = db.engine
    is_pg = str(engine.url).startswith('postgresql')
    with engine.connect() as conn:
        if is_pg:
            existentes = {r[0] for r in conn.execute(db.text(
                "SELECT column_name FROM information_schema.columns WHERE table_name='receitas'"))}
        else:
            existentes = {r[1] for r in conn.execute(db.text("PRAGMA table_info(receitas)"))}

        if 'acompanhamento' in existentes:
            print("· coluna acompanhamento já existe.")
            return
        if is_pg:
            conn.execute(db.text("ALTER TABLE receitas ADD COLUMN acompanhamento VARCHAR(200)"))
        else:
            conn.execute(db.text("ALTER TABLE receitas ADD COLUMN acompanhamento VARCHAR(200)"))
        conn.commit()
        print("✓ Coluna acompanhamento criada em receitas.")


def backfill():
    corrigidas = 0
    for receita in Receita.query.filter(Receita.notas.isnot(None)).all():
        m = PADRAO_ACOMPANHAMENTO.match(receita.notas or '')
        if not m:
            continue
        receita.acompanhamento = m.group(1).strip()
        resto = (m.group(2) or '').strip()
        receita.notas = resto or None
        corrigidas += 1
    db.session.commit()
    print(f"✓ {corrigidas} receitas com acompanhamento extraído das notas.")


def run():
    app = create_app()
    with app.app_context():
        adicionar_coluna()
        backfill()


if __name__ == '__main__':
    run()
