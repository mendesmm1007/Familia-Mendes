from datetime import datetime, date
from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


class Categoria(db.Model):
    __tablename__ = 'categorias'

    id = db.Column(db.Integer, primary_key=True)
    nome = db.Column(db.String(100), nullable=False)
    tipo = db.Column(db.String(10), nullable=False)  # 'entrada' | 'saida'
    cor = db.Column(db.String(7), nullable=False, default='#6366f1')
    icone = db.Column(db.String(10), nullable=False, default='📦')
    sistema = db.Column(db.Boolean, default=False, nullable=False)
    fixa = db.Column(db.Boolean, default=False, nullable=False)
    camada_maslow = db.Column(db.Integer, nullable=False, default=3)  # 1-5
    peso_hedonico = db.Column(db.Float, nullable=False, default=0.5)  # 0=utilitário, 1=hedónico
    grupo = db.Column(db.String(40), nullable=True)
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)

    # Relação definida em Transacao com lazy='joined' para evitar N+1 queries.
    # Não definir backref aqui — evita conflito com a relação explícita.

    def to_dict(self):
        return {
            'id': self.id,
            'nome': self.nome,
            'tipo': self.tipo,
            'cor': self.cor,
            'icone': self.icone,
            'sistema': bool(self.sistema),
            'fixa': bool(self.fixa),
            'camada_maslow': self.camada_maslow,
            'peso_hedonico': self.peso_hedonico,
            'grupo': self.grupo,
        }


class NarrativaMensal(db.Model):
    """Cache da narrativa Claude por mês — gera-se uma vez/mês, fica em DB."""
    __tablename__ = 'narrativas_mensais'

    id = db.Column(db.Integer, primary_key=True)
    ano_mes = db.Column(db.String(7), nullable=False, unique=True, index=True)
    texto = db.Column(db.Text, nullable=False)
    modelo = db.Column(db.String(50), nullable=True)
    custo_usd = db.Column(db.Float, nullable=True)
    contexto_hash = db.Column(db.String(64), nullable=True)
    gerada_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'ano_mes': self.ano_mes,
            'texto': self.texto,
            'modelo': self.modelo,
            'gerada_em': self.gerada_em.isoformat() if self.gerada_em else None,
        }


class DocumentoWorkolic(db.Model):
    """Arquivo de relatórios PDF do Workolic (Patreon) — sem resumo nem extracção."""
    __tablename__ = 'documentos_workolic'

    id = db.Column(db.Integer, primary_key=True)
    nome_ficheiro = db.Column(db.String(300), nullable=False)
    hash_ficheiro = db.Column(db.String(64), nullable=True, unique=True)
    ficheiro_path = db.Column(db.String(512), nullable=True)  # chave no Supabase Storage (bucket 'extratos', prefixo workolic/); só prod
    criado_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'id': self.id,
            'nome_ficheiro': self.nome_ficheiro,
            'criado_em': self.criado_em.strftime('%d/%m/%Y %H:%M') if self.criado_em else None,
            'tem_ficheiro': bool(self.ficheiro_path),
        }


class OrcamentoCategoria(db.Model):
    """Limite mensal de gastos por categoria (em cêntimos)."""
    __tablename__ = 'orcamentos_categoria'

    id = db.Column(db.Integer, primary_key=True)
    ano_mes = db.Column(db.String(7), nullable=False, index=True)  # 'YYYY-MM'
    categoria_id = db.Column(db.Integer, db.ForeignKey('categorias.id'), nullable=False)
    limite_centimos = db.Column(db.Integer, nullable=False, default=0)
    criado_em = db.Column(db.DateTime, default=datetime.utcnow)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    __table_args__ = (db.UniqueConstraint('ano_mes', 'categoria_id', name='uq_orcamento_mes_cat'),)

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'id': self.id,
            'ano_mes': self.ano_mes,
            'categoria_id': self.categoria_id,
            'limite': centimos_to_eur(self.limite_centimos),
            'limite_centimos': self.limite_centimos,
        }


class RegraCategoria(db.Model):
    """Regra aprendida descritivo→categoria. Cache local para evitar re-chamadas à API."""
    __tablename__ = 'regras_categoria'

    id = db.Column(db.Integer, primary_key=True)
    padrao_norm = db.Column(db.String(300), nullable=False, unique=True, index=True)
    categoria_id = db.Column(db.Integer, db.ForeignKey('categorias.id'), nullable=False)
    origem = db.Column(db.String(20), nullable=False, default='claude')  # 'keyword'|'aprendida'|'claude'|'manual'
    confianca = db.Column(db.Integer, nullable=False, default=80)
    vezes_aplicada = db.Column(db.Integer, nullable=False, default=0)
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)
    atualizada_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'id': self.id,
            'padrao_norm': self.padrao_norm,
            'categoria_id': self.categoria_id,
            'origem': self.origem,
            'confianca': self.confianca,
            'vezes_aplicada': self.vezes_aplicada,
        }


class Transacao(db.Model):
    __tablename__ = 'transacoes'

    id = db.Column(db.Integer, primary_key=True)
    data = db.Column(db.Date, nullable=False, default=date.today, index=True)
    descricao = db.Column(db.String(300), nullable=False)
    valor = db.Column(db.Integer, nullable=False)  # cêntimos (positivo=entrada, negativo=saída)
    categoria_id = db.Column(db.Integer, db.ForeignKey('categorias.id'), nullable=True, index=True)
    conta = db.Column(db.String(30), nullable=False, default='manual', index=True)
    notas = db.Column(db.Text, nullable=True)
    importada = db.Column(db.Boolean, default=False)
    importacao_id = db.Column(db.Integer, db.ForeignKey('importacoes.id', ondelete='SET NULL'), nullable=True)
    tipo = db.Column(db.String(15), nullable=False, default='normal', index=True)  # 'normal' | 'ajuste'
    factura_cartao_id = db.Column(db.Integer, db.ForeignKey('facturas_cartao.id', ondelete='SET NULL'), nullable=True, index=True)
    transferencia_par_id = db.Column(db.Integer, db.ForeignKey('transacoes.id', ondelete='SET NULL'), nullable=True, index=True)
    estado_transferencia = db.Column(db.String(20), nullable=True, index=True)  # None | 'confirmada' | 'pendente' | 'rejeitada'
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)

    # lazy='joined' — 1 query com JOIN em vez de N queries separadas ao aceder t.categoria
    categoria = db.relationship('Categoria', foreign_keys=[categoria_id], lazy='joined')

    @property
    def montante(self) -> float:
        """Valor absoluto em EUR (para lógica de display)."""
        from .services.money import centimos_to_eur
        return centimos_to_eur(abs(self.valor))

    @property
    def is_entrada(self) -> bool:
        return self.valor > 0

    @property
    def is_saida(self) -> bool:
        return self.valor < 0

    def to_dict(self):
        return {
            'id': self.id,
            'data': self.data.isoformat(),
            'descricao': self.descricao,
            'valor': self.valor,
            'categoria_id': self.categoria_id,
            'categoria_nome': self.categoria.nome if self.categoria else None,
            'categoria_cor': self.categoria.cor if self.categoria else None,
            'categoria_icone': self.categoria.icone if self.categoria else None,
            'conta': self.conta,
            'notas': self.notas,
            'importada': self.importada,
            'tipo': self.tipo,
            'factura_cartao_id': self.factura_cartao_id,
            'transferencia_par_id': self.transferencia_par_id,
            'estado_transferencia': self.estado_transferencia,
        }


class SnapshotSaldo(db.Model):
    """Histórico de saldos por conta — cada extracto importado fica gravado.
    A reconciliação tridimensional usa estes pontos como verdades fixas.
    """
    __tablename__ = 'snapshots_saldo'

    id = db.Column(db.Integer, primary_key=True)
    conta = db.Column(db.String(30), nullable=False, index=True)
    data = db.Column(db.Date, nullable=False, index=True)
    saldo_centimos = db.Column(db.Integer, nullable=False)
    origem = db.Column(db.String(20), nullable=False, default='extracto')  # 'extracto'|'manual'|'reconciliacao'
    importacao_id = db.Column(db.Integer, db.ForeignKey('importacoes.id', ondelete='SET NULL'), nullable=True)
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'id': self.id,
            'conta': self.conta,
            'data': self.data.isoformat(),
            'saldo': centimos_to_eur(self.saldo_centimos),
            'saldo_centimos': self.saldo_centimos,
            'origem': self.origem,
            'importacao_id': self.importacao_id,
        }


class FacturaCartao(db.Model):
    """Ciclo mensal de um cartão de crédito.
    Agrupa as utilizações desse mês e é emparelhada com o pagamento na conta à ordem.
    """
    __tablename__ = 'facturas_cartao'

    id = db.Column(db.Integer, primary_key=True)
    cartao = db.Column(db.String(30), nullable=False, index=True)
    data_fecho = db.Column(db.Date, nullable=False, index=True)
    data_debito = db.Column(db.Date, nullable=True)
    valor_centimos = db.Column(db.Integer, nullable=False, default=0)
    valor_pago_centimos = db.Column(db.Integer, nullable=False, default=0)
    estado = db.Column(db.String(20), nullable=False, default='fechada')  # 'aberta'|'fechada'|'parcialmente_paga'|'paga'
    transacao_pagamento_id = db.Column(db.Integer, db.ForeignKey('transacoes.id', ondelete='SET NULL'), nullable=True)
    importacao_id = db.Column(db.Integer, db.ForeignKey('importacoes.id', ondelete='SET NULL'), nullable=True)
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)

    transacoes = db.relationship('Transacao', backref='factura_cartao', lazy=True, foreign_keys='Transacao.factura_cartao_id')

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'id': self.id,
            'cartao': self.cartao,
            'data_fecho': self.data_fecho.isoformat(),
            'data_debito': self.data_debito.isoformat() if self.data_debito else None,
            'valor': centimos_to_eur(self.valor_centimos),
            'valor_centimos': self.valor_centimos,
            'estado': self.estado,
            'transacao_pagamento_id': self.transacao_pagamento_id,
        }


class EventoFinanceiro(db.Model):
    """Event store append-only. Fonte da verdade.
    Saldos, facturas e até as transacoes podem ser regenerados via replay().
    """
    __tablename__ = 'eventos_financeiros'

    id = db.Column(db.Integer, primary_key=True)
    tipo = db.Column(db.String(40), nullable=False, index=True)
    timestamp = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, index=True)
    data_evento = db.Column(db.Date, nullable=True, index=True)
    payload_json = db.Column(db.Text, nullable=False)
    hash_payload = db.Column(db.String(64), nullable=False, unique=True)
    source = db.Column(db.String(20), nullable=False, default='sistema')  # 'parser'|'manual'|'sistema'|'migracao'
    aplicado_em = db.Column(db.DateTime, nullable=True)

    def to_dict(self):
        import json
        return {
            'id': self.id,
            'tipo': self.tipo,
            'timestamp': self.timestamp.isoformat(),
            'data_evento': self.data_evento.isoformat() if self.data_evento else None,
            'payload': json.loads(self.payload_json),
            'source': self.source,
            'aplicado_em': self.aplicado_em.isoformat() if self.aplicado_em else None,
        }


class Ativo(db.Model):
    __tablename__ = 'ativos'

    id = db.Column(db.Integer, primary_key=True)
    ticker = db.Column(db.String(20), nullable=False, unique=True)
    nome = db.Column(db.String(200), nullable=False)
    tipo = db.Column(db.String(20), nullable=False)  # 'acao' | 'etf' | 'crypto' | 'materia_prima'
    moeda = db.Column(db.String(3), nullable=False, default='EUR')
    yahoo_ticker = db.Column(db.String(20), nullable=True)  # Override do ticker Yahoo Finance
    ativo = db.Column(db.Boolean, default=True)

    transacoes = db.relationship('TransacaoInvestimento', backref='ativo', lazy=True)
    precos = db.relationship('PrecoMercado', backref='ativo', lazy=True)

    def to_dict(self):
        return {
            'id': self.id,
            'ticker': self.ticker,
            'nome': self.nome,
            'tipo': self.tipo,
            'moeda': self.moeda,
            'yahoo_ticker': self.yahoo_ticker,
            'ativo': self.ativo,
        }


class TransacaoInvestimento(db.Model):
    __tablename__ = 'transacoes_investimento'

    id = db.Column(db.Integer, primary_key=True)
    ativo_id = db.Column(db.Integer, db.ForeignKey('ativos.id'), nullable=False)
    data = db.Column(db.Date, nullable=False)
    tipo = db.Column(db.String(10), nullable=False)  # 'compra' | 'venda'
    quantidade = db.Column(db.Float, nullable=False)
    preco_unitario = db.Column(db.Float, nullable=False)
    moeda = db.Column(db.String(3), nullable=False, default='EUR')
    comissao = db.Column(db.Float, nullable=False, default=0.0)
    notas = db.Column(db.Text, nullable=True)
    importacao_id = db.Column(db.Integer, db.ForeignKey('importacoes.id', ondelete='SET NULL'), nullable=True)
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'id': self.id,
            'ativo_id': self.ativo_id,
            'ticker': self.ativo.ticker if self.ativo else None,
            'data': self.data.isoformat(),
            'tipo': self.tipo,
            'quantidade': self.quantidade,
            'preco_unitario': self.preco_unitario,
            'moeda': self.moeda,
            'comissao': self.comissao,
            'notas': self.notas,
        }


class PrecoMercado(db.Model):
    __tablename__ = 'precos_mercado'

    id = db.Column(db.Integer, primary_key=True)
    ativo_id = db.Column(db.Integer, db.ForeignKey('ativos.id'), nullable=False)
    data = db.Column(db.Date, nullable=False)
    preco_fecho = db.Column(db.Float, nullable=False)
    moeda = db.Column(db.String(3), nullable=False, default='EUR')
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)


class SaldoConta(db.Model):
    """Saldo mais recente de cada conta bancária, extraído dos extratos.

    `saldo` (Float) mantido para retrocompatibilidade durante a migração;
    `saldo_centimos` (Int) é a fonte da verdade a partir da Fase 1.
    `tipo`: 'asset' (conta à ordem, poupança) | 'credit' (cartão de crédito).
    """
    __tablename__ = 'saldos_conta'

    id = db.Column(db.Integer, primary_key=True)
    conta = db.Column(db.String(30), nullable=False, unique=True)
    saldo = db.Column(db.Float, nullable=False, default=0)
    saldo_centimos = db.Column(db.Integer, nullable=False, default=0)
    tipo = db.Column(db.String(10), nullable=False, default='asset')  # 'asset' | 'credit'
    descritivo = db.Column(db.String(100), nullable=True)
    data_extrato = db.Column(db.Date, nullable=True)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    @property
    def saldo_eur(self) -> float:
        """Saldo em EUR (fonte da verdade = saldo_centimos)."""
        from .services.money import centimos_to_eur
        return centimos_to_eur(self.saldo_centimos)

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'conta': self.conta,
            'saldo': centimos_to_eur(self.saldo_centimos),
            'saldo_centimos': self.saldo_centimos,
            'tipo': self.tipo,
            'descritivo': self.descritivo,
            'data_extrato': self.data_extrato.isoformat() if self.data_extrato else None,
        }


class SaldoCorretora(db.Model):
    """Saldo disponível na corretora (dinheiro não investido)."""
    __tablename__ = 'saldos_corretora'

    id = db.Column(db.Integer, primary_key=True)
    corretora = db.Column(db.String(30), nullable=False, default='xtb')
    moeda = db.Column(db.String(3), nullable=False)  # 'EUR' | 'USD'
    saldo = db.Column(db.Float, nullable=False, default=0)  # em cêntimos não, em valor real
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'id': self.id,
            'corretora': self.corretora,
            'moeda': self.moeda,
            'saldo': self.saldo,
            'atualizado_em': self.atualizado_em.isoformat() if self.atualizado_em else None,
        }


class Importacao(db.Model):
    """Registo de ficheiros importados."""
    __tablename__ = 'importacoes'

    id = db.Column(db.Integer, primary_key=True)
    nome_ficheiro = db.Column(db.String(300), nullable=False)
    tipo = db.Column(db.String(20), nullable=False)  # 'extrato' | 'xtb'
    banco = db.Column(db.String(30), nullable=True)  # 'santander', 'bankinter', etc.
    num_transacoes = db.Column(db.Integer, nullable=False, default=0)
    hash_ficheiro = db.Column(db.String(64), nullable=True, unique=True)
    ficheiro_path = db.Column(db.String(512), nullable=True)  # chave no Supabase Storage (bucket 'extratos'); só prod
    importada_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        return {
            'id': self.id,
            'nome_ficheiro': self.nome_ficheiro,
            'tipo': self.tipo,
            'banco': self.banco,
            'num_transacoes': self.num_transacoes,
            'importada_em': self.importada_em.strftime('%d/%m/%Y %H:%M') if self.importada_em else None,
            'tem_ficheiro': bool(self.ficheiro_path),
        }


class Noticia(db.Model):
    __tablename__ = 'noticias'

    id = db.Column(db.Integer, primary_key=True)
    titulo = db.Column(db.String(500), nullable=False)
    resumo = db.Column(db.Text, nullable=True)
    fonte = db.Column(db.String(100), nullable=True)
    url = db.Column(db.String(500), nullable=True)
    data_publicacao = db.Column(db.DateTime, nullable=True)
    ativos_relacionados = db.Column(db.Text, nullable=True)  # JSON string
    criada_em = db.Column(db.DateTime, default=datetime.utcnow)


class ResumoDiario(db.Model):
    __tablename__ = 'resumos_diarios'

    id = db.Column(db.Integer, primary_key=True)
    data = db.Column(db.Date, nullable=False, unique=True)
    resumo_ia = db.Column(db.Text, nullable=False)
    ativos_incluidos = db.Column(db.Text, nullable=True)  # JSON string
    criado_em = db.Column(db.DateTime, default=datetime.utcnow)


class NetworthSnapshot(db.Model):
    """Snapshot mensal de rubricas de Net Worth (ativos e passivos).

    Cada linha = 1 rubrica num mês. Upsert por (mes, rubrica).
    """
    __tablename__ = 'networth_snapshots'
    __table_args__ = (
        db.UniqueConstraint('mes', 'rubrica', name='uq_networth_mes_rubrica'),
    )

    id = db.Column(db.Integer, primary_key=True)
    mes = db.Column(db.String(7), nullable=False, index=True)
    grupo = db.Column(db.String(10), nullable=False)
    rubrica = db.Column(db.String(80), nullable=False)
    valor_centimos = db.Column(db.Integer, nullable=False, default=0)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'id': self.id,
            'mes': self.mes,
            'grupo': self.grupo,
            'rubrica': self.rubrica,
            'valor': centimos_to_eur(self.valor_centimos),
            'valor_centimos': self.valor_centimos,
        }


class Objetivo(db.Model):
    """Objetivos financeiros. Chaves: 'fire', 'fundo_emergencia', 'net_worth_objetivo'."""
    __tablename__ = 'objetivos'

    id = db.Column(db.Integer, primary_key=True)
    chave = db.Column(db.String(40), nullable=False, unique=True, index=True)
    payload_json = db.Column(db.Text, nullable=False, default='{}')
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        import json
        return {
            'chave': self.chave,
            'payload': json.loads(self.payload_json),
        }


class Bem(db.Model):
    """Património próprio que a app não conhece (imóveis, veículos, poupanças
    externas, dívidas). Itens permanentes — somam ao net worth no valor actual.
    """
    __tablename__ = 'bens'

    id = db.Column(db.Integer, primary_key=True)
    nome = db.Column(db.String(120), nullable=False)
    grupo = db.Column(db.String(10), nullable=False)       # 'ativo' | 'passivo'
    categoria = db.Column(db.String(20), nullable=False)   # imovel|veiculo|poupanca|divida|outro
    valor_centimos = db.Column(db.Integer, nullable=False, default=0)
    data_inicio = db.Column(db.Date, nullable=True)                # desde quando conta na evolucao
    detalhes = db.Column(db.JSON, nullable=True)                   # valor comercial; condicoes do credito (amortizacao)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)

    def to_dict(self):
        from .services.money import centimos_to_eur
        return {
            'id': self.id,
            'nome': self.nome,
            'grupo': self.grupo,
            'categoria': self.categoria,
            'valor': centimos_to_eur(self.valor_centimos),
            'valor_centimos': self.valor_centimos,
            'data_inicio': self.data_inicio.isoformat() if self.data_inicio else None,
            'detalhes': self.detalhes,
        }


class ItemInventario(db.Model):
    """Artigo em stock em casa (despensa, frigorífico, congelador, arrumos)."""
    __tablename__ = 'itens_inventario'

    id = db.Column(db.Integer, primary_key=True)
    local = db.Column(db.String(60), nullable=False)
    categoria = db.Column(db.String(60), nullable=False)
    artigo = db.Column(db.String(150), nullable=False)
    quantidade = db.Column(db.Float, nullable=False, default=0)
    unidade = db.Column(db.String(40), nullable=False)
    quantidade_minima = db.Column(db.Float, nullable=True)
    estado = db.Column(db.String(10), nullable=False, default='OK')  # OK | Repor | Em falta
    notas = db.Column(db.Text, nullable=True)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    def calcular_estado(self):
        """Estado automático quando há mínimo definido; caso contrário mantém o valor manual."""
        if self.quantidade_minima is None:
            return self.estado
        if self.quantidade <= 0:
            return 'Em falta'
        if self.quantidade <= self.quantidade_minima:
            return 'Repor'
        return 'OK'

    def to_dict(self):
        return {
            'id': self.id,
            'local': self.local,
            'categoria': self.categoria,
            'artigo': self.artigo,
            'quantidade': self.quantidade,
            'unidade': self.unidade,
            'quantidade_minima': self.quantidade_minima,
            'estado': self.calcular_estado(),
            'notas': self.notas,
            'atualizado_em': self.atualizado_em.strftime('%d/%m/%Y %H:%M') if self.atualizado_em else None,
        }


class Receita(db.Model):
    """Receita usada no planeamento de refeições, com ingredientes associados."""
    __tablename__ = 'receitas'

    id = db.Column(db.Integer, primary_key=True)
    nome = db.Column(db.String(150), nullable=False)
    acompanhamento = db.Column(db.String(200), nullable=True)
    porcoes_base = db.Column(db.Integer, nullable=False, default=2)
    notas = db.Column(db.Text, nullable=True)
    link_cookidoo = db.Column(db.String(500), nullable=True)
    criado_em = db.Column(db.DateTime, default=datetime.utcnow)
    # Ficha completa (preenchida pela IA na Edge Function): passos em JSON e macros por porção
    passos = db.Column(db.Text, nullable=True)
    tempo_min = db.Column(db.Integer, nullable=True)
    kcal = db.Column(db.Integer, nullable=True)
    proteina_g = db.Column(db.Float, nullable=True)
    hidratos_g = db.Column(db.Float, nullable=True)
    gordura_g = db.Column(db.Float, nullable=True)
    equipamentos = db.Column(db.Text, nullable=True)

    ingredientes = db.relationship(
        'ReceitaIngrediente', backref='receita', cascade='all, delete-orphan',
        order_by='ReceitaIngrediente.id',
    )

    def to_dict(self, incluir_ingredientes=True):
        d = {
            'id': self.id,
            'nome': self.nome,
            'acompanhamento': self.acompanhamento,
            'porcoes_base': self.porcoes_base,
            'notas': self.notas,
            'link_cookidoo': self.link_cookidoo,
        }
        if incluir_ingredientes:
            d['ingredientes'] = [i.to_dict() for i in self.ingredientes]
        return d


class ReceitaIngrediente(db.Model):
    __tablename__ = 'receita_ingredientes'

    id = db.Column(db.Integer, primary_key=True)
    receita_id = db.Column(db.Integer, db.ForeignKey('receitas.id'), nullable=False)
    nome = db.Column(db.String(150), nullable=False)
    quantidade = db.Column(db.Float, nullable=False, default=0)
    unidade = db.Column(db.String(40), nullable=False)

    def to_dict(self):
        return {
            'id': self.id,
            'nome': self.nome,
            'quantidade': self.quantidade,
            'unidade': self.unidade,
        }


class RefeicaoPlaneada(db.Model):
    """Refeição atribuída a um dia do plano mensal. Pode ter receita ou ser texto livre."""
    __tablename__ = 'refeicoes_planeadas'

    id = db.Column(db.Integer, primary_key=True)
    data = db.Column(db.Date, nullable=False, index=True)
    tipo = db.Column(db.String(20), nullable=False)  # Almoço | Jantar
    receita_id = db.Column(db.Integer, db.ForeignKey('receitas.id'), nullable=True)
    nome_livre = db.Column(db.String(150), nullable=True)
    porcoes = db.Column(db.Integer, nullable=False, default=2)

    receita = db.relationship('Receita')

    def to_dict(self):
        return {
            'id': self.id,
            'data': self.data.isoformat() if self.data else None,
            'tipo': self.tipo,
            'receita_id': self.receita_id,
            'receita_nome': self.receita.nome if self.receita else None,
            'receita_acompanhamento': self.receita.acompanhamento if self.receita else None,
            'receita_link_cookidoo': self.receita.link_cookidoo if self.receita else None,
            'nome_livre': self.nome_livre,
            'porcoes': self.porcoes,
        }


class ItemListaCompras(db.Model):
    """Lista de compras corrente — gerada do plano de refeições ou adicionada à mão."""
    __tablename__ = 'itens_lista_compras'

    id = db.Column(db.Integer, primary_key=True)
    nome = db.Column(db.String(150), nullable=False)
    categoria = db.Column(db.String(60), nullable=True)
    quantidade = db.Column(db.Float, nullable=False, default=0)
    unidade = db.Column(db.String(40), nullable=True)
    origem = db.Column(db.String(10), nullable=False, default='manual')  # auto | manual
    comprado = db.Column(db.Boolean, nullable=False, default=False)
    criado_em = db.Column(db.DateTime, default=datetime.utcnow)
    comprado_em = db.Column(db.DateTime, nullable=True)

    def to_dict(self):
        return {
            'id': self.id,
            'nome': self.nome,
            'categoria': self.categoria,
            'quantidade': self.quantidade,
            'unidade': self.unidade,
            'origem': self.origem,
            'comprado': bool(self.comprado),
            'comprado_em': self.comprado_em.strftime('%d/%m/%Y %H:%M') if self.comprado_em else None,
        }


class CasaPreferencias(db.Model):
    """Preferências do plano de refeições (linha única, id=1). Listas guardadas em JSON."""
    __tablename__ = 'casa_preferencias'

    id = db.Column(db.Integer, primary_key=True)
    pessoas = db.Column(db.Integer, nullable=False, default=2)
    orcamento_semanal_centimos = db.Column(db.Integer, nullable=False, default=0)
    supermercado = db.Column(db.String(30), nullable=True)
    estilos = db.Column(db.Text, nullable=True)
    restricoes = db.Column(db.Text, nullable=True)
    alergias = db.Column(db.Text, nullable=True)
    proteinas = db.Column(db.Text, nullable=True)
    bloqueados = db.Column(db.Text, nullable=True)
    equipamentos = db.Column(db.Text, nullable=True)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)


class CasaPreco(db.Model):
    """Cache de preços por supermercado e ingrediente ('nome|unidade').

    custo = quantidade na receita x fator (unidades base por unidade da receita) x preco_base_centimos.
    fonte: 'site' (lido no site do supermercado), 'ia' (estimado) ou 'sem' (não resolvido).
    """
    __tablename__ = 'casa_precos'
    __table_args__ = (db.UniqueConstraint('supermercado', 'termo', name='uq_casa_precos_sm_termo'),)

    id = db.Column(db.Integer, primary_key=True)
    supermercado = db.Column(db.String(30), nullable=False)
    termo = db.Column(db.String(200), nullable=False)
    produto = db.Column(db.String(250), nullable=True)
    produto_id = db.Column(db.String(40), nullable=True)
    url = db.Column(db.String(500), nullable=True)
    preco_centimos = db.Column(db.Integer, nullable=True)
    preco_base_centimos = db.Column(db.Integer, nullable=False, default=0)
    unidade_base = db.Column(db.String(5), nullable=False, default='un')
    fator = db.Column(db.Float, nullable=False, default=0)
    fonte = db.Column(db.String(10), nullable=False)
    atualizado_em = db.Column(db.DateTime, default=datetime.utcnow)
