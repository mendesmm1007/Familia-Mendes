"""Reconciliacao dos extractos bancarios com a BD e auditoria de duplicados (so leitura).

Le todos os extractos que existem no computador (PDF Santander/Cetelem/Trade Republic,
Excel Bankinter), identificados pelo CONTEUDO e nao pelo nome do ficheiro, e compara-os
linha a linha com as transaccoes da BD.

Uso:
  python scripts/reconciliar_extratos.py extractos      # so le os ficheiros e valida (sem BD)
  python scripts/reconciliar_extratos.py reconciliar    # extracto vs BD, por conta
  python scripts/reconciliar_extratos.py duplicados     # auditoria completa de duplicados

Le DATABASE_URL e PDF_PASSWORDS do .env na raiz do projecto.
"""
import io, os, re, sys, json, datetime as dt
from collections import Counter, defaultdict

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser("~")
PASTAS = [f"{HOME}/Downloads", f"{HOME}/Desktop/Movimentos FInanceiros", f"{HOME}/Documents", f"{HOME}/Desktop"]
# Arquivo dos extractos, com subpastas (as outras pastas sao lidas so no primeiro nivel).
PASTAS += [d for d, _, _ in sorted(os.walk(f"{HOME}/Documents/Pessoal/Financas"))]
CONTAS_CARTAO = {"credito_santander", "cetelem", "bankinter_cc"}


def env(chave):
    for l in open(os.path.join(RAIZ, ".env")):
        if l.startswith(chave + "="):
            return l.split("=", 1)[1].strip().strip('"\'')
    return ""


PWDS = [""] + [p.strip() for p in env("PDF_PASSWORDS").split(",") if p.strip()]


def cent(s):
    s = str(s).replace("€", "").replace(" ", "").replace("\xa0", "").strip()
    neg = s.startswith("-")
    s = s.lstrip("-+")
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")
    v = round(float(s) * 100)
    return -v if neg else v


def eur(c):
    return "—" if c is None else f"{c / 100:,.2f}".replace(",", " ").replace(".", ",")


# ── Leitura de ficheiros ──
def texto_pdf(path, paginas=None):
    b = open(path, "rb").read()
    i, j = b.find(b"%PDF"), b.rfind(b"%%EOF")  # alguns bancos embrulham o PDF (serializacao Java)
    b = b[i:j + 5] if i >= 0 else b
    import pdfplumber
    for pw in PWDS:
        try:
            with pdfplumber.open(io.BytesIO(b), password=pw) as pdf:
                pags = pdf.pages if paginas is None else pdf.pages[:paginas]
                return "\n".join(p.extract_text() or "" for p in pags).splitlines()
        except Exception:
            pass
    return None


MARCAS = ("Cartão de Crédito Black", "CARTAO DE CREDITO BLACK", "Conta Cartão", "Saldo Inicial EUR", "EXTRATO N", "TRADE REPUBLIC", "Checking Account")


def parece_extracto(path):
    """Filtro rapido: so a 1.a pagina e so ficheiros pequenos (os extractos tem < 3 MB)."""
    if os.path.getsize(path) > 3 * 1024 * 1024:
        return False
    L = texto_pdf(path, paginas=2)
    return bool(L) and any(m in "\n".join(L) for m in MARCAS)


def linhas_excel(path):
    """Linhas de um Excel: .xlsx (BPI), .xls antigo (OLE) ou .xls que e na verdade HTML (Bankinter)."""
    cab = open(path, "rb").read(8)
    if cab.startswith(b"PK"):
        import openpyxl
        ws = openpyxl.load_workbook(path, data_only=True, read_only=True).worksheets[0]
        return [list(r) for r in ws.iter_rows(values_only=True)]
    if cab.startswith(b"\xd0\xcf\x11\xe0"):
        import xlrd, xlrd.book, xlrd.sheet
        # os Excel do cartao Bankinter trazem texto UTF-16 invalido: substitui em vez de falhar
        for mod in (xlrd.book, xlrd.sheet):
            mod.unicode = lambda b, enc: b.decode(enc, "replace")
        sh = xlrd.open_workbook(path).sheet_by_index(0)
        return [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(sh.nrows)]
    import pandas as pd
    out = []
    html = open(path, "rb").read().decode("latin-1")
    for df in pd.read_html(io.StringIO(html), thousands=".", decimal=","):
        for row in df.itertuples(index=False):
            out.append([None if (isinstance(x, float) and x != x) else x for x in row])
    return out


def ano_para(dia, mes, ini, fim):
    for a in (fim.year, ini.year):
        try:
            d = dt.date(a, mes, dia)
        except ValueError:
            continue
        if ini - dt.timedelta(days=10) <= d <= fim + dt.timedelta(days=10):
            return d
    return dt.date(fim.year, mes, dia)


# ── Parsers: devolvem dict(conta, periodo, ini, fim, movs=[(data, centimos_no_sinal_da_BD, descricao)]) ──
def p_santander_debito(L):
    per = next(re.search(r"PER[IÍ]ODO DE (\d{4}-\d{2}-\d{2}) A (\d{4}-\d{2}-\d{2})", l) for l in L if re.search(r"PER[IÍ]ODO DE \d{4}", l))
    ini_p, fim_p = dt.date.fromisoformat(per.group(1)), dt.date.fromisoformat(per.group(2))
    s_ini = next(cent(re.search(r"Saldo Inicial EUR (-?[\d.]+,\d{2})", l).group(1)) for l in L if "Saldo Inicial EUR" in l)
    movs, saldos, s = [], [], s_ini
    for l in L:
        m = re.match(r"^(\d{2})-(\d{2}) (\d{2})-(\d{2}) (.+?) (-?[\d.]+,\d{2}) (-?[\d.]+,\d{2})$", l.strip())
        if m:
            movs.append((ano_para(int(m.group(1)), int(m.group(2)), ini_p, fim_p), cent(m.group(6)), m.group(5)))
            s = cent(m.group(7))
            saldos.append(s)
    f = next((cent(re.search(r"Saldo Contabil[ií]stico Final EUR (-?[\d.]+,\d{2})", l).group(1)) for l in L if re.search(r"Saldo Contabil[ií]stico Final EUR", l)), s)
    return dict(conta="santander", periodo=(ini_p, fim_p), ini=s_ini, fim=f, movs=movs, saldos=saldos)


def p_santander_credito(L):
    per = next(re.search(r"Per[ií]odo Extrato (\d{2})/(\d{2})/(\d{4}) - (\d{2})/(\d{2})/(\d{4})", l) for l in L if re.search(r"Per[ií]odo Extrato \d", l))
    ini_p = dt.date(int(per.group(3)), int(per.group(2)), int(per.group(1)))
    fim_p = dt.date(int(per.group(6)), int(per.group(5)), int(per.group(4)))
    r = next(re.search(r"Saldo Anterior (-?[\d.]+,\d{2}) € \+ D[ée]bitos ([\d.]+,\d{2}) € - Cr[ée]ditos ([\d.]+,\d{2}) € = Saldo em D[ií]vida (-?[\d.]+,\d{2})", l) for l in L if "Saldo Anterior" in l and "= Saldo em" in l)
    # Comissoes e imposto do selo de uma compra vem em linhas sem data por baixo dela
    # ("Com. Trans. Internacional 0,89 €", "I. S.(17.3.4) 4,00% 0,04 €"). A BD guarda-as
    # somadas a compra ou em linhas proprias: o movimento leva o total e, em alternativa,
    # as partes separadas (ver emparelhar).
    movs = []
    for l in L:
        t = l.strip()
        m = re.match(r"^(\d{2})/(\d{2}) (\d{2})/(\d{2}) (.+?) (-?[\d.]+,\d{2}) €$", t)
        if m:
            movs.append([ano_para(int(m.group(1)), int(m.group(2)), ini_p, fim_p), -cent(m.group(6)), m.group(5), None])
            continue
        f = re.match(r"^((?:Com\.|Comiss[aã]o|I\. ?S\.|IS \().*?) (-?[\d.]+,\d{2}) €$", t)
        if f and movs and cent(f.group(2)) != 0:
            pai = movs[-1]
            if pai[3] is None:
                pai[3] = [(pai[0], pai[1], pai[2])]
            pai[3].append((pai[0], -cent(f.group(2)), f"{pai[2]} - {f.group(1)}"))
            pai[1] -= cent(f.group(2))
    movs = [tuple(m) for m in movs]
    a_pagar = next((cent(re.search(r"Montante a Pagar (-?[\d.]+,\d{2})", l).group(1)) for l in L if "Montante a Pagar" in l), None)
    lim = next((re.search(r"Data Limite Pag\. (\d{2})/(\d{2})/(\d{4})", l) for l in L if "Data Limite Pag" in l), None)
    return dict(conta="credito_santander", periodo=(ini_p, fim_p), ini=-cent(r.group(1)), fim=-cent(r.group(4)), movs=movs,
                debitos=cent(r.group(2)), creditos=cent(r.group(3)),
                a_pagar=a_pagar, vencimento=dt.date(int(lim.group(3)), int(lim.group(2)), int(lim.group(1))) if lim else None)


def p_cetelem(L):
    """Sinal pelo tipo de movimento (o saldo impresso e reordenado pelo banco nos dias da
    mensalidade): compras negativas; pagamentos, anulacoes, cashback e apresentacao da
    mensalidade positivos; devolucao da mensalidade negativa."""
    per = next(re.search(r"(\d{2})/(\d{2})/(\d{4}) a (\d{2})/(\d{2})/(\d{4})", l) for l in L if "Extrato Atual" in l)
    periodo = (dt.date(int(per.group(3)), int(per.group(2)), int(per.group(1))), dt.date(int(per.group(6)), int(per.group(5)), int(per.group(4))))
    movs, s_ini = [], None
    for l in L:
        if l.strip().startswith("Valores Antecipados"):
            break
        m = re.match(r"^(\d{2})/(\d{2})/(?:20)?(\d{2}) \d{2}/\d{2}/(?:20\d{2}|\d{2}) ?(.+)$", l.strip())
        if not m:
            continue
        resto = m.group(4)
        partes = re.split(r"(?:\s-){3,}\s", resto)
        nums = re.findall(r"\d[\d.]*,\d{2}", partes[-1] if len(partes) > 1 else resto)
        if "FECHO EXTRATO ANTERIOR" in resto:
            s_ini = cent(nums[-1]) if nums else 0
            continue
        if not nums:
            continue
        desc = re.sub(r"\s+\d[\d.]*,\d{2}$", "", partes[0]).strip()
        valor = cent(nums[0])
        if valor == 0:
            continue
        credito = any(k in desc.upper() for k in ("PAGAMENTO", "APRESENTACAO", "ANULA", "CASHBACK"))
        movs.append((dt.date(2000 + int(m.group(3)), int(m.group(2)), int(m.group(1))), valor if credito else -valor, desc))
    ini = -(s_ini or 0)
    i = next((k for k, l in enumerate(L) if "Data de Pagamento" in l and "Total a Pagar" in l), None)
    pg = re.search(r"(\d{2})/(\d{2})/(\d{4}).*?(\d[\d.]*,\d{2}) €", L[i + 1]) if i is not None else None
    return dict(conta="cetelem", periodo=periodo, ini=ini, fim=ini + sum(x[1] for x in movs), movs=movs,
                a_pagar=cent(pg.group(4)) if pg else None,
                vencimento=dt.date(int(pg.group(3)), int(pg.group(2)), int(pg.group(1))) if pg else None)


def p_trade_republic(L):
    c = lambda x: round(float(x.replace(",", "")) * 100)
    m = next(re.search(r"Checking Account €([\d,]+\.\d{2}) €([\d,]+\.\d{2}) €([\d,]+\.\d{2}) €([\d,]+\.\d{2})", l) for l in L if l.startswith("Checking Account €"))
    per = next(re.search(r"DATE (\d{2} \w{3} \d{4}) - (\d{2} \w{3} \d{4})", l) for l in L if re.search(r"DATE \d{2} \w{3} \d{4}", l))
    pd_ = lambda s: dt.datetime.strptime(s, "%d %b %Y").date()
    ini_p, fim_p = pd_(per.group(1)), pd_(per.group(2))
    movs, prev, data, desc_ant = [], c(m.group(1)), None, ""
    for l in L[L.index(next(x for x in L if x.startswith("DATE TYPE"))) + 1:]:
        if l.startswith("BALANCE OVERVIEW"):
            break
        dm = re.match(r"^(\d{2}) (\w{3})\b ?(.*)$", l)
        if dm:
            try:
                data = dt.datetime.strptime(f"{dm.group(1)} {dm.group(2)} {fim_p.year}", "%d %b %Y").date()
                desc_ant = dm.group(3)
            except ValueError:
                pass
            continue
        val = re.findall(r"€([\d,]+\.\d{2})", l)
        if len(val) >= 2 and data:
            saldo = c(val[-1])
            movs.append((data, saldo - prev, (desc_ant + " " + l.split("€")[0]).strip()))
            prev = saldo
    return dict(conta="trade_republic", periodo=(ini_p, fim_p), ini=c(m.group(1)), fim=c(m.group(4)), movs=movs,
                entradas=c(m.group(2)), saidas=c(m.group(3)))


def p_trade_republic_pt(L):
    """Formato portugues da sucursal (desde Dez/2026): cada movimento ocupa 2-3 linhas, com o ano na ultima."""
    n = r"(-?\d{1,3}(?:[ .\u00a0\u202f]?\d{3})*,\d{2}) €"
    c = lambda x: int(re.sub(r"[^\d-]", "", x))
    meses = {m: i for i, m in enumerate("jan fev mar abr mai jun jul ago set out nov dez".split(), 1)}
    t = "\n".join(L)
    m = re.search(r"Conta corrente " + " ".join([n] * 4), t)
    per = re.search(r"DATA (\d{1,2}) (\w{3})\w*\.? (\d{4}) - (\d{1,2}) (\w{3})\w*\.? (\d{4})", t)
    dia = lambda i: dt.date(int(per.group(i + 2)), meses[per.group(i + 1).lower()], int(per.group(i)))
    corpo = t.split("\nTRANSAÇÕES\n", 1)[1].split("\nSÍNTESE DO BALANÇO", 1)[0]
    movs, prev = [], c(m.group(1))
    # cada bloco comeca numa linha "dd mmm."
    for b in re.split(r"\n(?=\d{1,2} (?:%s)\.)" % "|".join(meses), "\n" + corpo)[1:]:
        d = re.match(r"(\d{1,2}) (\w{3})\.", b)
        ano = re.search(r"(?:^\d{1,2} \w{3}\. |\n)(20\d{2})\b", b)
        saldo = c(re.search(n + r"\s*?(?:\n|$)", b).group(1))
        desc = re.sub(r"\s+", " ", re.sub(n, " ", b[d.end():].replace("\n" + ano.group(1), "\n", 1))).strip()
        movs.append((dt.date(int(ano.group(1)), meses[d.group(2)], int(d.group(1))), saldo - prev, re.sub(r"^Juros |\bTransferência (?=\()|^Transferência ", "", desc)))
        prev = saldo
    return dict(conta="trade_republic", periodo=(dia(1), dia(4)), ini=c(m.group(1)), fim=c(m.group(4)), movs=movs,
                entradas=c(m.group(2)), saidas=c(m.group(3)))


def p_bankinter(R):
    movs, saldos = [], []
    for r in R:
        if len(r) >= 7 and isinstance(r[0], str) and re.match(r"\d{2}-\d{2}-\d{4}$", r[0]) and isinstance(r[4], (int, float)):
            movs.append((dt.datetime.strptime(r[0], "%d-%m-%Y").date(), round(r[4] * 100), str(r[2])))
            saldos.append(round(r[6] * 100))
    if movs and movs[0][0] > movs[-1][0]:
        movs.reverse(); saldos.reverse()
    per = next(re.search(r"(\d{2}-\d{2}-\d{4}) a (\d{2}-\d{2}-\d{4})", str(r[0])) for r in R if r and re.search(r"per.odo: \d{2}-\d{2}-\d{4} a", str(r[0])))
    pd_ = lambda s: dt.datetime.strptime(s, "%d-%m-%Y").date()
    return dict(conta="bankinter", periodo=(pd_(per.group(1)), pd_(per.group(2))), ini=saldos[0] - movs[0][1], fim=saldos[-1], movs=movs, saldos=saldos)


def p_bpi(R):
    movs, saldos, contab, exportado = [], [], None, None
    for r in R:
        c0 = str(r[0]) if r and r[0] is not None else ""
        if re.match(r"Saldo . Ordem Contabil", c0):
            contab = cent(str(r[2]).replace("EUR", ""))
        if c0 == "Data/Hora":
            exportado = dt.datetime.strptime(str(r[2])[:10], "%d-%m-%Y").date()
        if len(r) >= 5 and re.match(r"\d{2}-\d{2}-\d{4}$", c0) and isinstance(r[3], (int, float)):
            movs.append((dt.datetime.strptime(c0, "%d-%m-%Y").date(), round(r[3] * 100), " ".join(str(r[2]).split())))
            saldos.append(round(r[4] * 100))
    if movs and movs[0][0] > movs[-1][0]:
        movs.reverse(); saldos.reverse()
    return dict(conta="bpi", periodo=(movs[0][0], exportado or movs[-1][0]), ini=saldos[0] - movs[0][1],
                fim=contab if contab is not None else saldos[-1], movs=movs, saldos=saldos)


def p_bankinter_cc(R):
    movs, total, per = [], None, None
    for r in R:
        c0 = r[0] if r else None
        if isinstance(c0, str) and c0.strip().startswith("Montante Total"):
            # ha um total para os movimentos processados e outro para os pendentes
            total = (total or 0) + cent(c0.split(":")[1])
        if isinstance(c0, str) and re.search(r"\d{2}-\d{2}-\d{4} a \d{2}-\d{2}-\d{4}", c0):
            x = re.search(r"(\d{2}-\d{2}-\d{4}) a (\d{2}-\d{2}-\d{4})", c0)
            per = tuple(dt.datetime.strptime(g, "%d-%m-%Y").date() for g in x.groups())
        if len(r) < 5 or r[4] is None:
            continue
        if isinstance(c0, (int, float)) and 40000 < c0 < 60000:
            d = dt.date(1899, 12, 30) + dt.timedelta(days=int(c0))
        elif isinstance(c0, str) and re.match(r"\d{2}-\d{2}-\d{4}$", c0):
            d = dt.datetime.strptime(c0, "%d-%m-%Y").date()
        else:
            continue
        try:
            v = round(float(r[4]) * 100) if isinstance(r[4], (int, float)) else cent(r[4])
        except ValueError:
            continue
        movs.append((d, -v, str(r[3])))
    if per is None and movs:
        per = (min(m[0] for m in movs), max(m[0] for m in movs))
    return dict(conta="bankinter_cc", periodo=per, ini=None, fim=None, movs=movs, total=total)


def ler_extracto(path):
    """Identifica o banco pelo conteudo e devolve o extracto lido (ou None)."""
    if path.lower().endswith(".pdf"):
        if not parece_extracto(path):
            return None
        L = texto_pdf(path)
        if not L:
            return None
        t = "\n".join(L[:80])
        if "Cartão de Crédito Black" in t or "CARTAO DE CREDITO BLACK" in t:
            return p_cetelem(L)
        if re.search(r"Per[ií]odo Extrato \d{2}/\d{2}/\d{4} - ", t) and "Conta Cartão" in t:
            return p_santander_credito(L)
        if re.search(r"PER[IÍ]ODO DE \d{4}-\d{2}-\d{2} A", t) and "Saldo Inicial EUR" in "\n".join(L):
            return p_santander_debito(L)
        if "TRADE REPUBLIC" in t and "Checking Account" in t:
            return p_trade_republic(L)
        if "TRADE REPUBLIC" in t and "RESUMO DO EXTRATO DE CONTA" in t:
            return p_trade_republic_pt(L)
        return None
    if path.lower().endswith((".xls", ".xlsx")):
        try:
            R = linhas_excel(path)
        except Exception:
            return None
        t = " ".join(str(r[0]) for r in R[:12] if r)
        if "BPI Net" in t and "EXTRACTO MOVIMENTOS" in t:
            return p_bpi(R)
        if "Conta à Ordem" in t or "Conta a Ordem" in t:
            return p_bankinter(R)
        if "Bankinter" in t and re.search(r"Cart.{0,3}Cr", t):  # o .xls HTML vem com acentos estragados
            return p_bankinter_cc(R)
    return None


CACHE = os.path.join(HOME, ".cache", "familia-mendes", "nao-extractos-2.json")  # subir o numero ao acrescentar um leitor, para rever os ficheiros ignorados


def todos_os_extractos():
    """Todos os extractos legiveis no computador, sem repetir o mesmo extracto com nomes diferentes.
    Os ficheiros que nao sao extractos ficam em cache (por tamanho e data) para as passagens seguintes."""
    try:
        nao = json.load(open(CACHE))
    except Exception:
        nao = {}
    vistos, out = {}, []
    for p in PASTAS:
        if not os.path.isdir(p):
            continue
        for nome in sorted(os.listdir(p)):
            f = os.path.join(p, nome)
            if not os.path.isfile(f) or nome.startswith("~$") or not nome.lower().endswith((".pdf", ".xls", ".xlsx")):
                continue
            assinatura = f"{os.path.getsize(f)}:{int(os.path.getmtime(f))}"
            if nao.get(f) == assinatura:
                continue
            try:
                e = ler_extracto(f)
            except Exception:
                e = None
            if not e or not e.get("movs"):
                nao[f] = assinatura
                continue
            chave = (e["conta"], e["periodo"], len(e["movs"]), sum(m[1] for m in e["movs"]))
            e["ficheiro"] = f
            if chave in vistos:
                vistos[chave]["copias"].append(f)
                continue
            e["copias"] = []
            vistos[chave] = e
            out.append(e)
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    json.dump(nao, open(CACHE, "w"))
    # extractos Bankinter que se sobrepoem (exportacoes com periodos diferentes) ficam todos;
    # a uniao por conta trata das linhas repetidas entre eles.
    return sorted(out, key=lambda e: (e["conta"], e["periodo"][0]))


def uniao_por_conta(extractos):
    """Movimentos de cada conta sem contar duas vezes os que aparecem em extractos sobrepostos."""
    por_conta = defaultdict(list)
    cobertura = defaultdict(list)
    for e in extractos:
        cobertura[e["conta"]].append(e["periodo"])
        lista = por_conta[e["conta"]]
        disponiveis = Counter((m[0], m[1]) for m in lista)
        for m in e["movs"]:
            k = (m[0], m[1])
            if disponiveis[k] > 0 and any(x[3] != e["ficheiro"] for x in lista if (x[0], x[1]) == k):
                disponiveis[k] -= 1
                continue
            lista.append((m[0], m[1], m[2], e["ficheiro"], m[3] if len(m) > 3 else None))
    return por_conta, cobertura


# ── BD ──
def ligar(readonly=True):
    import psycopg2, psycopg2.extras
    url = re.sub(r"^postgresql\+\w+://", "postgresql://", env("DATABASE_URL"))
    con = psycopg2.connect(url, connect_timeout=15)
    if readonly:
        con.set_session(readonly=True)
    return con, con.cursor(cursor_factory=psycopg2.extras.RealDictCursor)


def emparelhar(ext, bd, tol=5):
    """1-para-1 por valor e data (+-tol dias). Devolve (indices BD usados, linhas do extracto sem par).
    Uma linha com partes alternativas (compra + comissoes) emparelha pelo total ou, se a BD
    as guardou separadas, parte a parte."""
    usados, faltam = {}, []

    def procura(d, v):
        best = None
        for i, b in enumerate(bd):
            if i in usados or b["valor"] != v:
                continue
            dd = abs((b["data"] - d).days)
            if dd <= tol and (best is None or dd < best[1]):
                best = (i, dd)
        return best

    # 1.a passagem: so datas exactas, para que compras repetidas do mesmo valor (ex.: capsulas
    # de 0,42) nao fiquem trocadas entre dias quando cada uma tem o seu par exacto.
    restantes = []
    for x in sorted(ext, key=lambda x: (x[0], x[1])):
        d, v, desc, f = x[:4]
        i = next((i for i, b in enumerate(bd) if i not in usados and b["valor"] == v and b["data"] == d), None)
        if i is not None:
            usados[i] = (d, v, desc, f)
        else:
            restantes.append(x)
    for x in restantes:
        d, v, desc, f = x[:4]
        partes = x[4] if len(x) > 4 else None
        best = procura(d, v)
        if best:
            usados[best[0]] = (d, v, desc, f)
            continue
        if partes:
            achadas = [procura(pd_, pv) for pd_, pv, _ in partes]
            if achadas[0]:  # a compra existe sozinha: as comissoes sao linhas proprias
                for (pd_, pv, pdesc), a in zip(partes, achadas):
                    a = procura(pd_, pv)
                    if a:
                        usados[a[0]] = (pd_, pv, pdesc, f)
                    else:
                        faltam.append((pd_, pv, pdesc, f))
                continue
        faltam.append((d, v, desc, f))
    return usados, faltam


def relevantes(cur, extractos):
    """So extractos que tocam o periodo com dados na app (exclui, p.ex., extractos de 2024)."""
    cur.execute("select conta, min(data) as d from transacoes group by conta")
    inicio = {r["conta"]: r["d"] for r in cur.fetchall()}
    return [e for e in extractos if e["conta"] in inicio and e["periodo"][1] >= inicio[e["conta"]]]


def reconciliar(cur, extractos):
    extractos = relevantes(cur, extractos)
    por_conta, cobertura = uniao_por_conta(extractos)
    res = {}
    for conta, movs in por_conta.items():
        cur.execute("select id, data, valor::int as valor, descricao, importacao_id, categoria_id from transacoes where conta = %s order by data, id", (conta,))
        # alguns movimentos tem data uns dias fora do periodo impresso (ex.: cashback no dia
        # seguinte ao fecho): entram no emparelhamento, mas so se reportam como "a mais" os
        # que estao dentro de um periodo com extracto
        folga = dt.timedelta(days=5)
        bd = [r for r in cur.fetchall() if any(a - folga <= r["data"] <= b + folga for a, b in cobertura[conta])]
        usados, faltam = emparelhar(movs, bd)
        dentro = lambda r: any(a <= r["data"] <= b for a, b in cobertura[conta])
        res[conta] = dict(faltam=faltam, sobram=[bd[i] for i in range(len(bd)) if i not in usados and dentro(bd[i])], bd=bd, usados=usados, cobertura=cobertura[conta])
    return res


# ── Auditoria de duplicados ──
def tokens(d):
    import unicodedata
    d = unicodedata.normalize("NFD", d or "").encode("ascii", "ignore").decode().upper()
    return {t for t in re.split(r"[^A-Z0-9]+", d) if len(t) >= 3 and re.search(r"[A-Z]", t)}


def semelhanca(a, b):
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 1.0 if (a or "").strip().upper() == (b or "").strip().upper() else 0.0
    return len(ta & tb) / len(ta | tb)


def auditoria_duplicados(cur, extractos):
    rec = reconciliar(cur, extractos)
    cur.execute("select id, nome from categorias")
    cats = {r["id"]: r["nome"] for r in cur.fetchall()}
    cur.execute("select id, conta, data, valor::int as valor, descricao, importacao_id, categoria_id, transferencia_par_id from transacoes order by conta, data, id")
    todas = cur.fetchall()
    cur.execute("select id, nome_ficheiro from importacoes")
    nome_imp = {r["id"]: r["nome_ficheiro"] for r in cur.fetchall()}
    coberto = lambda t: t["conta"] in rec and any(a <= t["data"] <= b for a, b in rec[t["conta"]]["cobertura"])
    achados = []

    print("\n═══ 1. Contra os extractos: linhas da BD que nao correspondem a nenhuma linha do extracto ═══")
    print("     (uma linha repetida na BD aparece aqui: o extracto so justifica uma)")
    for conta, r in rec.items():
        print(f"\n  {conta}: {len(r['bd'])} transaccoes em periodos com extracto | {len(r['sobram'])} sem correspondencia | {len(r['faltam'])} linhas do extracto em falta")
        for t in r["sobram"]:
            gemeo = next((b for i, b in enumerate(r["bd"]) if i in r["usados"] and b["id"] != t["id"] and b["valor"] == t["valor"]
                          and abs((b["data"] - t["data"]).days) <= 3 and semelhanca(b["descricao"], t["descricao"]) >= 0.5), None)
            tipo = f"DUPLICADO de {gemeo['id']}" if gemeo else "nao consta do extracto"
            print(f"     {t['data']} {eur(t['valor']):>10}  {t['descricao'][:48]:48} id {t['id']:<5} imp {t['importacao_id']}  -> {tipo}")
            achados.append(("extracto", conta, t["id"], tipo))
        for d, v, desc, f in r["faltam"]:
            print(f"     em falta na BD: {d} {eur(v):>10}  {desc[:48]}  ({os.path.basename(f)})")

    print("\n═══ 2. Periodos SEM extracto no computador: linhas repetidas dentro da mesma conta ═══")
    sem = [t for t in todas if not coberto(t)]
    grupos = defaultdict(list)
    for t in sem:
        grupos[(t["conta"], t["valor"])].append(t)
    n2 = 0
    for (conta, v), g in grupos.items():
        g.sort(key=lambda x: x["data"])
        for i in range(len(g)):
            for j in range(i + 1, len(g)):
                a, b = g[i], g[j]
                if (b["data"] - a["data"]).days > 3:
                    break
                s = semelhanca(a["descricao"], b["descricao"])
                if s >= 0.5:
                    mesma_imp = a["importacao_id"] == b["importacao_id"]
                    print(f"     {conta:18} {a['data']} / {b['data']} {eur(v):>9}  {a['descricao'][:34]:34} ids {a['id']}/{b['id']}  "
                          f"{'mesma importacao (pode ser compra repetida real)' if mesma_imp else 'IMPORTACOES DIFERENTES: ' + str(a['importacao_id']) + '/' + str(b['importacao_id'])}")
                    achados.append(("sem_extracto", conta, b["id"], "possivel duplicado"))
                    n2 += 1
    if not n2:
        print("     nenhum")
    print(f"     ({len(sem)} transaccoes fora dos periodos com extracto: " +
          ", ".join(f"{c} {n}" for c, n in Counter(t['conta'] for t in sem).most_common()) + ")")

    print("\n═══ 3. Entre contas diferentes: a mesma despesa registada em duas contas ═══")
    excl = {k for k, v in cats.items() if v in ("Transferências Internas", "Créditos")}
    cand = [t for t in todas if t["categoria_id"] not in excl and t["transferencia_par_id"] is None]
    porv = defaultdict(list)
    for t in cand:
        porv[t["valor"]].append(t)
    n3 = 0
    for v, g in porv.items():
        if abs(v) < 500:  # abaixo de 5 € ha demasiadas coincidencias (cafes, portagens)
            continue
        for i in range(len(g)):
            for j in range(i + 1, len(g)):
                a, b = g[i], g[j]
                if a["conta"] == b["conta"] or abs((a["data"] - b["data"]).days) > 2:
                    continue
                if semelhanca(a["descricao"], b["descricao"]) >= 0.4:
                    print(f"     {a['conta']}/{b['conta']} {a['data']} {eur(v):>9}  {a['descricao'][:30]} | {b['descricao'][:30]}  ids {a['id']}/{b['id']}")
                    achados.append(("entre_contas", a["conta"], b["id"], "possivel duplicado"))
                    n3 += 1
    if not n3:
        print("     nenhum")

    print("\n═══ 4. Transaccoes manuais (sem importacao) iguais a uma importada ═══")
    manuais = [t for t in todas if t["importacao_id"] is None]
    n4 = 0
    for m in manuais:
        for t in todas:
            if t["id"] != m["id"] and t["importacao_id"] is not None and t["conta"] == m["conta"] and t["valor"] == m["valor"] and abs((t["data"] - m["data"]).days) <= 3:
                print(f"     manual id {m['id']} {m['data']} {eur(m['valor'])} {m['descricao'][:35]}  ~ importada id {t['id']} {t['data']} {t['descricao'][:35]}")
                achados.append(("manual", m["conta"], m["id"], "possivel duplicado"))
                n4 += 1
    print(f"     {len(manuais)} transaccoes manuais; {n4} com gemea importada" if manuais else "     nenhuma transaccao manual")

    print("\n═══ 5. XTB (investimentos) ═══")
    cur.execute("""select a.ticker, ti.data, ti.tipo, ti.quantidade, ti.preco_unitario, count(*) n, array_agg(ti.id) ids
                   from transacoes_investimento ti join ativos a on a.id = ti.ativo_id
                   group by 1,2,3,4,5 having count(*) > 1 order by 2""")
    rep = cur.fetchall()
    for r in rep:
        print(f"     {r['ticker']:9} {r['data']} {r['tipo']:9} qtd {r['quantidade']} @ {r['preco_unitario']}  x{r['n']}  ids {r['ids']}")
        achados.append(("xtb", r["ticker"], r["ids"], "repetido"))
    cur.execute("select notas, count(*) n from transacoes_investimento where notas like 'xtb:%%:pos:%%' group by 1 having count(*) > 1")
    for r in cur.fetchall():
        print(f"     posicao repetida {r['notas']} x{r['n']}")
        achados.append(("xtb", r["notas"], None, "posicao repetida"))
    cur.execute("select to_regclass('movimentos_corretora') is not null as existe")
    if cur.fetchone()["existe"]:
        cur.execute("""select data, tipo, valor, moeda, count(*) n, array_agg(id_externo) ids from movimentos_corretora
                       group by 1,2,3,4 having count(*) > 1""")
        for r in cur.fetchall():
            print(f"     caixa {r['data']} {r['tipo']} {r['valor']} {r['moeda']} x{r['n']} (ids XTB distintos {r['ids']}: operacoes diferentes, nao duplicado)")
    if not rep:
        print("     sem compras/vendas/dividendos repetidos")

    print("\n═══ 6. Ficheiros em disco que sao o mesmo extracto ═══")
    for e in extractos:
        if e["copias"]:
            print(f"     {e['conta']:18} {e['periodo'][0]} a {e['periodo'][1]}: {os.path.basename(e['ficheiro'])} = " + ", ".join(os.path.basename(c) for c in e["copias"]))
    print("     (a importacao recusa automaticamente um segundo ficheiro do mesmo extracto)")
    return achados


def cmd_extractos():
    ex = todos_os_extractos()
    for e in ex:
        fecha = ""
        if e.get("ini") is not None and e.get("fim") is not None:
            dif = e["ini"] + sum(m[1] for m in e["movs"]) - e["fim"]
            fecha = "fecha" if dif == 0 else f"NAO FECHA (dif {eur(dif)})"
        print(f"{e['conta']:18} {e['periodo'][0]} a {e['periodo'][1]} | {len(e['movs']):3} mov | saldo {eur(e.get('ini'))} -> {eur(e.get('fim'))} | {fecha:22} | {os.path.basename(e['ficheiro'])}"
              + (f"  (+{len(e['copias'])} copia(s))" if e["copias"] else ""))
    return ex


# ── Validacao em 3 metodos ──
#  A: leitura deterministica deste ficheiro (parsers acima);
#  B: o motor de importacao da app (scripts/validar_importacao.ts -> interpretarExtracto);
#  C: contas do proprio extracto (fecho, saldo linha a linha, totais do resumo, continuidade).
def verificar_c(e, anterior):
    """Lista de falhas contabilisticas do extracto (vazia = tudo bate)."""
    falhas = []
    soma = sum(m[1] for m in e["movs"])
    if e.get("ini") is not None and e.get("fim") is not None and e["ini"] + soma != e["fim"]:
        falhas.append(f"saldo inicial + movimentos != saldo final (dif {eur(e['ini'] + soma - e['fim'])})")
    if e.get("saldos"):
        s = e["ini"]
        for (d, v, desc), sl in zip(e["movs"], e["saldos"]):
            s += v
            if s != sl:
                falhas.append(f"saldo corrente quebra em {d} {desc[:30]} ({eur(s)} vs {eur(sl)})")
                break
    if e.get("debitos") is not None:
        deb = -sum(m[1] for m in e["movs"] if m[1] < 0); cre = sum(m[1] for m in e["movs"] if m[1] > 0)
        if deb != e["debitos"] or cre != e["creditos"]:
            falhas.append(f"resumo: debitos {eur(deb)} vs {eur(e['debitos'])}, creditos {eur(cre)} vs {eur(e['creditos'])}")
    if e.get("entradas") is not None:
        ent = sum(m[1] for m in e["movs"] if m[1] > 0); sai = -sum(m[1] for m in e["movs"] if m[1] < 0)
        if ent != e["entradas"] or sai != e["saidas"]:
            falhas.append(f"resumo: entradas {eur(ent)} vs {eur(e['entradas'])}, saidas {eur(sai)} vs {eur(e['saidas'])}")
    if e.get("total") is not None and -soma != e["total"]:
        falhas.append(f"montante total {eur(-soma)} vs {eur(e['total'])}")
    if anterior and anterior.get("fim") is not None and e.get("ini") is not None and anterior["periodo"][1] <= e["periodo"][0] \
            and (e["periodo"][0] - anterior["periodo"][1]).days <= 3 and anterior["fim"] != e["ini"]:
        falhas.append(f"continuidade: o extracto anterior fecha em {eur(anterior['fim'])}, este abre em {eur(e['ini'])}")
    return falhas


def comparar_b(a_movs, b):
    """Diferencas entre o que a app leu (B) e a leitura deterministica (A)."""
    bm = []
    for t in b.get("transacoes", []):
        try:
            bm.append({"data": dt.date.fromisoformat(t["data"]), "valor": round(float(t["valor"]) * 100), "descricao": t["descricao"]})
        except Exception:
            bm.append({"data": None, "valor": None, "descricao": str(t)})
    ext = [(d, v, desc, "") + ((m[3],) if len(m) > 3 and m[3] else ()) for m in a_movs for d, v, desc in [m[:3]]]
    bd = [x for x in bm if x["data"]]
    usados, faltam = emparelhar(ext, bd, tol=3)
    sobram = [bd[i] for i in range(len(bd)) if i not in usados]
    problemas = []
    for d, v, desc, _ in list(faltam):
        oposto = next((x for x in sobram if x["valor"] == -v and abs((x["data"] - d).days) <= 3), None)
        if oposto:
            problemas.append(f"sinal trocado: {d} {eur(v)} {desc[:35]} (app leu {eur(oposto['valor'])})")
            sobram.remove(oposto); continue
        data_errada = next((x for x in sobram if x["valor"] == v and semelhanca(x["descricao"], desc) >= 0.4), None)
        if data_errada:
            problemas.append(f"data errada: {d} {eur(v)} {desc[:35]} (app leu {data_errada['data']})")
            sobram.remove(data_errada); continue
        valor_errado = next((x for x in sobram if abs((x["data"] - d).days) <= 1 and semelhanca(x["descricao"], desc) >= 0.6), None)
        if valor_errado:
            problemas.append(f"valor errado: {d} {desc[:35]} extracto {eur(v)}, app leu {eur(valor_errado['valor'])}")
            sobram.remove(valor_errado); continue
        problemas.append(f"em falta na app: {d} {eur(v)} {desc[:40]}")
    for x in sobram:
        problemas.append(f"inventada pela app: {x['data']} {eur(x['valor'])} {x['descricao'][:40]}")
    return problemas


def cmd_validar(ex, cur, ficheiro_b):
    """Devolve True se A, B e C batem em todos os extractos. Sem BD (cur=None) usa a lista
    de extractos do ficheiro B e salta a comparacao com a BD."""
    b_res = {r["ficheiro"]: r for r in json.load(open(ficheiro_b))}
    if cur is None:
        rec = {}
        ex = [e for e in ex if e["ficheiro"] in b_res]
    else:
        rec = reconciliar(cur, ex)
        ex = relevantes(cur, ex)
    print("\n" + "═" * 100)
    print("VALIDACAO EM 3 METODOS  (A = leitura deterministica | B = motor de importacao da app | C = contas do extracto)")
    print("═" * 100)
    resumo = Counter()
    ant = {}
    for e in ex:
        c_falhas = verificar_c(e, ant.get(e["conta"]))
        ant[e["conta"]] = e
        b = b_res.get(e["ficheiro"])
        if b is None:
            b_txt, b_prob = "nao corrido", []
        elif b.get("erro"):
            b_txt, b_prob = "ERRO", [b["erro"]]
        else:
            b_prob = comparar_b(e["movs"], b) + [f"a app recusaria: {x}" for x in b.get("falhas", [])]
            if b.get("saldo_inicial") is not None and b.get("saldo_final") is not None:
                sb = sum(round(float(t["valor"]) * 100) for t in b["transacoes"])
                si, sf = round(b["saldo_inicial"] * 100), round(b["saldo_final"] * 100)
                if si + sb != sf:
                    b_prob.append(f"a reconciliacao da app falharia: {eur(si)} + {eur(sb)} != {eur(sf)}")
                if e.get("fim") is not None and sf != e["fim"]:
                    b_prob.append(f"saldo final lido pela app {eur(sf)} vs extracto {eur(e['fim'])}")
            b_txt = ("OK" if not b_prob else f"{len(b_prob)} problema(s)") + (f" [{b.get('leitor')}]" if b.get("leitor") else "")
        bd_ok = None if cur is None else (not rec.get(e["conta"], {}).get("faltam") and not rec.get(e["conta"], {}).get("sobram"))
        resumo["A"] += 1; resumo["C ok"] += not c_falhas; resumo["B ok"] += b_txt.startswith("OK"); resumo["B corrido"] += b is not None
        print(f"\n{e['conta']:18} {e['periodo'][0]} a {e['periodo'][1]}  {os.path.basename(e['ficheiro'])}")
        print(f"   A: {len(e['movs'])} movimentos, {eur(sum(m[1] for m in e['movs']))}"
              f" | C: {'OK' if not c_falhas else 'FALHA'} | B (app): {b_txt}" + (f", {len(b['transacoes'])} mov" if b and not b.get('erro') else "")
              + ("" if bd_ok is None else f" | BD: {'bate' if bd_ok else 've reconciliar'}"))
        for f in c_falhas:
            print(f"      C ✗ {f}")
        for f in b_prob[:25]:
            print(f"      B ✗ {f}")
        if len(b_prob) > 25:
            print(f"      B ✗ ... mais {len(b_prob) - 25}")
    print(f"\nResumo: {resumo['A']} extractos | C (contas do extracto) OK em {resumo['C ok']} | "
          f"B (app) OK em {resumo['B ok']} de {resumo['B corrido']} corridos")
    return resumo["C ok"] == resumo["A"] and resumo["B ok"] == resumo["A"]


if __name__ == "__main__":
    modo = sys.argv[1] if len(sys.argv) > 1 else "extractos"
    ex = cmd_extractos()
    if modo == "extractos":
        sys.exit(0)
    if modo == "validar" and "--sem-bd" in sys.argv:
        sys.exit(0 if cmd_validar(ex, None, sys.argv[2]) else 1)
    con, cur = ligar()
    if modo == "reconciliar":
        for conta, r in reconciliar(cur, ex).items():
            print(f"\n{conta}: {len(r['faltam'])} em falta na BD | {len(r['sobram'])} a mais na BD")
            for d, v, desc, f in r["faltam"]:
                print(f"   falta  {d} {eur(v):>10}  {desc[:55]}")
            for t in r["sobram"]:
                print(f"   a mais {t['data']} {eur(t['valor']):>10}  {t['descricao'][:55]} (id {t['id']})")
    elif modo == "lista":
        destino = sys.argv[2]
        json.dump([{"ficheiro": e["ficheiro"], "conta": e["conta"]} for e in relevantes(cur, ex)], open(destino, "w"), ensure_ascii=False, indent=1)
        print(f"{len(relevantes(cur, ex))} extractos -> {destino}")
    elif modo == "validar":
        sys.exit(0 if cmd_validar(ex, cur, sys.argv[2]) else 1)
    elif modo == "duplicados":
        a = auditoria_duplicados(cur, ex)
        print(f"\nTotal de achados: {len(a)}")
