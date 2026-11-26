-- Preserve existing plugin access without granting any new child or service.
INSERT INTO identity_user_scopes (user_id, scope_id, access_level)
SELECT DISTINCT user_id, 'plugins', 2 FROM identity_user_scopes
WHERE scope_id IN ('skills', 'crm', 'mes') AND access_level >= 2
ON CONFLICT (user_id, scope_id) DO NOTHING;

INSERT INTO identity_user_scopes (user_id, scope_id, access_level)
SELECT DISTINCT user_id, 'mcp', 2 FROM identity_user_scopes
WHERE scope_id IN ('crm', 'mes') AND access_level >= 2
ON CONFLICT (user_id, scope_id) DO NOTHING;
