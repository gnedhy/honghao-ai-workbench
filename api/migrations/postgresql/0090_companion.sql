-- 主页上的搭子和对本人的称呼，跟着账号走，只有本人读得到。
-- companion 为空表示还没选过，第一次打开时请本人选；none 是选过「先不要搭子」。
-- welcomed 是第一次进来的介绍看过没有。
-- 回滚：ALTER TABLE identity_users DROP COLUMN companion, DROP COLUMN nickname, DROP COLUMN welcomed;
ALTER TABLE identity_users ADD COLUMN companion text CHECK (companion IN ('owl','cat','none'));
ALTER TABLE identity_users ADD COLUMN nickname text NOT NULL DEFAULT '' CHECK (length(nickname) <= 12);
ALTER TABLE identity_users ADD COLUMN welcomed boolean NOT NULL DEFAULT false;
