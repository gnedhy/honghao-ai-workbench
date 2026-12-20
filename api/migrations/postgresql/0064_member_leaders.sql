-- 成员负责的部门：取自企业微信通讯录的「部门负责人」标记，下次同步时写入；只加字段，不动已有数据。
ALTER TABLE wecom_members ADD COLUMN leader_department_ids bigint[] NOT NULL DEFAULT '{}';
