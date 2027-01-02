-- 步骤和进展分开：step 是计划要做的几步，其余是进展。任务也能直接带文件。
-- 回滚：ALTER TABLE work_management_subtasks DROP COLUMN step; ALTER TABLE work_management_tasks DROP COLUMN files;
ALTER TABLE work_management_subtasks ADD COLUMN step boolean NOT NULL DEFAULT false;
-- 附件编号，对应 work_management_files；是不是这件任务的，由应用层校验。
ALTER TABLE work_management_tasks ADD COLUMN files text[] NOT NULL DEFAULT '{}';
