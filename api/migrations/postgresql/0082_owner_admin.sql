-- 主管理员：只有这一位能分配系统管理员。最早的系统管理员自动成为主管理员。
-- 回滚：ALTER TABLE identity_users DROP COLUMN is_owner;
ALTER TABLE identity_users ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
UPDATE identity_users SET is_owner=true WHERE id=(SELECT id FROM identity_users WHERE access_level=5 ORDER BY _order LIMIT 1);
ALTER TABLE identity_users ADD CONSTRAINT identity_users_owner_is_admin CHECK (NOT is_owner OR access_level=5);
CREATE UNIQUE INDEX identity_users_one_owner ON identity_users (is_owner) WHERE is_owner;

-- 初始密码或重设后的密码只能用来设定新密码，设好才能登录。从企业微信进入不受影响。
-- 回滚：ALTER TABLE identity_users DROP COLUMN must_change_password;
ALTER TABLE identity_users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

-- 临时密码 24 小时内有效；从企业微信进入的登录可以不填原密码重设密码。
-- 回滚：ALTER TABLE identity_users DROP COLUMN temporary_password_expires_at; ALTER TABLE identity_sessions DROP COLUMN via_wecom;
ALTER TABLE identity_users ADD COLUMN temporary_password_expires_at TEXT;
ALTER TABLE identity_sessions ADD COLUMN via_wecom boolean NOT NULL DEFAULT false;
