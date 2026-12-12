-- A pre-0053 canonical keychain reference is a saved connection. Give it a
-- starting generation without attributing any previous inventory to that key.
-- No key lookup, account approval or paid test is implied. Do not bless an
-- interrupted OS operation or a nonstandard reference.
UPDATE llm_providers SET native_binding_revision = 1
WHERE native_binding_revision = 0 AND native_binding_pending = 0
  AND name IN ('openai', 'anthropic', 'deepseek', 'gemini')
  AND api_key_keychain_ref = name || ':default';
