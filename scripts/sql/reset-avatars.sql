-- 一次性清理：删掉企业微信同步来的头像，给还没有头像的账号随机分配一个预设头像（1–100）。
-- 只在迁移 0061 之后执行一次；重复执行不会覆盖成员自己选过的头像。
BEGIN;
DELETE FROM wecom_avatars;
UPDATE identity_users SET avatar_id = 1 + floor(random() * 100)::int WHERE avatar_id IS NULL;
SELECT (SELECT count(*) FROM wecom_avatars) AS wecom_avatars_left,
       (SELECT count(*) FROM identity_users WHERE avatar_id IS NULL) AS users_without_avatar;
COMMIT;
