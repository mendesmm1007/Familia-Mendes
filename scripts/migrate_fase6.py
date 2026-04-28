"""Migração Fase 6: Pirâmide Maslow + Hedonico/Utilitario + cache narrativa Claude.

Idempotente.
"""
import os
import sys
import sqlite3

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
DB_PATH = os.path.join(ROOT, 'data', 'financas.db')

# Mapa estático de classificação Maslow + peso hedónico das categorias actuais.
# camada: 1=Sobrevivência, 2=Dignidade, 3=Discricionário, 4=Investimento, 5=Dívida
# peso_hedonico: 0=puramente utilitário, 1=puro luxo
CLASSIFICACAO = {
    # Saídas
    'Habitação':              (1, 0.0),
    'Saúde':                  (1, 0.0),
    'Supermercado':           (1, 0.2),
    'Telecomunicações':       (1, 0.1),
    'Seguros':                (1, 0.0),
    'Combustível':            (2, 0.2),
    'Transportes':            (2, 0.3),
    'Educação':               (2, 0.0),
    'Vestuário':              (2, 0.5),
    'Impostos':               (2, 0.0),
    'Levantamentos':          (2, 0.4),
    'Restaurantes':           (3, 0.9),
    'Lazer':                  (3, 1.0),
    'Subscrições':            (3, 0.7),
    'Outros':                 (3, 0.5),
    'Comissões Bancárias':    (5, 0.0),
    'Imposto Selo Cartão':    (5, 0.0),
    'Créditos':               (5, 0.0),
    'Ajuste de Reconciliação': (5, 0.0),
    'Transferências Internas': (4, 0.0),
    # Entradas (não relevantes p/ pirâmide de gastos mas precisam de defaults válidos)
    'Salário':       (4, 0.0),
    'Freelance':     (4, 0.0),
    'Dividendos':    (4, 0.0),
    'Rendas':        (4, 0.0),
    'Transferências': (4, 0.0),
    'Reembolsos':    (4, 0.0),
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
    print(f"== Migração Fase 6 sobre {DB_PATH} ==\n")

    # 1. Schema
    print("1. Schema:")
    if not col_exists(cur, 'categorias', 'camada_maslow'):
        cur.execute("ALTER TABLE categorias ADD COLUMN camada_maslow INTEGER NOT NULL DEFAULT 3")
        print("  + categorias.camada_maslow")
    if not col_exists(cur, 'categorias', 'peso_hedonico'):
        cur.execute("ALTER TABLE categorias ADD COLUMN peso_hedonico REAL NOT NULL DEFAULT 0.5")
        print("  + categorias.peso_hedonico")

    if not table_exists(cur, 'narrativas_mensais'):
        cur.execute("""
            CREATE TABLE narrativas_mensais (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ano_mes VARCHAR(7) NOT NULL UNIQUE,
                texto TEXT NOT NULL,
                modelo VARCHAR(50),
                custo_usd REAL,
                contexto_hash VARCHAR(64),
                gerada_em DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)
        cur.execute("CREATE INDEX ix_narrativas_ano_mes ON narrativas_mensais(ano_mes)")
        print("  + tabela narrativas_mensais")
    conn.commit()

    # 2. Popular classificação
    print("\n2. Classificação Maslow + Hedónico:")
    for nome, (camada, peso) in CLASSIFICACAO.items():
        cur.execute("UPDATE categorias SET camada_maslow = ?, peso_hedonico = ? WHERE nome = ?",
                    (camada, peso, nome))
        if cur.rowcount > 0:
            print(f"  + {nome:30s} → camada {camada}, hedónico {peso}")
    conn.commit()
    conn.close()
    print("\n== Migração Fase 6 concluída ==")


if __name__ == '__main__':
    main()
