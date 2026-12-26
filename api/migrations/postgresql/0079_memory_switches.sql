-- 个人记忆拆成三个开关：memory_enabled 从对话里记住、memory_use 回答时参考记忆、history_search 参考以前的对话。
-- 原来关掉个人记忆的人，新开关也保持关闭。
-- 回滚：ALTER TABLE personalizations DROP COLUMN memory_use, DROP COLUMN history_search;
ALTER TABLE personalizations ADD COLUMN memory_use boolean NOT NULL DEFAULT true, ADD COLUMN history_search boolean NOT NULL DEFAULT true;
UPDATE personalizations SET memory_use = false, history_search = false WHERE NOT memory_enabled;
