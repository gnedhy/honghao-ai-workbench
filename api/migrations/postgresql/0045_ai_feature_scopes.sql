-- Preserve access that AI-enabled employees already had before per-feature grants.
-- CRM and MES require explicit assignments.
INSERT INTO identity_user_scopes (user_id, scope_id, access_level)
SELECT u.id, s.scope_id, 2 FROM identity_users u
CROSS JOIN (VALUES ('tasks'), ('library'), ('skills')) AS s(scope_id)
WHERE u.ai_enabled = 1 AND u.access_level <> 5
ON CONFLICT (user_id, scope_id) DO NOTHING;
