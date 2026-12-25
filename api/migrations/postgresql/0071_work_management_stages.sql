-- 工作管理阶段与任务面板统一为五个：待执行、处理中、待跟进、待验收、已完成；待跟进可写明原因。
-- 回滚：删除 follow_up 列与下方两个约束，把「处理中」「待跟进」改回「进行中」，再还原 0070 的四状态约束。
ALTER TABLE work_management_tasks DROP CONSTRAINT work_management_tasks_stage_check;
UPDATE work_management_tasks SET stage='处理中' WHERE stage='进行中';
ALTER TABLE work_management_tasks ADD CONSTRAINT work_management_tasks_stage_check
    CHECK (stage IN ('待执行','处理中','待跟进','待验收','已完成'));
-- 停下来的原因，如「等物业回复」；只在待跟进阶段保留。
ALTER TABLE work_management_tasks ADD COLUMN follow_up text NOT NULL DEFAULT '' CHECK (length(follow_up) <= 30);
ALTER TABLE work_management_tasks ADD CONSTRAINT work_management_tasks_follow_up_stage_check
    CHECK (follow_up = '' OR stage = '待跟进');
