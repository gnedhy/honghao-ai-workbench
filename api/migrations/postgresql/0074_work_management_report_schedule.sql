-- 每周总结的定时写稿，全团队一份设置，默认关。
-- 回滚：DROP TABLE work_management_report_schedule;
CREATE TABLE work_management_report_schedule (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    enabled boolean NOT NULL DEFAULT false,
    -- 1 是周一，7 是周日；时间按北京时间。
    weekday integer NOT NULL DEFAULT 5 CHECK (weekday BETWEEN 1 AND 7),
    at_time text NOT NULL DEFAULT '17:00' CHECK (at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    -- 最后改设置的人，自动写用这个账号的 AI。
    user_id text REFERENCES identity_users(id) ON DELETE SET NULL,
    -- 设置从什么时候起算；在这之前的时间点不补写。
    set_at text NOT NULL,
    -- 已经处理过的那一周（写了，或因有人改过而跳过），同一周只处理一次。
    last_week text
);
