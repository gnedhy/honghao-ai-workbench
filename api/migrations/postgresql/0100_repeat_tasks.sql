-- 每周重复的任务：做完这一次，自动排下一周的。
-- 回滚：ALTER TABLE work_management_tasks DROP COLUMN repeat;
ALTER TABLE work_management_tasks ADD COLUMN repeat text NOT NULL DEFAULT '' CHECK (repeat IN ('', 'weekly'));
