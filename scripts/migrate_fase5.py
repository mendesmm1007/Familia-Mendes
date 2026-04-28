"""Migração Fase 5: orçamentos + regras de categoria + flag fixa.

Idempotente. Correr a partir da raiz:
    python scripts/migrate_fase5.py
"""
import os
import sys
import sqlite3

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
DB_PATH = os.path.join(ROOT, 'data', 'financas.db')

CATEGORIAS_FIXAS = {
    'Habitação', 'Telecomunicações', 'Seguros', 'Comissões Bancárias',
    'Subscrições', 'Educação',
}


def col_exists(cur, table, col):
    cur.execute(f"PRAGMA table_info({table})")
    return any(row[1] == col for row in cur.fetchall())


def table_exists(cur, table):
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,))
    return cur.fetchone() is not None


def main():
    if not os.path.exists(DB_PATH):
        print(f"ERRO: BD não encontrada em {DB_PATH}")
        sys.exit(1)
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    print(f"== Migração Fase 5 sobre {DB_PATH} ==\n")

    # 1. Schema
    print("1. Schema:")
    if not col_exists(cur, 'categorias', 'fixa'):
        cur.execute("ALTER TABLE categorias ADD COLUMN fixa BOOLEAN NOT NULL DEFAULT 0")
        print("  + categorias.fixa")
    else:
        print("  = categorias.fixa já existe")

    if not table_exists(cur, 'orcamentos_categoria'):
        cur.execute("""
            CREATE TABLE orcamentos_categoria (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ano_mes VARCHAR(7) NOT NULL,
                categoria_id INTEGER NOT NULL,
                limite_centimos INTEGER NOT NULL DEFAULT 0,
                criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (ano_mes, categoria_id),
                FOREIGN KEY(categoria_id) REFERENCES categorias(id)
            )
        """)
        cur.execute("CREATE INDEX ix_orc_ano_mes ON orcamentos_categoria(ano_mes)")
        print("  + tabela orcamentos_categoria")

    if not table_exists(cur, 'regras_categoria'):
        cur.execute("""
            CREATE TABLE regras_categoria (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                padrao_norm VARCHAR(300) NOT NULL UNIQUE,
                categoria_id INTEGER NOT NULL,
                origem VARCHAR(20) NOT NULL DEFAULT 'claude',
                confianca INTEGER NOT NULL DEFAULT 80,
                vezes_aplicada INTEGER NOT NULL DEFAULT 0,
                criada_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                atualizada_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(categoria_id) REFERENCES categorias(id)
            )
        """)
        cur.execute("CREATE INDEX ix_regras_padrao ON regras_categoria(padrao_norm)")
        print("  + tabela regras_categoria")
    conn.commit()

    # 2. Marcar categorias fixas
    print("\n2. Categorias fixas:")
    for nome in CATEGORIAS_FIXAS:
        cur.execute("UPDATE categorias SET fixa = 1 WHERE nome = ?", (nome,))
        if cur.rowcount > 0:
            print(f"  + {nome}")
    conn.commit()

    conn.close()
    print("\n== Migração Fase 5 concluída ==")


if __name__ == '__main__':
    main()
