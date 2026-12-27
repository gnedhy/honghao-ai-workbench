-- 主管理员：只有这一位能分配系统管理员。最早的系统管理员自动成为主管理员。
-- 回滚：ALTER TABLE identity_users DROP COLUMN is_owner;
ALTER TABLE identity_users ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
UPDATE identity_users SET is_owner=true WHERE id=(SELECT id FROM identity_users WHERE access_level=5 ORDER BY _order LIMIT 1);
ALTER TABLE identity_users ADD CONSTRAINT identity_users_owner_is_admin CHECK (NOT is_owner OR access_level=5);
CREATE UNIQUE INDEX identity_users_one_owner ON identity_users (is_owner) WHERE is_owner;
