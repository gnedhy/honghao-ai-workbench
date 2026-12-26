-- 团队工作的验收人，全团队一个；没选时谁都不能通过或退回。
-- 回滚：DROP TABLE work_management_reviewer;
CREATE TABLE work_management_reviewer (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    user_id text REFERENCES identity_users(id) ON DELETE SET NULL
);
