"""Modo de desenvolvimento seguro (só Flask local).

O Flask local liga-se ao Postgres de produção. Sem estas variáveis o
comportamento é o de sempre; com elas, o arranque fica inofensivo:

 - DISABLE_BACKGROUND_JOBS=1 -> não arranca o APScheduler nem as escritas de
   arranque (create_all e seeds de categorias/contas).
 - DEV_DB_READ_ONLY=1 -> qualquer SQL que não seja de leitura é recusado antes
   de sair do processo (DevReadOnlyError). Feito no cliente e não com SET de
   sessão, para não contaminar ligações partilhadas do pooler.

Valores aceites: "1" ou "true". Qualquer outro valor (ou ausência) = desligado.
"""
import os
import re

from sqlalchemy import event


def _on(nome):
    return os.environ.get(nome, '').strip().lower() in ('1', 'true')


background_jobs_disabled = _on('DISABLE_BACKGROUND_JOBS')
dev_db_read_only = _on('DEV_DB_READ_ONLY')


class DevReadOnlyError(RuntimeError):
    pass


def skip_job(nome):
    print(f'[dev-safe] não iniciado: {nome}')


_LEITURA = {'SELECT', 'WITH', 'SHOW', 'EXPLAIN', 'VALUES', 'BEGIN', 'COMMIT', 'ROLLBACK',
            'SAVEPOINT', 'RELEASE', 'PRAGMA'}
_ESCRITA = re.compile(
    r'\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY|'
    r'COMMENT|VACUUM|REINDEX|CLUSTER|REFRESH|CALL|DO|LOCK|NOTIFY)\b', re.I)


def _limpar(sql):
    sql = re.sub(r'--[^\n]*', ' ', sql)
    sql = re.sub(r'/\*.*?\*/', ' ', sql, flags=re.S)
    sql = re.sub(r"'(?:[^']|'')*'", "''", sql)
    sql = re.sub(r'\$([a-z_]*)\$.*?\$\1\$', "''", sql, flags=re.S | re.I)
    sql = re.sub(r'"(?:[^"]|"")*"', '""', sql)
    sql = re.sub(r'\bFOR\s+(NO\s+KEY\s+)?(UPDATE|SHARE)\b', ' ', sql, flags=re.I)
    return re.sub(r'\bEXPLAIN\s+ANALY[SZ]E\b', 'EXPLAIN_ANALYZE', sql, flags=re.I)


def is_read_only_sql(sql):
    if not isinstance(sql, str):
        return False
    instrucoes = [s.strip() for s in _limpar(sql).split(';') if s.strip()]
    for s in instrucoes:
        primeira = s.split()[0].upper()
        if primeira not in _LEITURA:
            return False
        # PRAGMA x = y escreve; PRAGMA x só lê
        if primeira == 'PRAGMA' and '=' in s:
            return False
        if primeira in ('SELECT', 'WITH', 'EXPLAIN', 'VALUES') and _ESCRITA.search(s):
            return False
    return True


def instalar_read_only(engine):
    @event.listens_for(engine, 'before_cursor_execute')
    def _recusar_escrita(conn, cursor, statement, parameters, context, executemany):
        if not is_read_only_sql(statement):
            raise DevReadOnlyError(f'[dev-safe] escrita recusada (DEV_DB_READ_ONLY): {statement[:80]}')
