-- 团队工作的每周总结，一个团队一周一份。
-- 回滚：DROP TABLE work_management_reports;
CREATE TABLE work_management_reports (
    -- 这一周的周一，北京时间 YYYY-MM-DD。
    week text PRIMARY KEY CHECK (week ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND extract(isodow FROM week::date) = 1),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
    -- 每句：id、section、label、text、reason、source、tasks、basis（写的时候这些任务的样子）、deleted、before（可撤销的上一版）。
    sentences jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sentences) = 'array'),
    -- 写稿时交给 AI 的全部任务的样子，用来判断之后有没有变化。
    given jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(given) = 'object'),
    -- 正在写或上次没写成：id、kind、sentence、state、error、by、started_at；没有时为空。
    job jsonb,
    generated_at text,
    finalized_at text,
    finalized_by text REFERENCES identity_users(id) ON DELETE SET NULL,
    -- 定稿人账号删除后仍留姓名。
    finalized_name text NOT NULL DEFAULT '',
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at text NOT NULL,
    updated_at text NOT NULL,
    CHECK (status = 'draft' OR (generated_at IS NOT NULL AND finalized_at IS NOT NULL))
);
