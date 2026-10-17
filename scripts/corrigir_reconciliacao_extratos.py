"""Corrige a BD para bater com os extractos (reconciliacao de Outubro/2026).

Uso:
  python scripts/corrigir_reconciliacao_extratos.py            # ensaio: aplica numa transaccao e desfaz
  python scripts/corrigir_reconciliacao_extratos.py --aplicar  # grava (com copia de seguranca em data/)

Passos:
  1. correccoes pontuais identificadas na auditoria (datas, sinais, acertos a mao, linha de teste);
  2. insere as linhas dos extractos que faltam na BD (uniao de todos os extractos no disco);
  3. emparelha as transferencias internas entre contas proprias;
  4. reconstroi as facturas dos cartoes Santander e Cetelem a partir dos extractos;
  5. saldo do cartao Bankinter = ultimo saldo conhecido + utilizacoes - pagamentos;
  6. verificacao final extracto vs BD.
Todas as operacoes sao idempotentes: correr duas vezes nao duplica nada.
"""
import os, re, sys, json, hashlib, datetime as dt, decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

APLICAR = "--aplicar" in sys.argv
con, cur = rx.ligar(readonly=False)
eur = rx.eur


def rows(q, *a):
    cur.execute(q, a or None)
    return [dict(r) for r in cur.fetchall()]


def run(q, *a):
    cur.execute(q, a or None)
    return cur.rowcount


def nota(msg):
    print("  ·", msg)


# ── 0. Copia de seguranca ──
if APLICAR:
    conv = lambda o: o.isoformat() if isinstance(o, (dt.date, dt.datetime)) else float(o) if isinstance(o, decimal.Decimal) else str(o)
    destino = os.path.join(rx.RAIZ, "data", f"financas.backup-reconciliacao-{dt.datetime.now():%Y%m%d-%H%M}.json")
    backup = {t: rows(f"select * from {t}") for t in ("transacoes", "saldos_conta", "snapshots_saldo", "facturas_cartao", "importacoes")}
    json.dump(backup, open(destino, "w"), default=conv, ensure_ascii=False)
    print("copia de seguranca:", {k: len(v) for k, v in backup.items()}, "->", destino)

CAT = {r["nome"]: r["id"] for r in rows("select id, nome from categorias")}
TI, CRED, REEMB = CAT["Transferências Internas"], CAT["Créditos"], CAT["Reembolsos"]
TRANSF_IN, TRANSF_OUT = CAT["Transferências"], CAT["Transferências para Terceiros"]
PROPRIO = re.compile(r"ALEXANDRE|\bALEX\b|ALEX-|REFOCO|REFIRVO|ARX - ALEX", re.I)


def e_mov_cartao(conta, desc):
    d = desc.upper()
    if conta in rx.CONTAS_CARTAO:
        return bool(re.match(r"^(PAGAMENTO|ADIAMENTO)", d) or "MENSALIDADE" in d)
    return bool(re.search(r"PAG\.CTA\.CART|CARTOES BK|PAG SERVICOS.*\b20839-", d))


def normalizar(s):
    """Porto de normalizarDescritivo (supabase/functions/_shared/texto.ts)."""
    r = (s or "").lower().strip()
    r = re.sub(r"[/\\.\-_,;:]+", " ", r)
    r = re.sub(r"\b\d{1,2}\s+\d{1,2}(\s+\d{2,4})?\b", "", r)
    r = re.sub(r"\b\d{1,3}\b", "", r)
    return re.sub(r"\s+", " ", r).strip()


REGRAS = None


def categoria_por_regra(desc):
    global REGRAS
    if REGRAS is None:
        REGRAS = rows("select padrao_norm, categoria_id from regras_categoria where categoria_id is not null order by length(padrao_norm) desc")
    n = normalizar(desc)
    for r in REGRAS:
        if r["padrao_norm"] and (r["padrao_norm"] == n or (len(r["padrao_norm"]) >= 8 and r["padrao_norm"] in n)):
            return r["categoria_id"]
    return None


def categoria_semelhante(desc):
    toks = [t for t in re.split(r"[^A-Z0-9]+", desc.upper()) if len(t) >= 3 and re.search(r"[A-Z]", t)
            and t not in ("COMPRA", "ESTRANG", "TPA", "ESP", "IRL", "NLD", "LUX", "USA", "VILA", "NOVA")]
    if not toks:
        return None
    r = rows("""select categoria_id, count(*) n from transacoes where categoria_id is not null and categoria_id <> all(%s)
                and upper(descricao) like %s group by 1 order by 2 desc limit 1""", [TI, CRED], "%" + "%".join(toks[:2]) + "%")
    return r[0]["categoria_id"] if r else None


def categoria_para(conta, d, v, desc):
    du = desc.upper()
    if e_mov_cartao(conta, desc):
        return CRED
    if conta not in rx.CONTAS_CARTAO and PROPRIO.search(desc):
        return TI
    if conta in rx.CONTAS_CARTAO and v > 0 and re.search(r"ANULA|CASHBACK|BRUSELAS", du):
        return REEMB
    if conta == "credito_santander" and du.endswith(" ESP") and dt.date(2026, 7, 7) <= d <= dt.date(2026, 7, 14):
        return CAT.get("Férias")  # viagem a Espanha (mesma categoria do aluguer de carro em Alicante)
    if "TOUS ARRABIDA" in du:
        return CAT.get("Prendas Amigos")
    if "CAFETARIA O CONCHAS" in du:
        return CAT.get("Restaurantes")
    if conta == "santander" and v > 0 and du.startswith("TRF.IMED. DE"):
        # acertos de amigos das despesas partilhadas de Maio (prenda, Hipay, jantar)
        return REEMB if d.isoformat() in ("2026-05-05", "2026-05-06", "2026-05-20", "2026-05-21", "2026-05-27") else TRANSF_IN
    if conta == "santander" and v < 0 and du.startswith("TRF.IMED. P/"):
        return TRANSF_OUT
    return categoria_por_regra(desc) or categoria_semelhante(desc)


def emitir(tid, d, desc, v, cat, conta, imp):
    payload = {"transacao_id": tid, "data": d, "descricao": desc, "valor_centimos": v, "categoria_id": cat,
               "conta": conta, "importacao_id": imp, "tipo": "normal", "origem": "reconciliacao"}
    pj = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    h = hashlib.sha256(f"transacao_importada|{pj}".encode()).hexdigest()
    run("""insert into eventos_financeiros (tipo, timestamp, data_evento, payload_json, hash_payload, source, aplicado_em)
           select 'transacao_importada', now(), %s, %s, %s, 'reconciliacao', now()
           where not exists (select 1 from eventos_financeiros where hash_payload = %s)""", d, pj, h, h)


# ── 1. Correccoes pontuais (cada uma so actua se ainda estiver por fazer) ──
print("\n1. Correccoes pontuais")
if run("update transacoes set data = '2026-02-13' where id = 100 and data = '2026-01-02'"):
    nota("Santander: compra Auchan -3,85 passa de 02/01 para 13/02 (data do extracto)")
for tid, cond, txt in ((1342, "conta = 'santander' and valor = -42", "Santander: capsula Nespresso a mais em 18/08"),
                       (884, "descricao = 'Prenda Claudia'", "Santander: 'Prenda Claudia' -10,27 (acerto a mao) -> linhas do extracto"),
                       (961, "conta = 'santander' and valor = -1785", "Santander: Cafetaria O Conchas -17,85 (acerto a mao) -> linhas do extracto"),
                       (484, "descricao ilike 'Teste auto-ajuste%%'", "Cetelem: linha de teste 'Teste auto-ajuste E2E'")):
    if run(f"delete from transacoes where id = %s and {cond}", tid):
        nota(f"apagada {tid}: {txt}")
n = run("update transacoes set data = data + interval '1 year' where id between 272 and 280 and conta = 'credito_santander' and data < '2025-02-01'")
if n:
    nota(f"Cartao Santander: {n} compras de Janeiro passam de 2025 para 2026")
n = run("update transacoes set valor = -valor where id in (849, 853, 855) and conta = 'trade_republic' and valor > 0")
if n:
    nota(f"Trade Republic: {n} compras com o sinal corrigido (GELASAKIS, AVIS, Europcar)")
n = run("""update transacoes set valor = -valor where conta = 'cetelem' and ((descricao ilike 'ANULA%%' and valor < 0)
           or (descricao ilike 'APRESENTACAO MENSALIDADE%%' and valor < 0) or (descricao ilike 'DEVOLUCAO MENSALIDADE%%' and valor > 0))""")
if n:
    nota(f"Cetelem: {n} sinais corrigidos (anulacoes e apresentacao positivas, devolucao da mensalidade negativa)")
n = run("update transacoes set categoria_id = %s where conta = 'cetelem' and (descricao ilike '%%MENSALIDADE%%' or descricao ilike 'PAGAMENTO%%') and categoria_id is distinct from %s", CRED, CRED)
if n:
    nota(f"Cetelem: {n} movimentos de mensalidade/pagamento passam a 'Créditos'")
n = run("update transacoes set categoria_id = %s where conta = 'cetelem' and descricao ilike 'ANULA%%' and categoria_id is distinct from %s", REEMB, REEMB)
if n:
    nota(f"Cetelem: {n} anulacoes passam a 'Reembolsos'")
if run("update transacoes set categoria_id = %s where id = 403 and descricao ilike 'CARTOES BKCF%%' and categoria_id is distinct from %s", CRED, CRED):
    nota("Bankinter: 'CARTOES BKCF - PAG. ANTECIPADO' -600 (03/01) passa a pagamento do cartao ('Créditos')")
n = run("""update transacoes set categoria_id = %s where conta in ('santander','bankinter') and categoria_id is distinct from %s
           and (descricao ilike 'PAG.CTA.CART%%' or descricao ilike 'CARTOES BK%%' or descricao ~* 'PAG SERVICOS.*20839-') and id <> 410""", CRED, CRED)
if n:
    nota(f"Contas a ordem: {n} pagamentos de cartoes passam a 'Créditos' (deixam de contar como despesa)")
if run("update transacoes set categoria_id = %s where id = 846 and valor = -110000 and categoria_id is distinct from %s", TI, TI):
    nota("Bankinter: transferencia de 1 100 € de 28/08 para o Santander passa a Transferencia Interna")


# ── 2. Linhas dos extractos em falta na BD ──
print("\n2. Linhas dos extractos em falta na BD")
extractos = rx.relevantes(cur, rx.todos_os_extractos())
imps = rows("select id, banco, nome_ficheiro, hash_ficheiro from importacoes where coalesce(tipo,'') <> 'xtb'")


def nfc(x):
    import unicodedata
    return unicodedata.normalize("NFC", x or "")


def importacao_de(conta, ficheiro):
    """Importacao a que pertence o ficheiro; um extracto nunca importado ganha uma importacao propria."""
    base = os.path.basename(ficheiro)
    nomes = [base]
    for e in extractos:
        if e["ficheiro"] == ficheiro:
            nomes += [os.path.basename(c) for c in e["copias"]]
    candidatos = {nfc(n) for n in nomes} | {nfc(re.sub(r"\.xls$", ".csv", n)) for n in nomes}
    m = next((i for i in imps if i["banco"] == conta and nfc(i["nome_ficheiro"]) in candidatos), None)
    if m:
        return m["id"]
    h = "reconciliacao:" + base
    m = next((i for i in imps if i["hash_ficheiro"] == h), None)
    if m:
        return m["id"]
    e = next(x for x in extractos if x["ficheiro"] == ficheiro)
    r = rows("""insert into importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, ficheiro_path, importada_em, periodo_inicio, periodo_fim)
                values (%s, 'ia', %s, 0, %s, null, now(), %s, %s) returning id""", base, conta, h, e["periodo"][0], e["periodo"][1])
    imps.append({"id": r[0]["id"], "banco": conta, "nome_ficheiro": base, "hash_ficheiro": h})
    nota(f"{conta}: extracto nunca importado '{base}' ({e['periodo'][0]} a {e['periodo'][1]}) registado como importacao {r[0]['id']}")
    return r[0]["id"]


run("alter table importacoes add column if not exists periodo_inicio date, add column if not exists periodo_fim date")
sem_categoria = []
rec = rx.reconciliar(cur, extractos)
for conta in ("santander", "bankinter", "trade_republic", "credito_santander", "cetelem", "bankinter_cc"):
    if conta not in rec:
        continue
    novas = 0
    for d, v, desc, f in rec[conta]["faltam"]:
        if v == 0:
            continue
        imp = importacao_de(conta, f)
        cat = categoria_para(conta, d, v, desc)
        r = rows("""insert into transacoes (data, descricao, valor, categoria_id, conta, importada, importacao_id, tipo)
                    values (%s, %s, %s, %s, %s, true, %s, 'normal') returning id""", d, desc, v, cat, conta, imp)
        emitir(r[0]["id"], d.isoformat(), desc, v, cat, conta, imp)
        novas += 1
        if cat is None:
            sem_categoria.append((conta, d, v, desc))
    if novas:
        nota(f"{conta}: inseridas {novas} linhas ({eur(sum(x[1] for x in rec[conta]['faltam']))})")
run("update importacoes i set num_transacoes = (select count(*) from transacoes t where t.importacao_id = i.id) where coalesce(i.tipo,'') <> 'xtb'")


# ── 3. Transferencias internas entre contas proprias ──
print("\n3. Emparelhamento de transferencias internas")
ti = rows("""select id, conta, data, valor::int valor from transacoes where categoria_id = %s and transferencia_par_id is null
             and conta in ('santander','bankinter','trade_republic') order by data, id""", TI)
livres, pares = {t["id"]: t for t in ti}, 0
for t in ti:
    if t["id"] not in livres or t["valor"] <= 0:
        continue
    cands = [s for s in livres.values() if s["valor"] == -t["valor"] and s["conta"] != t["conta"] and abs((s["data"] - t["data"]).days) <= 3]
    if not cands:
        continue
    s = min(cands, key=lambda x: abs((x["data"] - t["data"]).days))
    run("update transacoes set transferencia_par_id = %s, estado_transferencia = 'confirmada' where id = %s", s["id"], t["id"])
    run("update transacoes set transferencia_par_id = %s, estado_transferencia = 'confirmada' where id = %s", t["id"], s["id"])
    livres.pop(t["id"]); livres.pop(s["id"])
    pares += 1
run("update transacoes set estado_transferencia = 'confirmada' where categoria_id = %s and estado_transferencia is distinct from 'confirmada' and conta in ('santander','bankinter','trade_republic')", TI)
nota(f"{pares} pares novos de transferencias internas ({len(livres)} pernas sem par: o outro lado esta numa conta ou periodo sem extracto)")


# ── 4. Facturas dos cartoes a partir dos extractos ──
print("\n4. Facturas dos cartoes")
for conta in ("credito_santander", "cetelem"):
    lst = sorted([e for e in extractos if e["conta"] == conta and e.get("a_pagar") is not None], key=lambda e: e["periodo"][1])
    if not lst:
        continue
    run("delete from facturas_cartao where cartao = %s", conta)
    for k, e in enumerate(lst):
        ini, fim = e["periodo"]
        prox = lst[k + 1]["periodo"][1] if k + 1 < len(lst) else dt.date.today()
        pago = rows("""select coalesce(sum(valor), 0)::int s from transacoes where conta = %s and descricao ilike 'PAGAMENTO%%'
                       and valor > 0 and data > %s and data <= %s""", conta, fim, prox)[0]["s"]
        pago = min(pago, e["a_pagar"])
        estado = "paga" if e["a_pagar"] == 0 or pago >= e["a_pagar"] else ("parcialmente_paga" if pago > 0 else "fechada")
        fid = rows("""insert into facturas_cartao (cartao, data_fecho, data_debito, valor_centimos, valor_pago_centimos, estado, importacao_id, criada_em)
                      values (%s, %s, %s, %s, %s, %s, %s, now()) returning id""",
                   conta, fim, e.get("vencimento"), e["a_pagar"], pago, estado, importacao_de(conta, e["ficheiro"]))[0]["id"]
        run("update transacoes set factura_cartao_id = %s where conta = %s and valor < 0 and data > %s and data <= %s",
            fid, conta, ini - dt.timedelta(days=1) if k == 0 else lst[k - 1]["periodo"][1], fim)
        print(f"     {conta:18} fecho {fim} a pagar {eur(e['a_pagar']):>9} ate {e.get('vencimento')} | pago {eur(pago):>9} | {estado}")


# ── 5. Saldo do cartao Bankinter ──
print("\n5. Saldo do cartao Bankinter")
# 18/07: pagamento antecipado de 411,21 = compras de Junho e Julho ao centimo -> cartao a zero.
run("delete from snapshots_saldo where conta = 'bankinter_cc' and data = '2026-07-18' and origem = 'reconciliacao'")
run("insert into snapshots_saldo (conta, data, saldo_centimos, origem, importacao_id, criada_em) values ('bankinter_cc', '2026-07-18', 0, 'reconciliacao', null, now())")
r = rows("""select (select coalesce(sum(valor),0)::int from transacoes where conta='bankinter_cc' and data > '2026-07-18') uso,
                   (select coalesce(sum(-valor),0)::int from transacoes where conta='bankinter' and categoria_id = %s
                      and descricao ilike 'CARTOES BK%%' and data > '2026-07-18') pag""", CRED)[0]
saldo = r["uso"] + r["pag"]
run("update saldos_conta set saldo = %s, saldo_centimos = %s, data_extrato = '2026-07-18', atualizado_em = now() where conta = 'bankinter_cc'", saldo / 100, saldo)
nota(f"Cartao Bankinter: base 0,00 a 18/07 + compras - pagamentos desde entao = {eur(saldo)}")


# ── 6. Verificacao final ──
print("\n6. Verificacao final (extracto vs BD, por conta)")
for conta, r in rx.reconciliar(cur, extractos).items():
    print(f"   {conta:18} em falta na BD: {len(r['faltam']):3} | sem correspondencia no extracto: {len(r['sobram']):3}")
    for d, v, desc, f in r["faltam"]:
        print(f"        falta  {d} {eur(v):>10} {desc[:50]}")
    for b in r["sobram"]:
        print(f"        a mais {b['data']} {eur(b['valor']):>10} {b['descricao'][:50]} (id {b['id']})")
print("\n   saldos_conta:")
for r in rows("select conta, saldo_centimos, data_extrato from saldos_conta order by tipo, conta"):
    print(f"     {r['conta']:18} {eur(r['saldo_centimos']):>10}  {r['data_extrato']}")
if sem_categoria:
    print(f"\n   {len(sem_categoria)} linhas inseridas sem categoria (classificar na app):")
    for c, d, v, desc in sem_categoria:
        print(f"     {c:18} {d} {eur(v):>9} {desc[:55]}")

if APLICAR:
    con.commit()
    print("\nGRAVADO.")
else:
    con.rollback()
    print("\nENSAIO: nada foi gravado. Para gravar: python scripts/corrigir_reconciliacao_extratos.py --aplicar")
