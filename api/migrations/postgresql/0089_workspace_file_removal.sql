-- 资料库里的文件可以删除、可以撤销：先记下删除时间，一天后内容才清掉，名字留着给聊天记录用。
-- 回滚：DROP INDEX workspace_files_removed; ALTER TABLE workspace_files DROP COLUMN removed_at;
ALTER TABLE workspace_files ADD COLUMN removed_at text;
CREATE INDEX workspace_files_removed ON workspace_files(owner_id,removed_at) WHERE removed_at IS NOT NULL;
