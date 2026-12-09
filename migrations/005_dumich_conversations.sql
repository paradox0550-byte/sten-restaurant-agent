-- Durable, actor-scoped conversation history for the existing DUMICH agent API.
-- Apply through the reviewed Dev migration process before enabling conversation routes.
CREATE TABLE IF NOT EXISTS dumich_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'Новый диалог',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, tenant_id, actor_id)
);

CREATE INDEX IF NOT EXISTS dumich_conversations_actor_recent
  ON dumich_conversations (tenant_id, actor_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS dumich_conversation_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id UUID NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 12000),
  trace_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (conversation_id, tenant_id, actor_id)
    REFERENCES dumich_conversations (id, tenant_id, actor_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS dumich_conversation_messages_recent
  ON dumich_conversation_messages (tenant_id, conversation_id, id);

-- Enforce tenant isolation for conversation data at the database boundary.
-- The API sets app.tenant_id inside each short-lived transaction.
ALTER TABLE dumich_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_conversations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON dumich_conversations;
CREATE POLICY tenant_isolation ON dumich_conversations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE dumich_conversation_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE dumich_conversation_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON dumich_conversation_messages;
CREATE POLICY tenant_isolation ON dumich_conversation_messages
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
