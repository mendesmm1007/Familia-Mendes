"""Corrige o que a auditoria de transaccoes (scripts/auditoria_transacoes.py) encontrou.

Uso: .venv/bin/python scripts/corrigir_auditoria_transacoes.py [--aplicar]
Sem --aplicar faz tudo numa transaccao e desfaz (ensaio). Idempotente.

1. Datas: cada transaccao fica com a data do movimento no extracto (as importacoes antigas
   por IA usaram por vezes a data-valor, ate 4 dias depois).
2. Transferencias para contas proprias (incluindo "REFORCO", a XTB) passam a Transferencia
   Interna; transferencias para familiares/terceiros deixam de o ser.
3. Creditos nos cartoes (reembolsos Rewards, bonificacoes, devolucoes) passam a Reembolsos.
4. Pagamentos de cartao em variantes do texto ("PAG.CTA.CARTAO") passam a Créditos.
"""
import os, sys, json, datetime as dt, decimal
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

APLICAR = "--aplicar" in sys.argv
con, cur = rx.ligar(readonly=False)
eur = rx.eur


def run(q, *a):
    cur.execute(q, a or None)
    return cur.rowcount


def rows(q, *a):
    cur.execute(q, a or None)
    return [dict(r) for r in cur.fetchall()]


if APLICAR:
    conv = lambda o: o.isoformat() if isinstance(o, (dt.date, dt.datetime)) else float(o) if isinstance(o, decimal.Decimal) else str(o)
    f = os.path.join(rx.RAIZ, "data", f"financas.backup-auditoria-{dt.datetime.now():%Y%m%d-%H%M}.json")
    json.dump({"transacoes": rows("select * from transacoes")}, open(f, "w"), default=conv)
    print("copia de seguranca ->", f)

CAT = {r["nome"]: r["id"] for r in rows("select id, nome from categorias")}

print("\n1. Datas iguais as do extracto")
extractos = rx.relevantes(cur, rx.todos_os_extractos())
n = 0
for conta, r in rx.reconciliar(cur, extractos).items():
    for i, (d, v, desc, _) in r["usados"].items():
        b = r["bd"][i]
        if b["data"] != d:
            run("update transacoes set data = %s where id = %s", d, b["id"])
            n += 1
            print(f"   {conta:18} {b['data']} -> {d} {eur(v):>9} {desc[:45]}")
print(f"   {n} datas corrigidas")

# Linhas inseridas com a data de outra linha igual (emparelhamento antigo, guloso): a linha
# do extracto sem par e a transaccao sem linha com o mesmo valor (ate 14 dias) sao a mesma.
m = 0
for conta, r in rx.reconciliar(cur, extractos).items():
    sobram = list(r["sobram"])
    for d, v, desc, _ in r["faltam"]:
        s_ = next((t for t in sobram if t["valor"] == v and abs((t["data"] - d).days) <= 14), None)
        if s_:
            run("update transacoes set data = %s where id = %s", d, s_["id"])
            sobram.remove(s_)
            m += 1
            print(f"   {conta:18} {s_['data']} -> {d} {eur(v):>9} {desc[:45]} (linha deslocada)")
print(f"   {m} linhas deslocadas repostas na data do extracto")

print("\n2. Transferencias")
TI = CAT["Transferências Internas"]
k = run("""update transacoes set categoria_id = %s, estado_transferencia = 'confirmada'
           where conta in ('santander','bankinter') and (descricao ~* '^REFORCO-' or descricao ilike 'TRF.IMED. P/ ALEXANDRE MENDES%%')
             and categoria_id is distinct from %s""", TI, TI)
print(f"   {k} -> Transferências Internas (contas proprias: REFORCO = deposito na XTB; ALEXANDRE MENDES)")
k = run("""update transacoes set categoria_id = case when valor < 0 then %s else %s end, estado_transferencia = null, transferencia_par_id = null
           where descricao ilike '%%ROGERIO%%MENDES%%' and categoria_id = %s""", CAT["Transferências para Terceiros"], CAT["Transferências"], TI)
print(f"   {k} transferencias com Rogerio C. Mendes deixam de ser internas (familiar, nao e conta propria)")

# Par errado criado pelo emparelhamento por valor (creche -80 vs transferencia de terceiro +80)
k = run("""update transacoes set categoria_id = case id when 2731 then 11 else 23 end, transferencia_par_id = null, estado_transferencia = null
           where id in (2676, 2731) and categoria_id = %s and transferencia_par_id in (2676, 2731)""", TI)
if k:
    print(f"   {k} transaccoes desfeitas do par errado (creche -80 / transferencia recebida de Maria Leonor +80)")

print("\n3. Creditos nos cartoes")
k = run("""update transacoes set categoria_id = %s where conta in ('credito_santander','cetelem','bankinter_cc') and valor > 0
           and (descricao ~* 'REEMBOLSO|REWARDS|BONIF|ANULA|CASHBACK|Booking') and categoria_id is distinct from %s
           and categoria_id is distinct from %s""", CAT["Reembolsos"], CAT["Reembolsos"], CAT["Créditos"])
print(f"   {k} creditos (reembolsos Rewards, bonificacoes, devolucoes) -> Reembolsos")
k = run("update transacoes set categoria_id = %s where descricao ilike 'IRS REEMBOLSO%%' and valor < 0 and categoria_id is distinct from %s", CAT["Impostos"], CAT["Impostos"])
if k:
    print(f"   {k} retencao de IRS sobre os reembolsos Rewards -> Impostos")

print("\n3b. Despesas em categorias de entrada (o categorizador ignorava o sentido do movimento)")
for de, para in (("Outros", "Outros"), ("Prendas", "Prendas Amigos"), ("Transferências", "Transferências para Terceiros")):
    origem = rows("select id from categorias where nome = %s and tipo = 'entrada'", de)
    destino = rows("select id from categorias where nome = %s and tipo = 'saida'", para)
    if origem and destino:
        k = run("update transacoes set categoria_id = %s where categoria_id = %s and valor < 0", destino[0]["id"], origem[0]["id"])
        print(f"   {k} saidas '{de}' (entrada) -> '{para}' (saida)")

print("\n4. Pagamentos de cartao em variantes do texto")
k = run("update transacoes set categoria_id = %s where conta in ('santander','bankinter') and descricao ~* 'PAG\\.?CTA\\.?CARTAO' and categoria_id is distinct from %s", CAT["Créditos"], CAT["Créditos"])
print(f"   {k} -> Créditos")

if APLICAR:
    con.commit(); print("\nGRAVADO.")
else:
    con.rollback(); print("\nENSAIO: nada foi gravado. Para gravar: --aplicar")
