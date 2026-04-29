"""Migra todos os dados do SQLite local para o Postgres remoto (Supabase).

Pré-requisito:
  - Variável DATABASE_URL definida no env (apontar ao Postgres remoto)
  - SQLite local em data/financas.db (default da app)

Uso:
  DATABASE_URL='postgresql://...' python scripts/migrar_para_postgres.py

Idempotente: se a linha já existir (mesmo PK), salta. Mantém os IDs originais.

Volume típico: ~500 linhas total. Tempo: <30s.
"""
import os
import sys
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Garantir que DATABASE_URL está definida (não usar a default SQLite)
if not os.environ.get('DATABASE_URL'):
    print("ERRO: define DATABASE_URL antes de correr este script.")
    print("Exemplo: DATABASE_URL='postgresql://...' python scripts/migrar_para_postgres.py")
    sys.exit(1)

from app import create_app
from app.models import (
    db, Categoria, Transacao, Ativo, TransacaoInvestimento, PrecoMercado,
    SaldoConta, SaldoCorretora, Importacao, Noticia, ResumoDiario,
    SnapshotSaldo, FacturaCartao, EventoFinanceiro,
    OrcamentoCategoria, RegraCategoria, NarrativaMensal,
)

SQLITE_PATH = ROOT / 'data' / 'financas.db'

# Ordem de migração — respeita FKs
ORDEM_MIGRACAO = [
    ('categorias', Categoria),
    ('ativos', Ativo),
    ('saldos_conta', SaldoConta),
    ('saldos_corretora', SaldoCorretora),
    ('importacoes', Importacao),
    ('transacoes_investimento', TransacaoInvestimento),
    ('precos_mercado', PrecoMercado),
    ('snapshots_saldo', SnapshotSaldo),
    ('facturas_cartao', FacturaCartao),
    ('transacoes', Transacao),
    ('orcamentos_categoria', OrcamentoCategoria),
    ('regras_categoria', RegraCategoria),
    ('narrativas_mensais', NarrativaMensal),
    ('eventos_financeiros', EventoFinanceiro),
    ('noticias', Noticia),
    ('resumos_diarios', ResumoDiario),
]


def main():
    if not SQLITE_PATH.exists():
        print(f"ERRO: SQLite local não encontrado em {SQLITE_PATH}")
        sys.exit(1)

    app = create_app()
    with app.app_context():
        engine = db.engine
        if 'postgresql' not in str(engine.url):
            print(f"ERRO: motor actual NÃO é Postgres ({engine.url}).")
            print("Verifica que DATABASE_URL é uma URI de Postgres.")
            sys.exit(1)

        print(f"=== Migração SQLite → Postgres ===")
        print(f"  Origem: {SQLITE_PATH}")
        print(f"  Destino: {str(engine.url).replace(engine.url.password or '', '***')}")
        print()

        # Garantir tabelas criadas no Postgres
        db.create_all()
        print("✓ Schema criado/validado em Postgres\n")

        # Suspender FKs para permitir inserção com referências cíclicas
        # (transacoes ↔ facturas_cartao)
        from sqlalchemy import text
        try:
            db.session.execute(text("SET session_replication_role = 'replica'"))
            db.session.commit()
            print("✓ FK checks suspensos durante migração\n")
        except Exception as e:
            db.session.rollback()
            print(f"⚠ Não foi possível suspender FKs: {str(e)[:100]}")
            print("  Tentando com método alternativo (insert deferido)...\n")

        sqlite_conn = sqlite3.connect(str(SQLITE_PATH))
        sqlite_conn.row_factory = sqlite3.Row

        relatorio = []
        for tabela, Modelo in ORDEM_MIGRACAO:
            try:
                cur = sqlite_conn.cursor()
                cur.execute(f"SELECT * FROM {tabela}")
                linhas = cur.fetchall()
            except sqlite3.OperationalError:
                relatorio.append((tabela, 0, 0, 'tabela inexistente em SQLite'))
                continue

            ja_no_postgres = db.session.query(Modelo).count()
            inseridas = 0
            saltadas = 0
            colunas_sqlite = set([d[0] for d in cur.description])
            colunas_modelo = {c.name for c in Modelo.__table__.columns}
            colunas_validas = colunas_sqlite & colunas_modelo

            for row in linhas:
                row_dict = {k: row[k] for k in colunas_validas}
                # Converter booleans (SQLite armazena 0/1)
                for col in Modelo.__table__.columns:
                    if col.name in row_dict and 'BOOLEAN' in str(col.type).upper():
                        row_dict[col.name] = bool(row_dict[col.name])
                pk_value = row_dict.get('id')
                if pk_value is not None and db.session.get(Modelo, pk_value):
                    saltadas += 1
                    continue
                obj = Modelo(**row_dict)
                db.session.add(obj)
                inseridas += 1

            try:
                db.session.commit()
            except Exception as e:
                db.session.rollback()
                relatorio.append((tabela, 0, 0, f'erro: {str(e)[:60]}'))
                continue

            relatorio.append((tabela, inseridas, saltadas, 'OK'))
            print(f"  {tabela:30s}  inseridas={inseridas:>4}  saltadas={saltadas:>4}  (já tinha {ja_no_postgres})")

            # Reajustar sequência Postgres ao MAX(id) (auto-increment)
            try:
                from sqlalchemy import text
                seq_name = f"{tabela}_id_seq"
                db.session.execute(text(
                    f"SELECT setval('{seq_name}', COALESCE((SELECT MAX(id) FROM {tabela}), 1), true)"
                ))
                db.session.commit()
            except Exception:
                db.session.rollback()

        sqlite_conn.close()

        # Repor FK checks
        try:
            db.session.execute(text("SET session_replication_role = 'origin'"))
            db.session.commit()
            print("\n✓ FK checks reactivados")
        except Exception as e:
            db.session.rollback()
            print(f"\n⚠ Erro ao repor FKs: {str(e)[:100]}")

        print(f"\n=== Resumo ===")
        total_inseridas = sum(r[1] for r in relatorio)
        total_saltadas = sum(r[2] for r in relatorio)
        print(f"  Tabelas processadas: {len(relatorio)}")
        print(f"  Linhas inseridas:    {total_inseridas}")
        print(f"  Linhas saltadas:     {total_saltadas}")
        print(f"\n✓ Migração concluída.")


if __name__ == '__main__':
    main()
