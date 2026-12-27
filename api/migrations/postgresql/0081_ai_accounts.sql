-- AI 使用的账号：名字后显示「AI」，部门由管理员指定，不跟企业微信通讯录走。
-- 回滚：ALTER TABLE identity_users DROP COLUMN is_ai;
ALTER TABLE identity_users ADD COLUMN is_ai boolean NOT NULL DEFAULT false;
ALTER TABLE identity_users ADD CONSTRAINT identity_users_ai_not_wecom CHECK (NOT is_ai OR wecom_userid IS NULL);
