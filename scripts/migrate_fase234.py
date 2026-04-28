"""Migração Fases 2 + 3 + 4 — schema novo + dados existentes para event store.

Idempotente. Cria tabelas novas via raw SQL (controlamos índices)
e gera EventoFinanceiro para Transacoes/SaldoConta existentes.

Correr a partir da raiz:
    python scripts/migrate_fase234.py
"""
import os
import sys
import sqlite3
import json
import hashlib
from datetime import datetime, date
from decimal import Decimal, ROUND_HALF_UP

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
DB_PATH = os.path.join(ROOT, 'data', 'financas.db')


def col_exists(cur, table, col):
    cur.execute(f"PRAGMA table_info({table})")
    return any(row[1] == col for row in cur.fetchall())


def table_exists(cur, table):
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,))
    return cur.fetchone() is not None


def add_col(cur, table, col, ddl):
    if not col_exists(cur, table, col):
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
        print(f"  + adicionada coluna {table}.{col}")


def main():
    if not os.path.exists(DB_PATH):
        print(f"ERRO: BD não encontrada em {DB_PATH}")
        sys.exit(1)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    print(f"== Migração Fases 2/3/4 sobre {DB_PATH} ==\n")

    # Fase 2/3 — colunas em transacoes
    print("1. Schema novo:")
    add_col(cur, 'transacoes', 'tipo',              "VARCHAR(15) NOT NULL DEFAULT 'normal'")
    add_col(cur, 'transacoes', 'factura_cartao_id', "INTEGER")
    cur.execute("CREATE INDEX IF NOT EXISTS ix_transacoes_tipo ON transacoes(tipo)")
    cur.execute("CREATE INDEX IF NOT EXISTS ix_transacoes_factura ON transacoes(factura_cartao_id)")

    # Fase 2 — snapshots_saldo
    if not table_exists(cur, 'snapshots_saldo'):
        cur.execute("""
            CREATE TABLE snapshots_saldo (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conta VARCHAR(30) NOT NULL,
                data DATE NOT NULL,
                saldo_centimos INTEGER NOT NULL,
                origem VARCHAR(20) NOT NULL DEFAULT 'extracto',
                importacao_id INTEGER,
                criada_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(importacao_id) REFERENCES importacoes(id) ON DELETE SET NULL
            )
        """)
        cur.execute("CREATE INDEX ix_snapshots_conta ON snapshots_saldo(conta)")
        cur.execute("CREATE INDEX ix_snapshots_data ON snapshots_saldo(data)")
        print("  + tabela snapshots_saldo")

    # Fase 3 — facturas_cartao
    if not table_exists(cur, 'facturas_cartao'):
        cur.execute("""
            CREATE TABLE facturas_cartao (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                cartao VARCHAR(30) NOT NULL,
                data_fecho DATE NOT NULL,
                data_debito DATE,
                valor_centimos INTEGER NOT NULL DEFAULT 0,
                estado VARCHAR(15) NOT NULL DEFAULT 'fechada',
                transacao_pagamento_id INTEGER,
                importacao_id INTEGER,
                criada_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(transacao_pagamento_id) REFERENCES transacoes(id) ON DELETE SET NULL,
                FOREIGN KEY(importacao_id) REFERENCES importacoes(id) ON DELETE SET NULL
            )
        """)
        cur.execute("CREATE INDEX ix_facturas_cartao ON facturas_cartao(cartao)")
        cur.execute("CREATE INDEX ix_facturas_data ON facturas_cartao(data_fecho)")
        print("  + tabela facturas_cartao")

    # Fase 4 — eventos_financeiros
    if not table_exists(cur, 'eventos_financeiros'):
        cur.execute("""
            CREATE TABLE eventos_financeiros (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tipo VARCHAR(40) NOT NULL,
                timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                data_evento DATE,
                payload_json TEXT NOT NULL,
                hash_payload VARCHAR(64) NOT NULL UNIQUE,
                source VARCHAR(20) NOT NULL DEFAULT 'sistema',
                aplicado_em DATETIME
            )
        """)
        cur.execute("CREATE INDEX ix_eventos_tipo ON eventos_financeiros(tipo)")
        cur.execute("CREATE INDEX ix_eventos_timestamp ON eventos_financeiros(timestamp)")
        cur.execute("CREATE INDEX ix_eventos_data ON eventos_financeiros(data_evento)")
        print("  + tabela eventos_financeiros")
    conn.commit()

    # Fase 4 — popular eventos a partir do estado actual (idempotente via hash)
    print("\n2. Migrar dados existentes para event store:")

    def emit(cur, tipo, payload, ts, data_evento, source='migracao'):
        payload_json = json.dumps(payload, sort_keys=True, default=str)
        h = hashlib.sha256(f"{tipo}|{payload_json}".encode()).hexdigest()
        cur.execute("SELECT id FROM eventos_financeiros WHERE hash_payload = ?", (h,))
        if cur.fetchone():
            return False
        cur.execute(
            "INSERT INTO eventos_financeiros (tipo, timestamp, data_evento, payload_json, hash_payload, source, aplicado_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (tipo, ts, data_evento, payload_json, h, source, ts),
        )
        return True

    # Transações
    cur.execute("SELECT id, data, descricao, valor, categoria_id, conta, notas, importada, importacao_id, tipo, criada_em FROM transacoes ORDER BY criada_em, id")
    n_trans = 0
    for row in cur.fetchall():
        tid, dta, desc, val, cat, conta, notas, imp_flag, imp_id, tipo, criada = row
        ts = criada or datetime.utcnow().isoformat()
        emit_ok = emit(cur, 'transacao_importada' if imp_flag else 'transacao_manual_criada',
                       {'transacao_id': tid, 'data': dta, 'descricao': desc, 'valor_centimos': val,
                        'categoria_id': cat, 'conta': conta, 'notas': notas, 'importacao_id': imp_id, 'tipo': tipo or 'normal'},
                       ts, dta)
        if emit_ok:
            n_trans += 1
    print(f"  + {n_trans} eventos de transação migrados")

    # SaldoConta → snapshot_saldo (também grava em snapshots_saldo)
    cur.execute("SELECT conta, saldo_centimos, data_extrato, atualizado_em FROM saldos_conta WHERE saldo_centimos != 0 OR data_extrato IS NOT NULL")
    n_snap = 0
    for conta, cent, data_ext, upd in cur.fetchall():
        if not data_ext:
            continue
        ts = upd or datetime.utcnow().isoformat()
        # SnapshotSaldo
        cur.execute("SELECT id FROM snapshots_saldo WHERE conta=? AND data=? AND origem='extracto'", (conta, data_ext))
        if not cur.fetchone():
            cur.execute(
                "INSERT INTO snapshots_saldo (conta, data, saldo_centimos, origem, importacao_id, criada_em) VALUES (?, ?, ?, 'extracto', NULL, ?)",
                (conta, data_ext, cent, ts),
            )
        # Evento
        if emit(cur, 'snapshot_saldo',
                {'conta': conta, 'data': data_ext, 'saldo_centimos': cent, 'origem': 'extracto'},
                ts, data_ext):
            n_snap += 1
    print(f"  + {n_snap} eventos snapshot_saldo")

    # Importacoes
    cur.execute("SELECT id, nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, importada_em FROM importacoes ORDER BY importada_em, id")
    n_imp = 0
    for row in cur.fetchall():
        iid, nome, t, banco, n, h, imp_em = row
        ts = imp_em or datetime.utcnow().isoformat()
        if emit(cur, 'extracto_importado',
                {'importacao_id': iid, 'nome_ficheiro': nome, 'tipo': t, 'banco': banco,
                 'num_transacoes': n, 'hash_ficheiro': h},
                ts, None):
            n_imp += 1
    print(f"  + {n_imp} eventos de importação")

    conn.commit()
    conn.close()
    print("\n== Migração Fases 2/3/4 concluída ==")


if __name__ == '__main__':
    main()
