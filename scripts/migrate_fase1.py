"""Migração Fase 1: schema + dados.

Idempotente — pode ser corrida múltiplas vezes sem efeito colateral.

1. Adiciona colunas:
   - categorias.sistema (BOOLEAN)
   - saldos_conta.saldo_centimos (INTEGER)
   - saldos_conta.tipo (TEXT)
   - saldos_conta.descritivo (TEXT)
2. Popula saldo_centimos = ROUND(saldo * 100) onde saldo_centimos = 0.
3. Marca categorias críticas como sistema = 1.
4. Garante registos SaldoConta para todas as contas conhecidas com tipo correcto.

Correr a partir da raiz do projecto:
    python scripts/migrate_fase1.py
"""
import os
import sys
import sqlite3
from decimal import Decimal, ROUND_HALF_UP

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

DB_PATH = os.path.join(ROOT, 'data', 'financas.db')

CATEGORIAS_SISTEMA_NOMES = {
    'Transferências Internas',
    'Créditos',
    'Reembolsos',
    'Comissões Bancárias',
    'Imposto Selo Cartão',
    'Ajuste de Reconciliação',
}

CONTAS_CONHECIDAS = {
    'santander':         ('Santander à ordem',     'asset'),
    'bankinter':         ('Bankinter à ordem',     'asset'),
    'trade_republic':    ('Trade Republic',        'asset'),
    'credito_santander': ('Cartão Santander',      'credit'),
    'bankinter_cc':      ('Cartão Bankinter',      'credit'),
    'cetelem':           ('Cartão Cetelem',        'credit'),
}


def col_exists(cur, table, col):
    cur.execute(f"PRAGMA table_info({table})")
    return any(row[1] == col for row in cur.fetchall())


def add_col_if_missing(cur, table, col, ddl):
    if not col_exists(cur, table, col):
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
        print(f"  + adicionada coluna {table}.{col}")
    else:
        print(f"  = coluna {table}.{col} já existe")


def main():
    if not os.path.exists(DB_PATH):
        print(f"ERRO: BD não encontrada em {DB_PATH}")
        sys.exit(1)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    print(f"== Migração Fase 1 sobre {DB_PATH} ==\n")

    print("1. Schema:")
    add_col_if_missing(cur, 'categorias',   'sistema',        "BOOLEAN NOT NULL DEFAULT 0")
    add_col_if_missing(cur, 'saldos_conta', 'saldo_centimos', "INTEGER NOT NULL DEFAULT 0")
    add_col_if_missing(cur, 'saldos_conta', 'tipo',           "TEXT NOT NULL DEFAULT 'asset'")
    add_col_if_missing(cur, 'saldos_conta', 'descritivo',     "TEXT")
    conn.commit()

    print("\n2. Popular saldo_centimos a partir de saldo (Float):")
    cur.execute("SELECT id, conta, saldo, saldo_centimos FROM saldos_conta")
    rows = cur.fetchall()
    populados = 0
    for sid, conta, saldo, saldo_cent in rows:
        if saldo_cent != 0:
            continue  # já populado
        d = Decimal(str(saldo or 0)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        cents = int(d * 100)
        cur.execute("UPDATE saldos_conta SET saldo_centimos = ? WHERE id = ?", (cents, sid))
        populados += 1
        print(f"  + {conta}: {saldo} EUR -> {cents} cêntimos")
    print(f"  ({populados} registos populados)")

    print("\n3. Marcar categorias sistema:")
    for nome in CATEGORIAS_SISTEMA_NOMES:
        cur.execute("UPDATE categorias SET sistema = 1 WHERE nome = ?", (nome,))
        if cur.rowcount > 0:
            print(f"  + {nome}")

    print("\n4. Garantir registos SaldoConta para contas conhecidas:")
    cur.execute("SELECT conta FROM saldos_conta")
    existentes = {r[0] for r in cur.fetchall()}
    for conta, (descritivo, tipo) in CONTAS_CONHECIDAS.items():
        if conta in existentes:
            cur.execute(
                "UPDATE saldos_conta SET tipo = ?, descritivo = COALESCE(descritivo, ?) WHERE conta = ?",
                (tipo, descritivo, conta),
            )
            print(f"  = {conta}: tipo={tipo}, descritivo aplicado se vazio")
        else:
            cur.execute(
                "INSERT INTO saldos_conta (conta, saldo, saldo_centimos, tipo, descritivo) VALUES (?, 0, 0, ?, ?)",
                (conta, tipo, descritivo),
            )
            print(f"  + criado {conta}: tipo={tipo}")

    conn.commit()
    conn.close()
    print("\n== Migração Fase 1 concluída ==")


if __name__ == '__main__':
    main()
