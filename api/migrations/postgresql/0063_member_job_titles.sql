-- 成员职位：取自企业微信通讯录的「职务」，下次同步时写入；只加可为空的字段，不动已有数据。
ALTER TABLE wecom_members ADD COLUMN job_title text;
