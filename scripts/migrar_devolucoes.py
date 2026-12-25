"""Devolucoes: liga o que as pessoas devolvem a despesa original, sem alterar linhas do banco.

Cria a tabela devolucoes, a coluna transacoes.a_receber_centimos e a vista
transacoes_liquidas, em que `valor` e so a parte da familia e `valor_banco` o do extracto.
Saldos, facturas e reconciliacao leem transacoes; despesas, orcamento e relatorios leem a vista.
Idempotente. Uso: python scripts/migrar_devolucoes.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reconciliar_extratos import ligar

DDL = """
create table if not exists devolucoes (
  id serial primary key,
  devolucao_id integer not null references transacoes(id) on delete cascade,
  despesa_id integer not null references transacoes(id) on delete cascade,
  valor_centimos integer not null check (valor_centimos > 0),
  criada_em timestamp not null default now(),
  unique (devolucao_id, despesa_id)
);
create index if not exists ix_devolucoes_despesa on devolucoes(despesa_id);
alter table devolucoes enable row level security;
alter table transacoes add column if not exists a_receber_centimos integer;
create or replace view transacoes_liquidas with (security_invoker = on) as
select t.id, t.data, t.descricao,
       (t.valor + coalesce(r.s, 0) - coalesce(u.s, 0))::int as valor,
       t.valor as valor_banco,
       t.categoria_id, t.conta, t.notas, t.importada, t.importacao_id, t.tipo, t.factura_cartao_id, t.criada_em,
       t.transferencia_par_id, t.estado_transferencia, t.data_processamento, t.extraordinaria, t.a_receber_centimos
from transacoes t
left join (select despesa_id, sum(valor_centimos) s from devolucoes group by 1) r on r.despesa_id = t.id
left join (select devolucao_id, sum(valor_centimos) s from devolucoes group by 1) u on u.devolucao_id = t.id;
revoke all on transacoes_liquidas from anon, authenticated;
"""

if __name__ == "__main__":
    con, cur = ligar(readonly=False)
    cur.execute(DDL)
    cur.execute("select count(*) n, sum(valor - valor_banco) d from transacoes_liquidas")
    print(dict(cur.fetchone()))
    con.commit()
