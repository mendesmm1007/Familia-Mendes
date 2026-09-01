import pandas as pd
import io
import re


def _sanitizar_pdf(conteudo):
    """Alguns bancos exportam o PDF embrulhado num cabecalho de serializacao
    Java (magic ac ed 00 05 ... [B ...): o ficheiro nao comeca em %PDF e os
    leitores rigorosos (incl. API Anthropic) rejeitam-no. Corta tudo antes do
    %PDF e apara o que vier depois do ultimo %%EOF. No-op se ja for PDF limpo.
    """
    if not conteudo or conteudo[:4] == b'%PDF':
        return conteudo
    i = conteudo.find(b'%PDF', 0, 4096)
    if i <= 0:
        return conteudo
    fim = conteudo.rfind(b'%%EOF')
    fim = fim + 5 if fim >= i else len(conteudo)
    return conteudo[i:fim]


def _parse_valor_pt(val):
    """Parse de valor monetário português.
    Aceita: 1.234,56 (PT) / 1,234.56 (EN) / 85.30 / 85,30 / 1234.56
    """
    if isinstance(val, (int, float)):
        return float(val)

    s = str(val).strip()
    if not s:
        return 0.0

    # Remover espaços e símbolo de moeda
    s = re.sub(r'[€$\s]', '', s)

    # Detectar formato: se tem vírgula E ponto, precisamos decidir qual é decimal
    has_comma = ',' in s
    has_dot = '.' in s

    if has_comma and has_dot:
        # "1.234,56" (PT) ou "1,234.56" (EN)
        last_comma = s.rfind(',')
        last_dot = s.rfind('.')
        if last_comma > last_dot:
            # PT: 1.234,56 → vírgula é decimal
            s = s.replace('.', '').replace(',', '.')
        else:
            # EN: 1,234.56 → ponto é decimal
            s = s.replace(',', '')
    elif has_comma and not has_dot:
        # "85,30" ou "1234,56" → vírgula é decimal
        s = s.replace(',', '.')
    # Se só tem ponto: "85.30" ou "1234.56" → ponto é decimal (não tocar)

    return float(s)


def parse_extrato(ficheiro, banco=None):
    """Parse de extrato bancário. Retorna dict com 'linhas', 'saldo_final',
    'data_extrato', 'banco_detectado' e 'iban_detectado'.

    A conta é detectada a partir do conteúdo (PDF/CSV/Excel). O argumento
    `banco` é apenas um hint usado quando a detecção não identifica nada.
    """
    conteudo = _sanitizar_pdf(ficheiro.read())
    filename = getattr(ficheiro, 'filename', '') or ''
    is_pdf = filename.lower().endswith('.pdf') or conteudo[:4] == b'%PDF'

    deteccao = detectar_banco(conteudo, filename)
    banco_final = deteccao['banco'] or banco or 'santander'

    resultado = None

    if is_pdf:
        if banco_final == 'credito_santander':
            resultado = _parse_santander_cc_pdf(conteudo)
        elif banco_final == 'santander':
            resultado = _parse_santander_pdf(conteudo)
        elif banco_final == 'cetelem':
            resultado = _parse_cetelem_pdf(conteudo)
        elif banco_final == 'trade_republic':
            resultado = _parse_trade_republic_pdf(conteudo)
        else:
            resultado = _parse_extrato_pdf(conteudo, banco_final)
    else:
        if banco_final in ('santander', 'credito_santander'):
            resultado = _parse_santander(conteudo, filename)
        elif banco_final in ('bankinter', 'bankinter_cc'):
            resultado = _parse_bankinter(conteudo, filename)
        elif banco_final == 'cetelem':
            resultado = _parse_cetelem(conteudo, filename)
        elif banco_final == 'trade_republic':
            raise ValueError('Trade Republic: importa o PDF do extrato.')
        else:
            raise ValueError(f'Banco não suportado: {banco_final}')

    # Normalizar resultado: pode ser lista (parsers antigos) ou dict (parsers novos)
    if isinstance(resultado, list):
        resultado = {'linhas': resultado, 'saldo_final': None, 'data_extrato': None}
    resultado['banco_detectado'] = deteccao['banco']
    resultado['iban_detectado'] = deteccao['iban']
    return resultado


# Passwords para PDFs protegidos — carregadas do .env
def _get_pdf_passwords():
    try:
        from app.config import Config
        return Config.PDF_PASSWORDS or []
    except Exception:
        return []


# Código de banco no IBAN português (PT50 + 4 dígitos de banco)
IBAN_BANCO_PT = {
    '0018': 'santander',   # Santander Totta
    '0019': 'santander',   # Santander Totta
    '0269': 'bankinter',   # Bankinter PT
}


def _sem_acentos(s):
    import unicodedata
    nfkd = unicodedata.normalize('NFKD', s or '')
    return ''.join(c for c in nfkd if not unicodedata.combining(c)).lower()


def _abrir_pdf_para_deteccao(conteudo):
    """Abre o PDF tentando sem password e com as passwords conhecidas
    (inclui a do Cetelem). Retorna o objecto pdfplumber ou None."""
    import pdfplumber
    tentativas = [None] + list(_get_pdf_passwords() or []) + ['19966960']
    for pw in tentativas:
        try:
            if pw is None:
                return pdfplumber.open(io.BytesIO(conteudo))
            return pdfplumber.open(io.BytesIO(conteudo), password=pw)
        except Exception:
            continue
    return None


def _texto_para_deteccao(conteudo, filename):
    """Extrai um blob de texto representativo do ficheiro para detecção de banco.
    Suporta PDF (primeiras páginas), Excel (primeiras linhas) e CSV/texto."""
    fn = (filename or '').lower()
    is_pdf = fn.endswith('.pdf') or conteudo[:4] == b'%PDF'

    if is_pdf:
        pdf = _abrir_pdf_para_deteccao(conteudo)
        if not pdf:
            return ''
        try:
            return '\n'.join((pdf.pages[i].extract_text() or '')
                             for i in range(min(2, len(pdf.pages))))
        finally:
            pdf.close()

    is_xls = fn.endswith('.xls') or fn.endswith('.xlsx') \
        or conteudo[:4] == b'PK\x03\x04' or conteudo[:4] == b'\xd0\xcf\x11\xe0'
    if is_xls:
        try:
            df_raw = pd.read_excel(io.BytesIO(conteudo), header=None, nrows=25)
            return '\n'.join(
                ' '.join('' if pd.isna(v) else str(v) for v in row)
                for _, row in df_raw.iterrows()
            )
        except Exception:
            pass

    try:
        enc = _detect_encoding(conteudo)
        return conteudo[:8000].decode(enc, errors='replace')
    except Exception:
        return ''


def detectar_banco(conteudo, filename=''):
    """Detecta a conta a que um extrato corresponde, a partir do conteúdo.
    Funciona para PDF, CSV e Excel.

    Camadas (por ordem de confiança): nome do banco no conteúdo/ficheiro →
    IBAN (código de banco) → assinatura de colunas (CSV Santander à ordem).

    Retorna dict {'banco': <chave|None>, 'iban': <str|None>}.
    """
    texto = (filename or '') + '\n' + _texto_para_deteccao(conteudo, filename)
    low = _sem_acentos(texto)

    # IBAN português: PT50 + 21 dígitos (pode vir com espaços)
    iban = None
    m = re.search(r'pt50[\s]?((?:\d[\s]?){21})', low)
    if m:
        iban = 'PT50' + re.sub(r'\D', '', m.group(1))[:21]

    # Indicadores de que é cartão de crédito (não conta à ordem)
    indic_cartao = any(k in low for k in [
        'cartao de credito', 'cartao credito', 'conta cartao', 'saldo em divida',
        'data factura', 'data fatura', 'data de processamento', 'data processamento',
    ])
    # O extrato consolidado da conta à ordem inclui uma secção de "situação
    # patrimonial" que referencia o cartão de crédito (ex: "cartão de crédito
    # Santand -82,66") — isso não faz deste um extrato de cartão.
    if 'extrato consolidado' in low:
        indic_cartao = False

    banco = None
    if 'trade republic' in low or 'traderepublic' in low:
        banco = 'trade_republic'
    elif 'cetelem' in low or 'credito black' in low:
        banco = 'cetelem'
    elif 'santander' in low:
        banco = 'credito_santander' if indic_cartao else 'santander'
    elif 'bankinter' in low:
        banco = 'bankinter_cc' if indic_cartao else 'bankinter'
    elif iban:
        banco = IBAN_BANCO_PT.get(iban[4:8])
    elif 'debito' in low and 'credito' in low and 'saldo' in low:
        # Assinatura típica do CSV Santander à ordem (colunas Débito/Crédito/Saldo)
        banco = 'santander'

    return {'banco': banco, 'iban': iban}


# ── Auto-categorização por descrição ──────────────────

# Mapeamento: palavras-chave na descrição → nome da categoria
CATEGORIAS_AUTO = [
    # Supermercado
    (['continente', 'pingo doce', 'lidl', 'aldi', 'mercadona', 'minipreço',
      'intermarche', 'auchan', 'jumbo', 'coviran', 'froiz', 'supermercado',
      'nespresso', 'maria luisa venda', 'well s arrabida', 'well\'s'],
     'Supermercado'),
    # Restaurantes / Cafés
    (['restaurante', 'rest.', 'cafetaria', 'mcdonald', 'mcdonalds', 'mcd ', 'burger king', 'pizza',
      'pizza hut', 'sushi', 'padaria', 'pastelaria', 'churrasco', 'starbucks', 'multichurrasco',
      'telepizza', 'uber eats', 'glovo', 'bolt food', 'partenope', 'boscoporto',
      'sogenave vendig', 'areias da telha', 'margem do atlantico', 'esplendor aliciante',
      'camelia brunch', 'paniprogresso', 'pans & company', 'pans company',
      'o mestre ermes', 'douro rio'],
     'Restaurantes'),
    # Combustível
    (['galp', 'repsol', 'bp ', 'cepsa', 'gasoleo', 'combusti', 'shell', 'prio ',
      'e.s. ', 'e.s.canidelo', 'e1371', 'estacao servico', 'auchan energy',
      'bp vng', 'bp '],
     'Combustível'),
    # Transportes
    (['cp cp', 'metro ', 'uber ', 'bolt ', 'bolt.eu', 'taxi', 'fertagus',
      'vimeca', 'carris', 'stcp', 'autoestrada', 'audasa', 'via verde',
      'a3 s pedro', 'soltrafego', 'portagem', 'sete rios',
      'ponte vasco gama', 'ponte 25', 'loja m24', 'a4 ermes', 'a4 marco'],
     'Transportes'),
    # Saúde
    (['farmacia', 'farm.', 'hospital', 'clinica', 'medic', 'saude',
      'drogaria', 'optica', 'dentist', 'ordem dos enferm', 'well s vila',
      'well s '],
     'Saúde'),
    # Habitação
    (['iberdrola', 'edp', 'galp gas', 'aguas de', 'epal', 'condomin',
      'cob.rec.31', 'credito habitacao', 'seg:lar', 'seguro lar',
      'bluebird senhora'],
     'Habitação'),
    # Telecomunicações
    (['meo ', 'nos ', 'vodafone', 'nowo', 'digi portugal', 'wtelecom'],
     'Telecomunicações'),
    # Seguros
    (['realvseguros', 'fidelidade', 'allianz', 'generali', 'zurich',
      'ageas', 'tranquilidade', 'mapfre', 'seguro ', 'seg:auto'],
     'Seguros'),
    # Lazer
    (['cinema', 'fnac', 'worten', 'spotify', 'netflix', 'hbo', 'disney',
      'playstation', 'steam', 'gaming', 'bilhete', 'hipay', 'rne lisboa',
      'norteshopping', 'fuxia', 'zoo santo inacio', 'zoo ', 'bowling',
      'rex bowling', 'parque trindade'],
     'Lazer'),
    # Vestuário
    (['zara', 'h&m', 'primark', 'bershka', 'pull&bear', 'massimo',
      'shein', 'asos', 'mango', 'vestuario', 'sapatos', 'nike', 'adidas',
      'zeeman', 'zippy kidstore', 'zippy', 'chicco'],
     'Vestuário'),
    # Educação
    (['escola', 'universidade', 'colegio', 'livrar', 'udemy', 'coursera',
      'creche', 'jardim de infan'],
     'Educação'),
    # Levantamentos
    (['levantamento de numerario', 'levantamento numerario', 'levantamento atm',
      'lev 26'],
     'Levantamentos'),
    # Impostos / Serviços Públicos
    (['pag estado', 'pag-estado', 'autoridade tributaria', 'imposto selo',
      'irn registo predial', 'irn ', 'registo predial'],
     'Impostos'),
    # Subscrições
    (['payshop', 'mbway woo', 'facebk', 'facebook', 'canva', 'amazon prime',
      'apple.com/bill', 'apple.com'],
     'Subscrições'),
    # Comissões Bancárias
    (['manutencao de conta', 'comissao de tramitacao', 'imp.selo de tramitacao',
      'op.baixo valor', 'imposto selo p/utilizacao'],
     'Comissões Bancárias'),
    # Créditos
    (['pag.cta.cart', 'credito pessoal', 'cartoes bkcf', 'pag. antecipado',
      'deb. mensal'],
     'Créditos'),
    # Transferências internas (entre contas próprias - não é despesa real)
    (['trf.imed. p/ alexandre manuel sao miguel mendes',
      'trf imediata p/ alexandre manuel sao mig',
      'transf imed de alexandre man',
      'transf imed de alexandre manu',
      'trf cred intrabanc de alexandre manuel sao mig',
      'trf cred intrabanc p/ alexandre manuel sao mig',
      'transferência enviada (trade republic)',
      'transferência recebida (trade republic)',
      'trf.imed. p/ refirvo',
      'trf cred intrabanc p/ refirvo',
      'refoco'],
     'Transferências Internas'),
    # Salário (entrada)
    (['ordenado', 'salario', 'vencimento'],
     'Salário'),
    # Reembolsos (entrada)
    (['cashback', 'devolucao cashback', 'reembolso'],
     'Reembolsos'),
    # Dividendos / Juros (entrada)
    (['juros trade republic', 'juros ', 'dividendo', 'dividend'],
     'Dividendos'),
    # Transferências para terceiros (genérico — nomes próprios já foram apanhados
    # pela regra específica acima; chegar aqui significa que NÃO é conta própria)
    (['trf imediata p/', 'trf.imed. p/', 'trf.imed. de ', 'transf imed de',
      'trf cred intrabanc p/', 'trf cred intrabanc de'],
     'Transferências para Terceiros'),
]

# Descritivos que são match exato (curtos demais para keyword)
CATEGORIAS_EXATAS = {
    'a1': 'Transportes',
    'a2': 'Transportes',
    'a3': 'Transportes',
    'a4': 'Transportes',
    'a5': 'Transportes',
    'a25': 'Transportes',
    'ic2': 'Transportes',
}

# Mapeamento de entidades Multibanco (PAG SERVICOS) → categoria
ENTIDADES_MB = {
    '10095': 'Impostos',       # AT - Autoridade Tributária
    '10559': 'Impostos',       # Segurança Social
    '10611': 'Impostos',       # Câmaras Municipais
    '10240': 'Impostos',       # IMI
    '11202': 'Habitação',      # EDP
    '11473': 'Habitação',      # EDP Comercial
    '11755': 'Telecomunicações',  # NOS
    '11600': 'Telecomunicações',  # MEO
    '21280': 'Telecomunicações',  # Vodafone
    '10168': 'Seguros',        # Fidelidade
    '10697': 'Saúde',          # SNS/ADSE
    '11360': 'Subscrições',    # Diversos serviços online
    '11717': 'Subscrições',    # Diversos serviços
    '20839': 'Subscrições',    # Diversos
    '20975': 'Subscrições',    # Diversos
    '21135': 'Subscrições',    # Diversos
}


def _e_pagamento_cartao(descricao):
    """True se o descritivo é um pagamento da conta à ordem para liquidar
    um cartão de crédito do próprio utilizador.

    Fonte de verdade única: o mesmo MAPEAMENTO_DESCRITIVO_CARTAO usado pelo
    pairing. Necessário porque a entidade MB do Cetelem (20839) colide com
    'Subscrições' em ENTIDADES_MB; sem isto, um pagamento Cetelem novo (sem
    regra aprendida) seria contado como despesa e ficava fora do pairing.
    """
    try:
        from app.services.cartoes import (
            MAPEAMENTO_DESCRITIVO_CARTAO,
            DESCRITIVOS_NAO_SAO_PAGAMENTO_CARTAO,
        )
    except Exception:
        return False
    desc = (descricao or '').upper()
    if any(padrao in desc for padrao in DESCRITIVOS_NAO_SAO_PAGAMENTO_CARTAO):
        return False
    return any(chave.upper() in desc for chave in MAPEAMENTO_DESCRITIVO_CARTAO)


def _auto_categorizar(descricao, categorias_db, valor=None):
    """Tenta categorizar automaticamente uma transação pela descrição.
    Retorna o categoria_id ou None.
    valor: se fornecido, usado para evitar atribuir cat de saída a entradas e vice-versa.
    """
    import unicodedata

    def normalize(s):
        nfkd = unicodedata.normalize('NFKD', s)
        return ''.join(c for c in nfkd if not unicodedata.combining(c)).lower()

    def find_cat_id(cat_nome):
        for cat in categorias_db:
            if normalize(cat['nome']) == normalize(cat_nome):
                return cat['id']
        return None

    def find_cat_tipo(cat_nome):
        for cat in categorias_db:
            if normalize(cat['nome']) == normalize(cat_nome):
                return cat.get('tipo', '')
        return ''

    def safe_find(cat_nome):
        """Retorna cat_id apenas se o tipo da categoria é compatível com o valor."""
        cat_id = find_cat_id(cat_nome)
        if cat_id is None:
            return None
        if valor is not None:
            tipo = find_cat_tipo(cat_nome)
            # Entrada (valor > 0) não pode ter cat de saída
            if valor > 0 and tipo == 'saida':
                # Tentar equivalente de entrada
                if cat_nome in ('Transferências Internas', 'Transferências para Terceiros'):
                    return find_cat_id('Transferências')
                return find_cat_id('Outros')  # fallback entrada
                # Se não houver, retorna None
            # Saída (valor < 0) não pode ter cat de entrada
            if valor < 0 and tipo == 'entrada':
                return find_cat_id('Outros')  # fallback saída (tipo saida)
        return cat_id

    desc_norm = normalize(descricao)

    # 0. Match exato para descritivos curtos (A1, A2, etc.)
    desc_limpo = desc_norm.strip()
    if desc_limpo in CATEGORIAS_EXATAS:
        return safe_find(CATEGORIAS_EXATAS[desc_limpo])

    # 0.5 Pagamento de cartão de crédito do próprio utilizador → Créditos.
    # Prioritário sobre a resolução de entidade MB (a entidade do Cetelem
    # colide com 'Subscrições'). Mantém os 3 cartões garantidos pela lógica.
    if _e_pagamento_cartao(descricao):
        return safe_find('Créditos')

    # 1. Verificar entidades MB (PAG SERVICOS *5551 ENTIDADE-REF)
    pag_match = re.search(r'pag servicos.*?(\d{5})-', desc_norm)
    if pag_match:
        entidade = pag_match.group(1)
        if entidade in ENTIDADES_MB:
            return safe_find(ENTIDADES_MB[entidade])

    # 2. Verificar keywords
    for keywords, cat_nome in CATEGORIAS_AUTO:
        for kw in keywords:
            if normalize(kw) in desc_norm:
                return safe_find(cat_nome)

    return None


def _parse_santander_pdf(conteudo):
    """Parser dedicado para extrato Santander PDF.

    Formato:
      - Cabeçalho: PERÍODO DE AAAA-MM-DD A AAAA-MM-DD
      - Secção: "Detalhe de Movimentos da Conta à Ordem"
      - Linhas: DD-MM DD-MM DESCRITIVO VALOR SALDO
      - Valores: formato PT (-1.062,80 / 4.000,00)
      - Saldo Inicial / Saldo Contabilístico Final
    """
    pdf = _open_pdf(conteudo, _get_pdf_passwords())
    all_text = '\n'.join(p.extract_text() or '' for p in pdf.pages)
    pdf.close()

    lines = all_text.split('\n')

    # Extrair saldo final (Saldo Contabilístico Final EUR 744,88)
    saldo_final = None
    data_extrato = None
    for line in lines:
        m = re.search(r'Saldo Contabil.stico Final\s+EUR\s+([\d.,]+)', line)
        if m:
            saldo_final = _parse_valor_pt(m.group(1))
        m2 = re.search(r'Saldo Dispon.vel Final\s+EUR\s+([\d.,]+)', line)
        if m2:
            saldo_final = _parse_valor_pt(m2.group(1))

    # Extrair ano do período (PERÍODO DE 2026-02-28 A 2026-03-31)
    ano = None
    for line in lines:
        m = re.search(r'PERÍODO DE (\d{4})-(\d{2})-\d{2} A (\d{4})-(\d{2})-(\d{2})', line)
        if m:
            data_extrato = f'{m.group(3)}-{m.group(4)}-{m.group(5)}'
            ano = int(m.group(3))  # ano do fim do período
            mes_fim = int(m.group(4))
            break

    if not ano:
        # Fallback: procurar DATA DE EMISSÃO: AAAA-MM-DD
        for line in lines:
            m = re.search(r'DATA DE EMISSÃO:\s*(\d{4})', line)
            if m:
                ano = int(m.group(1))
                break
        if not ano:
            ano = 2026  # fallback

    # Regex para linhas de transação Santander
    # DD-MM DD-MM DESCRITIVO VALOR SALDO
    # Exemplos:
    #   02-03 02-03 COMPRA *9364 PAYSHOP PORTUGAL SA 1643-001 LISB -3,44 1.339,26
    #   20-03 20-03 TRF CRED SEPA+ ORDENADO DE UNIDADE LOCAL-288248419 1.498,25 1.355,29
    trans_re = re.compile(
        r'^(\d{2}-\d{2})\s+\d{2}-\d{2}\s+'   # DD-MM DD-MM
        r'(.+?)\s+'                             # Descritivo
        r'(-?[\d.]+,\d{2})\s+'                  # Valor
        r'(-?[\d.]+,\d{2})$'                    # Saldo
    )

    # Carregar categorias da DB para auto-categorização
    categorias_db = _get_categorias_db()

    linhas = []
    for line in lines:
        line = line.strip()
        m = trans_re.match(line)
        if not m:
            continue

        dia_mes = m.group(1)  # DD-MM
        descricao = m.group(2).strip()
        valor_str = m.group(3)

        # Ignorar linhas de metadados
        if descricao.startswith('Saldo ') or descricao == 'Continuação':
            continue

        # Parse da data (DD-MM + ano do período)
        try:
            dia, mes = dia_mes.split('-')
            data_iso = f'{ano}-{mes}-{dia}'
        except ValueError:
            continue

        # Parse do valor
        valor = _parse_valor_pt(valor_str)

        # Auto-categorizar
        cat_id = _auto_categorizar(descricao, categorias_db, valor)

        linhas.append({
            'data': data_iso,
            'descricao': descricao,
            'valor': round(valor, 2),
            'categoria_id': cat_id,
        })

    if not linhas:
        raise ValueError('Não foi possível extrair transações do PDF Santander.')

    return {'linhas': linhas, 'saldo_final': saldo_final, 'data_extrato': data_extrato}


def _parse_santander_cc_pdf(conteudo):
    """Parser dedicado para extrato Cartão de Crédito Santander PDF.

    Formato:
      Secção: "DETALHE DE MOVIMENTOS"
      Linhas: DD/MM DD/MM COMPRA TPA*5551 DESCRITIVO VALOR €
      Valores: positivo = gasto, negativo = pagamento/crédito
      Período: 15/01/2026 - 16/02/2026
    """
    pdf = _open_pdf(conteudo, _get_pdf_passwords())
    all_text = '\n'.join(p.extract_text() or '' for p in pdf.pages)
    pdf.close()

    lines = all_text.split('\n')

    # Extrair ano do período (Período Extrato DD/MM/AAAA - DD/MM/AAAA)
    ano = None
    for line in lines:
        m = re.search(r'Período Extrato\s+\d{2}/\d{2}/(\d{4})', line)
        if m:
            ano = int(m.group(1))
            break
    if not ano:
        for line in lines:
            m = re.search(r'Data Extrato\s+\d{2}/\d{2}/(\d{4})', line)
            if m:
                ano = int(m.group(1))
                break
    if not ano:
        ano = 2026

    # Regex para linhas de transação do CC Santander
    # DD/MM DD/MM DESCRITIVO VALOR €
    # Ex: 15/01 19/01 COMPRA TPA*5551 IRN REGISTO PREDIAL REPUBLICA 15,00 €
    # Ex: 21/01 21/01 PAGAMENTO CTA_CARTÃO APP/NETBANCO -444,59 €
    trans_re = re.compile(
        r'^(\d{2}/\d{2})\s+\d{2}/\d{2}\s+'  # DD/MM DD/MM
        r'(.+?)\s+'                           # Descritivo
        r'(-?[\d.,]+)\s*€\s*$'                # Valor €
    )

    categorias_db = _get_categorias_db()
    linhas = []

    for line in lines:
        line = line.strip()
        m = trans_re.match(line)
        if not m:
            continue

        dia_mes = m.group(1)  # DD/MM
        descricao = m.group(2).strip()
        valor_str = m.group(3)

        # Ignorar linhas de metadados
        if descricao.startswith('Saldo ') or 'Movimentos de Cartão' in descricao:
            continue
        # Ignorar sub-linhas (Capital, Juros, Comissões, Impostos isolados)
        if descricao in ('Capital', 'Juros', 'Juros de Mora', 'Comissões', 'Impostos'):
            continue

        # Parse da data
        try:
            dia, mes_s = dia_mes.split('/')
            data_iso = f'{ano}-{mes_s}-{dia}'
        except ValueError:
            continue

        valor = _parse_valor_pt(valor_str)

        # No CC: positivo = gasto (converter para negativo), negativo = pagamento (manter)
        if valor > 0:
            valor = -valor  # gastos são saídas
        # Pagamentos já vêm negativos no PDF, mas são entradas para nós
        # Ex: -444,59 = pagamento, queremos ignorar (é transferência interna)
        elif valor < 0:
            # Ignorar pagamentos e sub-linhas
            if 'PAGAMENTO' in descricao.upper():
                continue
            # Outros créditos mantemos como positivos (devoluções)
            valor = abs(valor)

        # Ignorar comissões e impostos isolados (linhas tipo "Com. Trans. Internacional")
        if descricao.startswith('Com.') or descricao.startswith('I. S.') or descricao.startswith('IS '):
            continue

        cat_id = _auto_categorizar(descricao, categorias_db, valor)

        linhas.append({
            'data': data_iso,
            'descricao': descricao,
            'valor': round(valor, 2),
            'categoria_id': cat_id,
        })

    if not linhas:
        raise ValueError('Não foi possível extrair transações do PDF do Cartão Santander.')

    # Extrair saldo em dívida (é negativo — é dívida do cartão)
    saldo_final = None
    data_extrato = None
    for line in lines:
        m = re.search(r'Saldo em D.vida\s+([\d.,]+)\s*€', line)
        if m:
            saldo_final = -_parse_valor_pt(m.group(1))  # negativo porque é dívida
        m2 = re.search(r'Data Extrato\s+(\d{2}/\d{2}/\d{4})', line)
        if m2:
            data_extrato = _parse_date_pt(m2.group(1))

    return {'linhas': linhas, 'saldo_final': saldo_final, 'data_extrato': data_extrato}


def _parse_trade_republic_pdf(conteudo):
    """Parser para extrato Trade Republic PDF.

    O PDF divide cada transação em 2-3 linhas:
      Linha 1: "01 Jan" ou "28 Jan Incoming transfer from ALEXANDRE..."
      Linha 2: "Interest Interest payment €4.80 €2,829.44" ou "Transfer €410.00 €3,239.44"
      Linha 3: "2026" ou "2026 (PT500...)"

    Estratégia: juntar todas as linhas entre ACCOUNT TRANSACTIONS e BALANCE OVERVIEW,
    depois reconstruir transações a partir das datas.
    """
    pdf = _open_pdf(conteudo, _get_pdf_passwords())
    all_text = '\n'.join(p.extract_text() or '' for p in pdf.pages)
    pdf.close()

    lines = all_text.split('\n')

    MONTHS_EN = {
        'Jan': '01', 'Feb': '02', 'Mar': '03', 'Apr': '04',
        'May': '05', 'Jun': '06', 'Jul': '07', 'Aug': '08',
        'Sep': '09', 'Oct': '10', 'Nov': '11', 'Dec': '12',
    }
    valor_re = re.compile(r'€([\d,]+\.\d{2})')

    # Extrair apenas a secção ACCOUNT TRANSACTIONS
    in_section = False
    raw_lines = []
    for line in lines:
        stripped = line.strip()
        if 'ACCOUNT TRANSACTIONS' in stripped:
            in_section = True
            continue
        if in_section and ('BALANCE OVERVIEW' in stripped or 'NOTES ON' in stripped):
            break
        if in_section and stripped and 'DATE TYPE DESCRIPTION' not in stripped:
            raw_lines.append(stripped)

    # Juntar linhas em blocos por transação
    # Cada transação começa com "DD MMM" (ex: "01 Jan", "28 Jan ...")
    # e inclui linhas seguintes até o próximo "DD MMM" ou "YYYY" isolado
    blocos = []
    current = []
    for line in raw_lines:
        # Nova transação se começa com DD MMM (dia + mês inglês)
        if re.match(r'^\d{2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b', line):
            if current:
                blocos.append(' '.join(current))
            current = [line]
        else:
            current.append(line)
    if current:
        blocos.append(' '.join(current))

    categorias_db = _get_categorias_db()
    linhas = []

    for bloco in blocos:
        # Extrair data: DD MMM ... YYYY
        date_match = re.search(r'(\d{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b', bloco)
        year_match = re.search(r'\b(20\d{2})\b', bloco)
        if not date_match or not year_match:
            continue

        dia = date_match.group(1)
        mes = MONTHS_EN[date_match.group(2)]
        ano = year_match.group(1)
        data_iso = f'{ano}-{mes}-{dia}'

        # Extrair tipo
        tipo = None
        for t in ['Interest', 'Transfer', 'Dividend', 'Savings', 'Card']:
            if t in bloco:
                tipo = t
                break
        if not tipo:
            continue

        # Extrair valores EUR
        valores = valor_re.findall(bloco)
        if not valores:
            continue

        # O primeiro valor é money_in ou money_out, o último é balance
        valor_float = float(valores[0].replace(',', ''))

        # Determinar direcção
        is_outgoing = 'outgoing' in bloco.lower()

        if is_outgoing:
            valor = -valor_float
        else:
            valor = valor_float

        # Descrição legível
        if tipo == 'Interest':
            descricao = 'Juros Trade Republic'
        elif 'incoming transfer' in bloco.lower():
            descricao = 'Transferência recebida (Trade Republic)'
        elif 'outgoing transfer' in bloco.lower():
            descricao = 'Transferência enviada (Trade Republic)'
        elif tipo == 'Dividend':
            descricao = 'Dividendo (Trade Republic)'
        elif tipo == 'Savings':
            descricao = 'Poupança (Trade Republic)'
        elif tipo == 'Card':
            # Extrair nome do comerciante
            card_match = re.search(r'Card\s+(.+?)(?:\s+€)', bloco)
            descricao = card_match.group(1) if card_match else 'Pagamento Cartão (Trade Republic)'
        else:
            descricao = f'{tipo} (Trade Republic)'

        cat_id = _auto_categorizar(descricao, categorias_db, valor)

        linhas.append({
            'data': data_iso,
            'descricao': descricao,
            'valor': round(valor, 2),
            'categoria_id': cat_id,
        })

    if not linhas:
        raise ValueError('Não foi possível extrair transações do PDF Trade Republic.')

    # Extrair saldo final: linha "Checking Account €... €... €... €SALDO"
    saldo_final = None
    data_extrato = None
    valor_re = re.compile(r'€([\d,]+\.\d{2})')
    for line in lines:
        if 'Checking Account' in line:
            vals = valor_re.findall(line)
            if vals:
                saldo_final = float(vals[-1].replace(',', ''))  # último valor = ending balance
        m2 = re.search(r'as of (\d{2}\s+\w{3}\s+\d{4})', line)
        if m2:
            try:
                from datetime import datetime
                MONTHS = {'Jan':'01','Feb':'02','Mar':'03','Apr':'04','May':'05','Jun':'06','Jul':'07','Aug':'08','Sep':'09','Oct':'10','Nov':'11','Dec':'12'}
                parts = m2.group(1).split()
                data_extrato = f'{parts[2]}-{MONTHS[parts[1]]}-{parts[0]}'
            except Exception:
                pass

    return {'linhas': linhas, 'saldo_final': saldo_final, 'data_extrato': data_extrato}


def _get_categorias_db():
    """Carrega categorias da DB para auto-categorização."""
    try:
        from app.models import Categoria
        cats = Categoria.query.all()
        return [c.to_dict() for c in cats]
    except Exception as e:
        return []


def _open_pdf(conteudo, passwords=None):
    """Abre um PDF, tentando passwords se necessário."""
    import pdfplumber

    # Tentar sem password primeiro
    try:
        return pdfplumber.open(io.BytesIO(conteudo))
    except Exception:
        pass

    # Tentar com passwords fornecidas
    if passwords:
        if isinstance(passwords, str):
            passwords = [passwords]
        for pw in passwords:
            try:
                return pdfplumber.open(io.BytesIO(conteudo), password=pw)
            except Exception:
                continue

    # Tentar carregar passwords guardadas da DB
    try:
        from app.models import db
        from sqlalchemy import text
        # Procurar passwords na tabela configuracoes se existir
        pass
    except Exception:
        pass

    raise ValueError('PDF protegido com password. Introduz a password na importação.')


def _parse_cetelem_pdf(conteudo):
    """Parser dedicado para extrato Cetelem Black PDF.

    Formato página 2+:
      DD/MM/AA DD/MM/AA DESCRITIVO CASHBACK - - - - VALOR SALDO
      Todos os valores são gastos (negativos) exceto pagamentos.
    """
    import pdfplumber

    # Cetelem usa password — tentar passwords conhecidas
    passwords = ['19966960']
    pdf = _open_pdf(conteudo, passwords)

    all_text = '\n'.join(p.extract_text() or '' for p in pdf.pages)
    pdf.close()

    lines = all_text.split('\n')

    # Extrair período do extrato
    ano = 2026
    for line in lines:
        m = re.search(r'Período Extrato Atual:\s*\d{2}/\d{2}/(\d{4})', line)
        if m:
            ano = int(m.group(1))
            break

    # Regex para linhas de transação Cetelem
    # DD/MM/AA DD/MM/AA DESCRITIVO ... VALOR SALDO
    # Ex: 22/01/26 22/01/26 E1371 E.S. CANIDELO 0,15 - - - - 4,90 4,90
    trans_re = re.compile(
        r'^(\d{2}/\d{2}/\d{2})\s+\d{2}/\d{2}/\d{2}\s+'  # DD/MM/AA DD/MM/AA
        r'(.+?)\s+'                                         # Descritivo
        r'([\d.,]+)\s*$'                                    # Saldo final (último número da linha)
    )

    categorias_db = _get_categorias_db()
    linhas = []

    for line in lines:
        line = line.strip()

        # Ignorar linhas de metadados
        if not line or line.startswith('Nº') or line.startswith('Data') or line == '- - - - - -':
            continue
        if 'VALOR EM DIVIDA' in line or 'FECHO EXTRATO' in line:
            continue

        # Verificar se começa com data DD/MM/AA
        if not re.match(r'^\d{2}/\d{2}/\d{2}', line):
            continue

        # Extrair data
        data_match = re.match(r'^(\d{2}/\d{2}/\d{2})', line)
        if not data_match:
            continue

        data_str = data_match.group(1)
        try:
            dia, mes_s, ano_s = data_str.split('/')
            ano_full = 2000 + int(ano_s)
            data_iso = f'{ano_full}-{mes_s}-{dia}'
        except (ValueError, TypeError):
            continue

        # Extrair todos os números da linha
        rest = line[len(data_str):].strip()
        # Remover segunda data
        rest = re.sub(r'^\d{2}/\d{2}/\d{2}\s+', '', rest)

        # Separar descritivo dos valores numéricos e traços
        # Padrão: DESCRITIVO CASHBACK - - - - VALOR SALDO
        # Remover traços isolados e splittar por números
        partes = re.split(r'\s+([\d]+[,.][\d]{2})\s+', rest)

        # Extrair todos os números da linha
        numeros = re.findall(r'([\d]+[,.][\d]{2})', rest)
        if not numeros:
            continue

        # O valor do movimento é o penúltimo, saldo é o último
        if len(numeros) >= 2:
            valor_str = numeros[-2]
        else:
            valor_str = numeros[-1]

        # Descritivo: texto antes do primeiro número ou traço
        descricao = re.split(r'\s+[\d]+[,.][\d]{2}|\s+- ', rest)[0].strip()
        # Limpar lixo
        descricao = re.sub(r'\s+', ' ', descricao).strip()
        descricao = re.sub(r'\s*-\s*$', '', descricao).strip()

        if not descricao or len(descricao) < 2:
            continue

        valor = _parse_valor_pt(valor_str)

        # Ignorar pagamentos e linhas de resumo
        desc_upper = descricao.upper()
        if any(x in desc_upper for x in ['PAGAMENTO', 'DEBITO DIRETO', 'VALOR EM DIVIDA']):
            continue

        # Cashback é receita (positivo), tudo o resto é gasto (negativo)
        if 'CASHBACK' in desc_upper or 'DEVOLUCAO' in desc_upper:
            valor = abs(valor)
        else:
            valor = -abs(valor)

        cat_id = _auto_categorizar(descricao, categorias_db, valor)

        linhas.append({
            'data': data_iso,
            'descricao': descricao,
            'valor': round(valor, 2),
            'categoria_id': cat_id,
        })

    if not linhas:
        raise ValueError('Não foi possível extrair transações do PDF Cetelem. Verifica se a password está correta.')

    # Extrair saldo em dívida do Cetelem (negativo)
    # Formato: "500,00 € 31,03 € 468,97 €" (linha após "Limite Crédito Saldo disponível Saldo em dívida")
    saldo_final = None
    data_extrato = None
    encontrou_header = False
    for line in lines:
        if 'saldo em d' in line.lower() and 'limite' in line.lower():
            encontrou_header = True
            continue
        if encontrou_header and '€' in line:
            vals = re.findall(r'([\d.,]+)\s*€', line)
            if vals:
                saldo_final = -_parse_valor_pt(vals[-1])  # último = saldo em dívida
            encontrou_header = False
        m2 = re.search(r'Data Emiss.o Extrato:\s*(\d{2}/\d{2}/\d{4})', line)
        if m2:
            data_extrato = _parse_date_pt(m2.group(1))

    return {'linhas': linhas, 'saldo_final': saldo_final, 'data_extrato': data_extrato}


def _parse_extrato_pdf(conteudo, banco):
    """Parse genérico de extrato bancário em PDF.
    Extrai tabelas com pdfplumber e procura colunas de data, descrição e valor.
    """
    from datetime import datetime

    pdf = _open_pdf(conteudo, _get_pdf_passwords())
    linhas = []

    # Regex para datas comuns em extratos PT
    data_re = re.compile(r'(\d{2}[/.-]\d{2}[/.-]\d{2,4})')
    valor_re = re.compile(r'(-?\d[\d. ]*,\d{2}|-?\d+\.\d{2})\s*€?$')

    for page in pdf.pages:
        # Tentar extrair tabelas
        tables = page.extract_tables()
        if tables:
            for table in tables:
                for row in table:
                    if not row or all(c is None or str(c).strip() == '' for c in row):
                        continue
                    row_str = [str(c).strip() if c else '' for c in row]
                    _try_parse_row(row_str, linhas, data_re)
        else:
            # Sem tabelas — extrair texto linha a linha
            text = page.extract_text() or ''
            for line in text.split('\n'):
                line = line.strip()
                if not line:
                    continue
                # Tentar encontrar data + descrição + valor na mesma linha
                dm = data_re.search(line)
                if dm:
                    _try_parse_text_line(line, dm, linhas)

    pdf.close()

    if not linhas:
        raise ValueError(f'Não foi possível extrair transações do PDF. '
                         f'Tenta exportar o extrato em formato CSV.')

    return linhas


def _try_parse_row(cells, linhas, data_re):
    """Tenta extrair data, descrição e valor de uma lista de células de tabela."""
    from datetime import datetime

    # Procurar célula com data
    data_cell = None
    data_idx = -1
    for i, c in enumerate(cells):
        if data_re.search(c):
            data_cell = c
            data_idx = i
            break

    if data_cell is None:
        return

    # Extrair data
    dm = data_re.search(data_cell)
    data_str = dm.group(1)
    data_iso = _parse_date_pt(data_str)
    if not data_iso:
        return

    # Procurar valor numérico nas restantes células
    valor = None
    valor_idx = -1
    for i, c in enumerate(cells):
        if i == data_idx:
            continue
        v = _try_extract_valor(c)
        if v is not None and v != 0:
            valor = v
            valor_idx = i

    if valor is None:
        return

    # Descrição: a célula maior que não é data nem valor
    descricao = ''
    for i, c in enumerate(cells):
        if i != data_idx and i != valor_idx and len(c) > len(descricao):
            descricao = c

    if not descricao:
        return

    linhas.append({
        'data': data_iso,
        'descricao': descricao.strip(),
        'valor': round(valor, 2),
        'categoria_id': None,
    })


def _try_parse_text_line(line, dm, linhas):
    """Tenta extrair transação de uma linha de texto do PDF."""
    data_str = dm.group(1)
    data_iso = _parse_date_pt(data_str)
    if not data_iso:
        return

    # Remover a data da linha para obter descrição + valor
    rest = line[dm.end():].strip()
    if not rest:
        rest = line[:dm.start()].strip()

    # Tentar extrair valor do final da linha
    valor_match = re.search(r'(-?\s*\d[\d. ]*[,.]?\d{0,2})\s*€?\s*$', rest)
    if not valor_match:
        return

    valor = _try_extract_valor(valor_match.group(1))
    if valor is None:
        return

    descricao = rest[:valor_match.start()].strip()
    if not descricao:
        return

    linhas.append({
        'data': data_iso,
        'descricao': descricao,
        'valor': round(valor, 2),
        'categoria_id': None,
    })


def _try_extract_valor(s):
    """Tenta converter string para valor numérico."""
    if not s:
        return None
    s = str(s).strip().replace('€', '').replace(' ', '')
    if not s:
        return None
    try:
        return _parse_valor_pt(s)
    except (ValueError, TypeError):
        return None


def _parse_date_pt(s):
    """Parse de data portuguesa DD/MM/AAAA ou DD-MM-AAAA."""
    from datetime import datetime
    s = s.strip()
    for fmt in ['%d/%m/%Y', '%d-%m-%Y', '%d.%m.%Y', '%d/%m/%y', '%d-%m-%y']:
        try:
            return datetime.strptime(s, fmt).strftime('%Y-%m-%d')
        except ValueError:
            continue
    return None


def _detect_encoding(conteudo):
    for enc in ['utf-8', 'latin-1', 'cp1252', 'iso-8859-1']:
        try:
            conteudo.decode(enc)
            return enc
        except (UnicodeDecodeError, AttributeError):
            continue
    return 'latin-1'


def _parse_santander(conteudo, filename):
    enc = _detect_encoding(conteudo)
    texto = conteudo.decode(enc)

    for sep in [';', ',', '\t']:
        try:
            df = pd.read_csv(io.StringIO(texto), sep=sep, engine='python')
            if len(df.columns) >= 3:
                break
        except Exception:
            continue
    else:
        raise ValueError('Não foi possível ler o ficheiro CSV do Santander.')

    cols = [c.strip().lower() for c in df.columns]
    df.columns = cols

    linhas = []
    for _, row in df.iterrows():
        try:
            data_str = str(row.get('data', row.get('data mov.', row.get('data valor', '')))).strip()
            descricao = str(row.get('descrição', row.get('descricao', row.get('descriçao', '')))).strip()

            debito = row.get('débito', row.get('debito', 0))
            credito = row.get('crédito', row.get('credito', 0))

            if pd.notna(debito) and debito:
                valor = -abs(_parse_valor_pt(debito))
            elif pd.notna(credito) and credito:
                valor = abs(_parse_valor_pt(credito))
            else:
                montante = row.get('montante', row.get('valor', 0))
                valor = _parse_valor_pt(montante)

            if not data_str or not descricao:
                continue

            # Normalizar data DD/MM/AAAA -> AAAA-MM-DD
            for fmt in ['%d/%m/%Y', '%d-%m-%Y', '%Y-%m-%d', '%d/%m/%y']:
                try:
                    from datetime import datetime
                    dt = datetime.strptime(data_str, fmt)
                    data_iso = dt.strftime('%Y-%m-%d')
                    break
                except ValueError:
                    continue
            else:
                data_iso = data_str

            linhas.append({
                'data': data_iso,
                'descricao': descricao,
                'valor': round(valor, 2),
                'categoria_id': None,
            })
        except Exception:
            continue

    return linhas


def _parse_bankinter(conteudo, filename):
    """Parser para ficheiros Bankinter (conta à ordem e cartão crédito).

    Formato XLS real:
      Rows 0-6: metadata (nome banco, conta, período)
      Row 7: headers — Data Movimento | Data Valor | Descrição | Transacção | Montante | Moeda | Saldo | ...
      Row 8+: dados
    """
    from datetime import datetime

    # Tentar XLS/XLSX primeiro
    df = None
    is_cc = False  # cartão de crédito tem formato diferente

    try:
        # Tentar com xlrd com error handling para ficheiros com encoding estranho
        try:
            import xlrd
            xlrd.book.unicode = lambda b, enc: b.decode(enc, errors='replace')
            df_raw = pd.read_excel(io.BytesIO(conteudo), header=None, engine='xlrd')
        except Exception:
            df_raw = pd.read_excel(io.BytesIO(conteudo), header=None)

        # Encontrar row dos headers (contém "Descri" ou "Montante")
        header_row = None
        for i in range(min(15, len(df_raw))):
            row_vals = [str(v).strip().lower() for v in df_raw.iloc[i]]
            if any('descri' in v for v in row_vals):
                header_row = i
                # Detectar se é cartão de crédito
                if any('factura' in v or 'processamento' in v for v in row_vals):
                    is_cc = True
                break

        if header_row is not None:
            headers = [str(v).strip().lower() for v in df_raw.iloc[header_row]]
            df = df_raw.iloc[header_row + 1:].copy()
            df.columns = headers
            df = df.reset_index(drop=True)
    except Exception:
        pass

    # Fallback: extracto do cartão de crédito Bankinter exportado como HTML
    # com extensão .xls (comum quando é "guardado" a partir do site, em vez
    # do XLS binário real da conta à ordem). Os montantes vêm sem separador
    # decimal (ex: "2938" = 29,38 €) porque a vírgula perde-se na conversão
    # HTML→tabela.
    montante_em_centimos_sem_separador = False
    if df is None:
        try:
            enc = _detect_encoding(conteudo)
            texto_html = conteudo.decode(enc, errors='replace')
            html_tables = pd.read_html(io.StringIO(texto_html))
            for t in html_tables:
                if t.shape[1] < 3 or t.shape[0] < 2:
                    continue
                primeira_linha = [str(v).strip().lower() for v in t.iloc[0]]
                if any('descritivo' in v or 'descri' in v for v in primeira_linha):
                    df = t.iloc[1:].copy()
                    df.columns = primeira_linha
                    df = df.reset_index(drop=True)
                    is_cc = True
                    montante_em_centimos_sem_separador = True
                    break
        except Exception:
            pass

    # Fallback: tentar CSV
    if df is None:
        enc = _detect_encoding(conteudo)
        texto = conteudo.decode(enc)
        for sep in [',', ';', '\t']:
            try:
                df = pd.read_csv(io.StringIO(texto), sep=sep, engine='python')
                if len(df.columns) >= 3:
                    cols = [c.strip().lower() for c in df.columns]
                    df.columns = cols
                    break
            except Exception:
                continue
        else:
            raise ValueError('Não foi possível ler o ficheiro Bankinter.')

    categorias_db = _get_categorias_db()
    linhas = []

    for _, row in df.iterrows():
        try:
            # Procurar coluna de data
            data_val = row.get('data de movimento', row.get('data movimento', row.get('data', row.get('fecha', None))))
            if data_val is None or pd.isna(data_val):
                continue

            # Parse da data
            if hasattr(data_val, 'strftime'):
                data_iso = data_val.strftime('%Y-%m-%d')
            elif isinstance(data_val, (int, float)) and data_val > 40000:
                # Data serial Excel (dias desde 1900-01-01)
                from datetime import timedelta as td
                excel_epoch = datetime(1899, 12, 30)
                data_iso = (excel_epoch + td(days=int(data_val))).strftime('%Y-%m-%d')
            else:
                data_str = str(data_val).strip()
                data_iso = None
                for fmt in ['%d-%m-%Y', '%d/%m/%Y', '%Y-%m-%d']:
                    try:
                        data_iso = datetime.strptime(data_str, fmt).strftime('%Y-%m-%d')
                        break
                    except ValueError:
                        continue
                if not data_iso:
                    continue

            # Descrição
            descricao = str(row.get('descritivo', row.get('descrição', row.get('descricao', row.get('concepto', ''))))).strip()
            if not descricao or descricao == 'nan':
                continue

            # Valor/Montante
            montante = row.get('montante', row.get('importe', row.get('valor', None)))
            if montante is None or pd.isna(montante):
                continue
            if montante_em_centimos_sem_separador:
                digitos = re.sub(r'\D', '', str(montante))
                if not digitos:
                    continue
                valor = int(digitos) / 100.0
            else:
                valor = _parse_valor_pt(montante)
            if valor == 0:
                continue

            # No cartão de crédito, positivo = gasto (inverter para negativo)
            if is_cc:
                valor = -valor  # positivo vira negativo, negativo (devoluções) vira positivo

            cat_id = _auto_categorizar(descricao, categorias_db, valor)

            linhas.append({
                'data': data_iso,
                'descricao': descricao,
                'valor': round(valor, 2),
                'categoria_id': cat_id,
            })
        except Exception:
            continue

    # Extrair saldo final: última coluna "Saldo" da última transação
    saldo_final = None
    data_extrato = None
    if df is not None:
        saldo_col = None
        for col in df.columns:
            if 'saldo' in str(col).lower():
                saldo_col = col
                break
        if saldo_col:
            saldos_validos = df[saldo_col].dropna()
            if len(saldos_validos) > 0:
                try:
                    saldo_final = float(saldos_validos.iloc[-1])
                except (ValueError, TypeError):
                    pass

    if linhas:
        data_extrato = linhas[-1]['data']  # data da última transação

    return {'linhas': linhas, 'saldo_final': saldo_final, 'data_extrato': data_extrato}


def _parse_cetelem(conteudo, filename):
    try:
        df = pd.read_excel(io.BytesIO(conteudo))
    except Exception:
        enc = _detect_encoding(conteudo)
        texto = conteudo.decode(enc)
        for sep in [';', ',', '\t']:
            try:
                df = pd.read_csv(io.StringIO(texto), sep=sep, engine='python')
                if len(df.columns) >= 2:
                    break
            except Exception:
                continue
        else:
            raise ValueError('Não foi possível ler o ficheiro Cetelem.')

    cols = [c.strip().lower() for c in df.columns]
    df.columns = cols

    linhas = []
    for _, row in df.iterrows():
        try:
            data_str = str(row.get('data mov.', row.get('data', ''))).strip()
            descricao = str(row.get('descrição', row.get('descricao', ''))).strip()
            montante = row.get('montante', row.get('valor', 0))
            valor = _parse_valor_pt(montante)

            if not data_str or not descricao:
                continue

            for fmt in ['%d/%m/%Y', '%d-%m-%Y', '%Y-%m-%d']:
                try:
                    from datetime import datetime
                    dt = datetime.strptime(data_str, fmt)
                    data_iso = dt.strftime('%Y-%m-%d')
                    break
                except ValueError:
                    continue
            else:
                data_iso = data_str

            linhas.append({
                'data': data_iso,
                'descricao': descricao,
                'valor': round(valor, 2),
                'categoria_id': None,
            })
        except Exception:
            continue

    return linhas


def parse_xtb(ficheiro):
    """Parse de ficheiro XTB — suporta XLSX (relatório de conta) e CSV (xStation5).

    Formato XLSX (relatório de conta):
      Rows 0-2: metadata (account number, dates)
      Row 3: headers reais — Type, Instrument, Time, Amount, ID, Comment, Product
      Type: "Stock purchase", "Dividend", "Deposit", "Subaccount transfer", etc.
      Instrument: nome do ativo (ex: "Core S&P 500", "Nvidia")
      Comment: "OPEN BUY 0.8374 @ 482.45" ou "NVDA.US USD 0.0100/ SHR"

    Formato CSV (xStation5 cashOperations):
      Separador: ;
      Colunas: ID;Type;Time;Symbol;Comment;Amount
      Type em PT: "Ações/ETF compra", etc.
    """
    import re
    from datetime import datetime as dt_cls

    # Mapeamento de nomes de instrumentos XTB → tickers reais
    INSTRUMENT_TO_TICKER = {
        'core s&p 500': 'SXR8.DE',
        'core msci world': 'EUNL.DE',
        'stoxx global artificial int': 'GOAI.DE',
        'ai and big data': 'XAIX.DE',
        'nvidia': 'NVDA.US',
        'msci world ex usa': 'EXUS.DE',
        'msci global semiconductors': 'SEC0.DE',
        'semiconductor': 'VVSM.DE',
        'core msci europe': 'IMAE.NL',
        'alphabet': 'GOOGL.US',
    }

    conteudo = _sanitizar_pdf(ficheiro.read())
    filename = getattr(ficheiro, 'filename', '') or ''
    fn_lower = filename.lower()

    # ── Decidir formato: PDF, XLSX ou CSV ──
    is_pdf = fn_lower.endswith('.pdf')
    is_xlsx = fn_lower.endswith('.xlsx') or fn_lower.endswith('.xls')

    if not is_pdf and not is_xlsx:
        # Tentar detectar pelo conteúdo
        if conteudo[:4] == b'%PDF':
            is_pdf = True
        else:
            try:
                _test = pd.read_excel(io.BytesIO(conteudo), nrows=1)
                is_xlsx = True
            except Exception:
                pass

    metadata = {'saldo': None, 'moeda': 'EUR'}

    # Detectar moeda: pelo nome do ficheiro ou conteúdo
    if 'usd' in fn_lower:
        metadata['moeda'] = 'USD'
    elif 'eur' in fn_lower:
        metadata['moeda'] = 'EUR'
    else:
        # Tentar detectar pelo conteúdo (procurar "USD" ou moeda no texto)
        try:
            text_sample = conteudo[:2000].decode('utf-8', errors='replace').lower()
            if 'usd' in text_sample:
                metadata['moeda'] = 'USD'
        except Exception:
            pass

    if is_pdf:
        df, pdf_meta = _parse_xtb_pdf(conteudo)
        metadata.update(pdf_meta)
    elif is_xlsx:
        df, xlsx_meta = _parse_xtb_xlsx(conteudo)
        metadata.update(xlsx_meta)
    else:
        df = _parse_xtb_csv(conteudo)

    # ── Regex para extrair quantidade e preço do Comment ──
    # "OPEN BUY 0.3213 @ 616.60" ou "OPEN BUY 1/1.8201 @ 109.86"
    comment_buy_re = re.compile(r'(?:OPEN|CLOSE)\s+(?:BUY|SELL)\s+([\d.]+)(?:/[\d.]+)?\s+@\s+([\d.]+)')
    # "NVDA.US USD 0.0100/ SHR" — dividendo com ticker
    dividend_re = re.compile(r'([A-Z0-9]+\.[A-Z]+)\s+\w+\s+([\d.]+)/\s*SHR')

    # Mapear tipos
    TIPOS_COMPRA = ['stock purchase', 'ações/etf compra', 'stocks/etf buy']
    TIPOS_VENDA = ['stock sale', 'ações/etf venda', 'stocks/etf sell', 'close']
    TIPOS_DIVIDENDO = ['dividend', 'dividendo']

    # ── Calcular saldo disponível (fundos livres) ──
    # Somar TODOS os amounts (depósitos, compras, vendas, dividendos, juros, etc.)
    # O total de todos os movimentos = saldo disponível actual na corretora
    saldo_calc = 0.0
    for _, row in df.iterrows():
        try:
            amount = float(row.get('amount', 0))
            saldo_calc += amount
        except (ValueError, TypeError):
            pass
    if metadata.get('saldo') is None or abs(metadata.get('saldo', 0)) < 0.01:
        metadata['saldo'] = round(saldo_calc, 2)

    linhas = []
    for _, row in df.iterrows():
        try:
            tipo_raw = str(row.get('type', '')).strip().lower()

            if any(t in tipo_raw for t in TIPOS_COMPRA):
                tipo = 'compra'
            elif any(t in tipo_raw for t in TIPOS_VENDA):
                tipo = 'venda'
            elif any(t in tipo_raw for t in TIPOS_DIVIDENDO):
                tipo = 'dividendo'
            else:
                continue

            comment = str(row.get('comment', '')).strip()
            instrument = str(row.get('instrument', row.get('symbol', ''))).strip()

            # Parse da data
            time_val = row.get('time', '')
            data_iso = _parse_xtb_date(time_val)
            if not data_iso:
                continue

            # Extrair ticker, quantidade e preço
            quantidade = 0.0
            preco = 0.0

            m = comment_buy_re.search(comment)
            if m:
                quantidade = float(m.group(1))
                preco = float(m.group(2))

            # Ticker: preferir o que veio directo da linha (PDFs recentes da
            # XTB incluem coluna "Ticker" explícita — mais fiável que
            # extrair do comment ou mapear pelo nome do instrumento).
            ticker = str(row.get('ticker', '') or '').strip()
            if ticker == 'nan':
                ticker = ''
            if not ticker:
                # Tentar extrair ticker do comment (NVDA.US, SXR8.DE, etc.)
                ticker_match = re.search(r'([A-Z0-9]+\.[A-Z]{2})', comment)
                if ticker_match:
                    ticker = ticker_match.group(1)

            # Para dividendos: extrair do comment
            if tipo == 'dividendo':
                dm = dividend_re.search(comment)
                if dm:
                    if not ticker:
                        ticker = dm.group(1)
                    preco = float(dm.group(2))
                    quantidade = 1
                amount = row.get('amount', 0)
                try:
                    amount_val = float(amount)
                except (ValueError, TypeError):
                    amount_val = 0

            # Se não temos ticker do comment, mapear pelo nome do instrumento
            if not ticker and instrument and instrument != 'nan':
                ticker = INSTRUMENT_TO_TICKER.get(instrument.lower(), instrument)

            if not ticker or ticker == 'nan':
                continue

            if quantidade == 0 and tipo != 'dividendo':
                continue

            amount_val = 0
            try:
                amount_val = round(float(row.get('amount', 0)), 2)
            except (ValueError, TypeError):
                pass

            linhas.append({
                'data': data_iso,
                'ticker': ticker,
                'nome': instrument if instrument != 'nan' else ticker,
                'tipo': tipo,
                'quantidade': round(quantidade, 6),
                'preco': round(preco, 4),
                'amount': amount_val,
                'comment': comment,
            })
        except Exception:
            continue

    return {
        'linhas': linhas,
        'saldo': metadata.get('saldo'),
        'moeda_conta': metadata.get('moeda', 'EUR'),
    }


def _parse_xtb_pdf(conteudo):
    """Parse PDF da XTB — extrai secções Type/Instrument/(Ticker/Category)/Time, Amount/ID, Comment.

    O PDF da XTB organiza os dados em secções verticais separadas:
      - Secção 1: Type + Instrument [+ Ticker + Category] [+ Time] (header começa por "Type Instrument")
      - Secção 2: [Time +] Amount + ID (header termina em "Amount ID")
      - Secção 3: Comment (header: "Comment")
      - Secção 4: Product (header: "Product...")
    Cada secção tem o mesmo número de linhas, correspondendo 1:1.

    Nota: a partir de 2026 a XTB passou a incluir colunas "Ticker" e "Category"
    na secção 1. Consoante a largura de coluna necessária (varia com o
    conteúdo do relatório), a coluna "Time" pode ficar agrupada na secção 1
    (ex: conta USD) ou na secção 2, à frente de Amount/ID (ex: conta EUR) —
    por isso o timestamp é procurado em ambas as secções, linha a linha.
    """
    import pdfplumber

    pdf = pdfplumber.open(io.BytesIO(conteudo))
    all_text = '\n'.join(p.extract_text() or '' for p in pdf.pages)
    pdf.close()

    lines = all_text.split('\n')

    sections = {}
    current_key = None

    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue

        # Verificar se é um header de secção (matching flexível: a coluna
        # "Time" pode ou não fazer parte do header da secção 1/2 consoante o
        # ficheiro).
        matched_header = None
        if stripped.startswith('Type Instrument'):
            matched_header = 'type_instrument_time'
        elif stripped == 'Amount ID' or stripped.endswith(' Amount ID'):
            matched_header = 'amount_id'
        elif stripped == 'Comment':
            matched_header = 'comment'
        elif stripped == 'Product' or stripped.startswith('Product '):
            matched_header = 'product'

        if matched_header:
            current_key = matched_header
            sections[matched_header] = []
            continue

        # "Total" marca o fim da secção type_instrument_time
        if stripped == 'Total' and current_key == 'type_instrument_time':
            current_key = None
            continue

        # Fim: secção "Closed Positions" ou "Account xxx"
        if current_key == 'product' and (stripped.startswith('Account ') or stripped == 'Closed Positions'):
            current_key = None
            continue

        if current_key and current_key in sections:
            sections[current_key].append(stripped)

    tit_lines = sections.get('type_instrument_time', [])
    ai_lines = sections.get('amount_id', [])
    comment_lines = sections.get('comment', [])

    n = min(len(tit_lines), len(ai_lines), len(comment_lines))

    # Extrair saldo: última linha de amount_id se for o "Total"
    saldo = None
    if len(ai_lines) > n:
        # Última linha extra pode ser o total
        try:
            parts = ai_lines[-1].split()
            saldo = float(parts[0])
        except (ValueError, IndexError):
            pass
    # Ou calcular como soma de todos os amounts
    if saldo is None:
        total = 0
        for al in ai_lines[:n]:
            try:
                total += float(al.split()[0])
            except (ValueError, IndexError):
                pass
        saldo = round(total, 2)

    # Construir DataFrame com as linhas matched
    rows = []
    datetime_re = re.compile(r'(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})')
    ticker_re = re.compile(r'\b([A-Z0-9]+\.[A-Z]{2,3})\b')

    TIPOS_CONHECIDOS = sorted([
        'Stock purchase', 'Stock sale', 'Dividend', 'Deposit',
        'Withdrawal', 'Subaccount transfer', 'Free funds interest tax',
        'Free funds interest', 'Withholding tax', 'Transfer', 'Card deposit',
    ], key=len, reverse=True)

    for i in range(n):
        tit = tit_lines[i]
        ai = ai_lines[i]
        comment = comment_lines[i] if i < len(comment_lines) else ''

        # O timestamp pode estar na secção 1 (Type Instrument ... Time) ou,
        # consoante o ficheiro, ter ficado agrupado com a secção 2 (Time
        # Amount ID) — procurar em ambas.
        dt_match = datetime_re.search(tit)
        if dt_match:
            time_str = dt_match.group(1)
            before_time = tit[:dt_match.start()].strip()
            ai_rest = ai
        else:
            dt_match_ai = datetime_re.search(ai)
            if not dt_match_ai:
                continue
            time_str = dt_match_ai.group(1)
            before_time = tit.strip()
            ai_rest = ai[dt_match_ai.end():].strip()

        # Separar type e instrument (+ ticker/categoria, se presentes)
        tipo_encontrado = ''
        resto = before_time
        for tipo_str in TIPOS_CONHECIDOS:
            if before_time.startswith(tipo_str):
                tipo_encontrado = tipo_str
                resto = before_time[len(tipo_str):].strip()
                break

        if not tipo_encontrado:
            tipo_encontrado = before_time
            resto = ''

        # Extrair ticker directamente da linha (ex: "Nvidia NVDA.US STOCK")
        ticker = ''
        instrument = resto
        tm = ticker_re.search(resto)
        if tm:
            ticker = tm.group(1)
            instrument = resto[:tm.start()].strip()

        # Parse amount e ID
        ai_parts = ai_rest.split()
        amount = float(ai_parts[0]) if ai_parts else 0
        tid = ai_parts[1] if len(ai_parts) > 1 else ''

        rows.append({
            'type': tipo_encontrado,
            'instrument': instrument,
            'ticker': ticker,
            'time': time_str,
            'amount': amount,
            'id': tid,
            'comment': comment,
        })

    df = pd.DataFrame(rows)
    metadata = {'saldo': saldo}
    return df, metadata


def _parse_xtb_xlsx(conteudo):
    """Parse XLSX da XTB — headers na row 3, dados a partir da row 4.
    Retorna (df, metadata) onde metadata contém saldo e moeda da conta."""
    df_raw = pd.read_excel(io.BytesIO(conteudo), header=None)

    # Extrair moeda do nome da primeira coluna (ex: "EUR_50422508..." no filename)
    # ou da row 0 que tem "Account number" e o número da conta
    moeda_conta = 'EUR'  # default

    # Encontrar a row dos headers (contém "Type")
    header_row = None
    for i in range(min(10, len(df_raw))):
        row_vals = [str(v).strip().lower() for v in df_raw.iloc[i]]
        if 'type' in row_vals:
            header_row = i
            break

    if header_row is None:
        raise ValueError('Não foi possível encontrar os headers no ficheiro XTB.')

    # Usar essa row como header
    headers = [str(v).strip().lower() for v in df_raw.iloc[header_row]]
    df = df_raw.iloc[header_row + 1:].copy()
    df.columns = headers
    df = df.reset_index(drop=True)

    # Extrair saldo da row "Total"
    saldo = None
    total_rows = df[df['type'].astype(str).str.strip().str.lower() == 'total']
    if len(total_rows) > 0:
        try:
            saldo = float(total_rows.iloc[0]['amount'])
        except (ValueError, TypeError):
            pass

    # Remover row "Total"
    df = df[df['type'].astype(str).str.strip().str.lower() != 'total']

    metadata = {'saldo': saldo, 'moeda': moeda_conta}
    return df, metadata


def _parse_xtb_csv(conteudo):
    """Parse CSV da XTB (xStation5 cashOperations)."""
    enc = _detect_encoding(conteudo)
    texto = conteudo.decode(enc)

    for sep in [';', ',', '\t']:
        try:
            df = pd.read_csv(io.StringIO(texto), sep=sep, engine='python')
            if len(df.columns) >= 4:
                break
        except Exception:
            continue
    else:
        raise ValueError('Não foi possível ler o ficheiro CSV XTB.')

    cols = [c.strip().lower() for c in df.columns]
    df.columns = cols
    return df


def _parse_xtb_date(time_val):
    """Parse de data da XTB — suporta datetime objects e strings."""
    from datetime import datetime as dt_cls

    if pd.isna(time_val):
        return None

    # Se já é um datetime/Timestamp do pandas
    if hasattr(time_val, 'strftime'):
        return time_val.strftime('%Y-%m-%d')

    time_str = str(time_val).strip()
    for fmt in ['%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M:%S.%f', '%Y-%m-%d',
                 '%d.%m.%Y %H:%M:%S', '%d.%m.%Y', '%d/%m/%Y %H:%M:%S', '%d/%m/%Y']:
        try:
            return dt_cls.strptime(time_str, fmt).strftime('%Y-%m-%d')
        except ValueError:
            continue
    return time_str[:10] if len(time_str) >= 10 else None
