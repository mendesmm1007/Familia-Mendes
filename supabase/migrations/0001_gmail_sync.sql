-- Ingestão automática de extractos via Gmail (OAuth2 + fila de preview).
-- Cria: tokens OAuth do Gmail (singleton) e a fila de importações pendentes.

-- ── Tokens OAuth do Gmail ──
-- Linha única (id=1). refresh_token é o segredo durável; access_token+expiry
-- são cache para evitar um refresh por corrida do poller.
CREATE TABLE IF NOT EXISTS gmail_oauth (
  id            integer PRIMARY KEY DEFAULT 1,
  email         text NOT NULL,
  refresh_token text NOT NULL,
  access_token  text,
  expiry        timestamptz,
  scope         text NOT NULL DEFAULT '',
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gmail_oauth_singleton CHECK (id = 1)
);

-- ── Fila de importações pendentes (preview por confirmar) ──
-- Cada linha = um anexo detectado num email. O utilizador revê e confirma/rejeita.
CREATE TABLE IF NOT EXISTS importacoes_pendentes (
  id               bigserial PRIMARY KEY,
  gmail_message_id text NOT NULL,
  gmail_attach_id  text,
  remetente        text,
  assunto          text,
  recebido_em      timestamptz,
  nome_ficheiro    text NOT NULL,
  hash_ficheiro    text NOT NULL,
  banco_inferido   text,
  conta_sugerida   text,
  payload_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  estado           text NOT NULL DEFAULT 'pendente'
                   CHECK (estado IN ('pendente', 'confirmada', 'rejeitada', 'erro')),
  erro_msg         text,
  importacao_id    bigint,
  criada_em        timestamptz NOT NULL DEFAULT now(),
  decidida_em      timestamptz
);

-- Idempotência do cron com suporte a multi-anexo: o mesmo email pode trazer
-- vários anexos (hashes distintos), mas reprocessar a mesma corrida não duplica.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pend_msg_hash
  ON importacoes_pendentes (gmail_message_id, hash_ficheiro);
-- Query da fila de revisão.
CREATE INDEX IF NOT EXISTS idx_pend_estado
  ON importacoes_pendentes (estado, criada_em DESC);
-- Dedup cruzado por ficheiro (mesmo PDF em dois emails / contra importacoes).
CREATE INDEX IF NOT EXISTS idx_pend_hash
  ON importacoes_pendentes (hash_ficheiro);
