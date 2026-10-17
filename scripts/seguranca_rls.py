"""Fecha o acesso publico as tabelas: activa RLS em todas as tabelas do schema public.

A chave anon do Supabase e publica (web/app-config.js, usada so para o login). Sem RLS, a API
REST (PostgREST) deixa qualquer pessoa com essa chave ler/alterar as tabelas. Com RLS activo e
sem politicas, os papeis anon/authenticated ficam sem acesso; a app nao e afectada porque a Edge
Function e o Flask local ligam-se com o utilizador postgres (que ignora RLS).

Uso: .venv/bin/python scripts/seguranca_rls.py [--aplicar]
Correr de novo sempre que se criar uma tabela nova fora das Edge Functions.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

con, cur = rx.ligar(readonly=False)
cur.execute("""select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity order by 1""")
abertas = [r["relname"] for r in cur.fetchall()]
print(f"{len(abertas)} tabelas sem RLS:", ", ".join(abertas) or "-")
for t in abertas:
    cur.execute(f'alter table public."{t}" enable row level security')
if "--aplicar" in sys.argv:
    con.commit()
    print("RLS activado.")
else:
    con.rollback()
    print("ENSAIO: nada alterado. Para aplicar: --aplicar")
