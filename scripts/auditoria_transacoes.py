"""Auditoria das transaccoes em 10 verificacoes independentes (so leitura).

Uso: .venv/bin/python scripts/auditoria_transacoes.py
Sai com codigo 1 se alguma verificacao falhar.

 1. Linha a linha contra os extractos (todas as contas com extracto no computador)
 2. Saldos: cadeia de extractos e saldo actual de cada conta
 3. Duplicados (dentro da conta, entre contas, manuais)
 4. Pagamentos de cartoes: categorizados em Créditos, emparelhados e fora da despesa
 5. Transferencias entre contas proprias: categoria e par
 6. Sinais coerentes com o tipo de movimento
 7. Datas dentro do periodo do extracto de origem
 8. Categorias: em falta ou incoerentes com o tipo
 9. Reembolsos, anulacoes e cashback
10. Despesa mensal da app = despesa mensal recalculada so a partir dos extractos
"""
import os, re, sys, datetime as dt
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

eur = rx.eur
con, cur = rx.ligar()
resultados = []


def q(sql, *a):
    cur.execute(sql, a or None)
    return [dict(r) for r in cur.fetchall()]


def relatorio(n, titulo, falhas, info=None):
    resultados.append((n, titulo, len(falhas)))
    print(f"\n{'✓' if not falhas else '✗'} {n:2}. {titulo}" + (f" — {info}" if info else ""))
    for f in falhas[:15]:
        print(f"      {f}")
    if len(falhas) > 15:
        print(f"      ... mais {len(falhas) - 15}")


CAT = {r["nome"]: r["id"] for r in q("select id, nome from categorias")}
TIPO = {r["id"]: r["tipo"] for r in q("select id, tipo from categorias")}
TI, CRED, REEMB = CAT["Transferências Internas"], CAT["Créditos"], CAT["Reembolsos"]
T = q("""select id, conta, data, valor::int valor, descricao, categoria_id, importacao_id, transferencia_par_id,
                estado_transferencia, factura_cartao_id from transacoes order by data, id""")
CARTOES = {"credito_santander", "cetelem", "bankinter_cc"}
ORDEM = {"santander", "bankinter", "trade_republic", "bpi"}
PAG_BANCO = re.compile(r"PAG\.?CTA\.?CART(AO|\.?\s*31005126737670011)|PAG SERVICOS.*\b20839-961591846|^CARTOES BK(CF)?\s*-\s*(DEB\. MENSAL|PAG\. ANTECIPADO)", re.I)
PAG_CARTAO = re.compile(r"^PAGAMENTO CTA_CART|^PAGAMENTO POR ENT E REF", re.I)
MECANICA = re.compile(r"MENSALIDADE|^ADIAMENTO", re.I)
# Contas proprias: o titular (Alexandre Manuel Sao Miguel Mendes) e as alcunhas das suas contas.
# Cuidado: ha outras pessoas chamadas Alexandre (ex.: Ricardo Alexandre, Filipe Alexandre).
PROPRIO = re.compile(r"ALEXANDRE M(ANUEL|ANU\b|ENDES)|ALEXANDRE MANU|(?<!ANA E )\bALEX-|(?<!ANA E )\bALEX\b(?! [A-Z]{3,} [A-Z])|^50422508-|REFOCO|REFORCO|REFIRVO|ARX - ALEX|"
                     r"Transfer.ncia (recebida|enviada) \(Trade Republic\)|Incoming transfer from ALEXANDRE|Outgoing transfer for Alexandre", re.I)
# Passagens de dinheiro confirmadas pelo titular (entra e sai o mesmo valor no mesmo dia):
# 20/04/2026 recebido de Fernando Ferreira Morais e enviado a Tiago Andre Ferreira;
# 24/06/2026 enviado e recebido de volta de Joao Francisco Goncalves Abreu (398 EUR).
PROPRIO = re.compile(PROPRIO.pattern + r"|FERNANDO FERREIRA MORAIS-R77156026|TIAGO ANDRE FERREIR-6735(7174|7202)"
                     r"|JOAO FRANCISCO GONCALVES ABREU-E314|JOAO FRANCISCO GONCALVES A-89892282", re.I)

extractos = rx.relevantes(cur, rx.todos_os_extractos())
rec = rx.reconciliar(cur, extractos)

# 1 ─────────────────────────────────────────────────────────────
f1 = []
for conta, r in rec.items():
    f1 += [f"{conta}: em falta {d} {eur(v)} {desc[:40]}" for d, v, desc, _ in r["faltam"]]
    f1 += [f"{conta}: sem linha no extracto {t['data']} {eur(t['valor'])} {t['descricao'][:40]} (id {t['id']})" for t in r["sobram"]]
for conta, r in rec.items():
    for i, (d, v, desc, _) in r["usados"].items():
        b = r["bd"][i]
        if b["data"] != d:
            f1.append(f"{conta}: data {b['data']} na app, {d} no extracto: {eur(v)} {desc[:40]} (id {b['id']})")
cobertas = sum(len(r["bd"]) for r in rec.values())
relatorio(1, "Linha a linha contra os extractos", f1, f"{cobertas} transaccoes em periodos com extracto, {len(extractos)} extractos")

# 2 ─────────────────────────────────────────────────────────────
f2 = []
ult = {}
for e in extractos:
    if e.get("ini") is None:
        continue
    a = ult.get(e["conta"])
    if a and a["periodo"][1] <= e["periodo"][0] and (e["periodo"][0] - a["periodo"][1]).days <= 3 and a["fim"] != e["ini"]:
        f2.append(f"{e['conta']}: {os.path.basename(a['ficheiro'])} fecha {eur(a['fim'])}, {os.path.basename(e['ficheiro'])} abre {eur(e['ini'])}")
    if not a or e["periodo"][1] >= a["periodo"][1]:
        ult[e["conta"]] = e
for r in q("select conta, saldo_centimos, data_extrato from saldos_conta"):
    e = ult.get(r["conta"])
    if e and r["conta"] != "bankinter_cc" and e["periodo"][1] >= (r["data_extrato"] or dt.date(1900, 1, 1)) and e["fim"] != r["saldo_centimos"]:
        f2.append(f"{r['conta']}: saldo na app {eur(r['saldo_centimos'])} != ultimo extracto {eur(e['fim'])} ({e['periodo'][1]})")
relatorio(2, "Saldos encadeados e saldo actual de cada conta", f2)

# 3 ─────────────────────────────────────────────────────────────
f3 = []
grupos = defaultdict(list)
for t in T:
    grupos[(t["conta"], t["data"], t["valor"], t["descricao"].strip().upper())].append(t)
for k, g in grupos.items():
    if len(g) > 1 and len({x["importacao_id"] for x in g}) > 1:
        f3.append(f"{k[0]} {k[1]} {eur(k[2])} {k[3][:40]}: ids {[x['id'] for x in g]} em importacoes diferentes")
for t in T:
    if t["importacao_id"] is None and any(o["id"] != t["id"] and o["importacao_id"] and o["conta"] == t["conta"] and o["valor"] == t["valor"]
                                          and abs((o["data"] - t["data"]).days) <= 3 for o in T):
        f3.append(f"manual {t['id']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]} tem gemea importada")
relatorio(3, "Duplicados", f3)

# 4 ─────────────────────────────────────────────────────────────
f4 = []
ids = {t["id"]: t for t in T}
fim_cartao = {r["banco"]: r["fim"] for r in q("select banco, max(periodo_fim) fim from importacoes where banco in ('credito_santander','cetelem') group by 1")}
for t in T:
    if t["conta"] in ORDEM and t["valor"] < 0 and PAG_BANCO.search(t["descricao"]):
        if t["categoria_id"] != CRED:
            f4.append(f"pagamento de cartao contado como despesa: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
        alvo = "bankinter_cc" if "CARTOES BK" in t["descricao"].upper() else ("cetelem" if "20839" in t["descricao"] else "credito_santander")
        if alvo != "bankinter_cc" and not t["transferencia_par_id"] and t["data"] <= fim_cartao.get(alvo, dt.date(1900, 1, 1)):
            f4.append(f"pagamento sem par no extracto do cartao: {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
    if t["conta"] in CARTOES and (PAG_CARTAO.search(t["descricao"]) or MECANICA.search(t["descricao"])) and t["categoria_id"] != CRED:
        f4.append(f"mecanica de pagamento no cartao fora de Créditos: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
nao_pagas = q("select cartao, data_fecho, valor_centimos, valor_pago_centimos from facturas_cartao where estado <> 'paga' and data_debito < current_date")
f4 += [f"factura vencida por pagar: {r['cartao']} {r['data_fecho']} {eur(r['valor_centimos'])}" for r in nao_pagas]
relatorio(4, "Pagamentos de cartoes (Créditos, emparelhados, fora da despesa)", f4)

# 5 ─────────────────────────────────────────────────────────────
f5 = []
for t in T:
    if t["conta"] in ORDEM and PROPRIO.search(t["descricao"]) and not PAG_BANCO.search(t["descricao"]) and t["categoria_id"] != TI:
        f5.append(f"transferencia propria fora de TI: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:45]} ({next((n for n, i in CAT.items() if i == t['categoria_id']), '-')})")
info5 = []
xtb = q("select data, valor::float8 v from movimentos_corretora where tipo = 'deposito'") if q("select to_regclass('movimentos_corretora') is not null as e")[0]["e"] else []
for t in T:
    if t["categoria_id"] == TI and t["conta"] in ORDEM and not t["transferencia_par_id"]:
        dep = next((x for x in xtb if round(x["v"] * 100) == -t["valor"] and abs((x["data"] - t["data"]).days) <= 3), None)
        info5.append(f"{t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]} -> " + (f"deposito XTB de {dep['data']}" if dep else "conta propria fora da app"))
relatorio(5, "Transferencias entre contas proprias", f5, f"{len(info5)} para contas proprias fora da app (informativo)")
for l in info5:
    print(f"      · {l}")

# 6 ─────────────────────────────────────────────────────────────
f6 = []
for t in T:
    d = t["descricao"].upper()
    # "COMPRA" positiva so e erro se o extracto nao a mostrar assim (estornos sao positivos)
    if re.match(r"^COMPRA\b", d) and t["valor"] > 0 and not any(i for r_ in rec.values() for i, b in enumerate(r_["bd"]) if b["id"] == t["id"] and i in r_["usados"]):
        f6.append(f"compra com valor positivo que nao vem do extracto: {t['conta']} {t['data']} {eur(t['valor'])} {d[:40]}")
    if t["conta"] in CARTOES and re.search(r"ANULA|CASHBACK|DEVOLUCAO CASHBACK", d) and t["valor"] < 0:
        f6.append(f"anulacao/cashback negativo: {t['conta']} {t['data']} {eur(t['valor'])} {d[:40]}")
relatorio(6, "Sinais coerentes com o tipo de movimento", f6)

# 7 ─────────────────────────────────────────────────────────────
f7 = []
per = {r["id"]: (r["periodo_inicio"], r["periodo_fim"]) for r in q("select id, periodo_inicio, periodo_fim from importacoes where periodo_inicio is not null")}
for t in T:
    p = per.get(t["importacao_id"])
    if p and not (p[0] - dt.timedelta(days=5) <= t["data"] <= p[1] + dt.timedelta(days=5)):
        f7.append(f"{t['conta']} {t['data']} fora de {p[0]}..{p[1]} (imp {t['importacao_id']}): {t['descricao'][:40]}")
relatorio(7, "Datas dentro do periodo do extracto", f7)

# 8 ─────────────────────────────────────────────────────────────
f8 = []
sem = [t for t in T if t["categoria_id"] is None]
f8 += [f"sem categoria: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:45]}" for t in sem]
for t in T:
    tp = TIPO.get(t["categoria_id"])
    if t["categoria_id"] in (TI, CRED, None):
        continue
    if tp == "entrada" and t["valor"] < 0 and t["categoria_id"] != REEMB:
        f8.append(f"saida em categoria de entrada: {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
relatorio(8, "Categorias", f8, f"{len(sem)} sem categoria")

# 9 ─────────────────────────────────────────────────────────────
f9 = []
for t in T:
    if t["categoria_id"] == REEMB and t["valor"] < 0:
        f9.append(f"Reembolso negativo: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
    if t["conta"] in CARTOES and t["valor"] > 0 and t["categoria_id"] not in (REEMB, CRED):
        f9.append(f"credito no cartao nao classificado como Reembolso/Créditos: {t['conta']} {t['data']} {eur(t['valor'])} {t['descricao'][:40]}")
relatorio(9, "Reembolsos, anulacoes e cashback", f9)

# 10 ────────────────────────────────────────────────────────────
# Despesa da app (regra de regras.ts: valor < 0, fora de TI/Créditos, transferencia nao pendente)
app = defaultdict(int)
for t in T:
    if t["valor"] < 0 and t["categoria_id"] not in (TI, CRED) and t["estado_transferencia"] != "pendente":
        app[t["data"].strftime("%Y-%m")] -= t["valor"]
# Despesa independente: so linhas dos extractos, excluindo pelo texto do banco os pagamentos de
# cartao, a mecanica da mensalidade e as transferencias entre contas proprias.
por_conta, cobertura = rx.uniao_por_conta(extractos)
ind = defaultdict(int)
for conta, movs in por_conta.items():
    for d, v, desc, *_ in movs:
        if v >= 0 or PAG_BANCO.search(desc) or PAG_CARTAO.search(desc) or MECANICA.search(desc):
            continue
        if conta in ORDEM and PROPRIO.search(desc):
            continue
        ind[d.strftime("%Y-%m")] -= v
coberto = lambda ym: all(any(a <= dt.date.fromisoformat(ym + "-15") <= b for a, b in cobertura[c]) for c in ("santander", "credito_santander", "cetelem", "bankinter") if c in cobertura)
f10, linhas10 = [], []
for ym in sorted(set(app) | set(ind)):
    if not coberto(ym):
        continue
    dif = app[ym] - ind[ym]
    linhas10.append(f"{ym}: app {eur(app[ym]):>10} | extractos {eur(ind[ym]):>10} | dif {eur(dif)}")
    if abs(dif) > 0:
        f10.append(f"{ym}: a app mostra {eur(app[ym])} de despesa, os extractos dao {eur(ind[ym])} (dif {eur(dif)})")
relatorio(10, "Despesa mensal da app = despesa recalculada so pelos extractos", f10)
for l in linhas10:
    print("      ", l)
if f10:
    print("       Movimentos classificados de forma diferente (app vs regra pelo texto do banco):")
    for t in T:
        if t["valor"] >= 0 or not coberto(t["data"].strftime("%Y-%m")):
            continue
        na_app = t["categoria_id"] not in (TI, CRED) and t["estado_transferencia"] != "pendente"
        desc = t["descricao"]
        pelo_texto = not (PAG_BANCO.search(desc) or PAG_CARTAO.search(desc) or MECANICA.search(desc) or (t["conta"] in ORDEM and PROPRIO.search(desc)))
        if na_app != pelo_texto:
            cat = next((n for n, i in CAT.items() if i == t["categoria_id"]), "-")
            print(f"         {t['data']} {t['conta']:17} {eur(t['valor']):>10} {desc[:42]:42} cat={cat:28} app={'despesa' if na_app else 'nao'} texto={'despesa' if pelo_texto else 'nao'}")

print("\nResumo: " + " | ".join(f"{n}:{'ok' if k == 0 else k}" for n, _, k in resultados))
sys.exit(0 if all(k == 0 for _, _, k in resultados) else 1)
