-- 在团队项目里新建聊天：每人在一个团队项目下有一份自己的聊天，只有本人能看。
-- 回滚：UPDATE projects SET removed=true WHERE team_id IS NOT NULL; ALTER TABLE projects DROP COLUMN team_id;
ALTER TABLE projects ADD COLUMN team_id text REFERENCES work_management_projects(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX projects_team ON projects(owner_id,team_id) WHERE team_id IS NOT NULL;
