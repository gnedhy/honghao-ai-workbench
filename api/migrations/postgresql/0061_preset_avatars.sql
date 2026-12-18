-- 统一预设头像：账号只记所选头像的编号（1–100），图片是前端的静态资源。
-- 只加字段，不动已有数据；清掉旧的企业微信头像、给老账号分配头像由 scripts/sql/reset-avatars.sql 另行执行。
ALTER TABLE identity_users ADD COLUMN avatar_id smallint CHECK (avatar_id BETWEEN 1 AND 100);
