-- 都审完以后 AI 自动排名单：排到哪一步、没排成的原因、什么时候排好的。
ALTER TABLE airesults_periods ADD COLUMN award_status text NOT NULL DEFAULT '' CHECK (award_status IN ('', 'queued', 'running', 'done', 'failed'));
ALTER TABLE airesults_periods ADD COLUMN award_error text NOT NULL DEFAULT '';
ALTER TABLE airesults_periods ADD COLUMN award_at text;
ALTER TABLE airesults_periods ADD COLUMN award_by text REFERENCES identity_users(id) ON DELETE SET NULL;
-- 几位评审人看法不同时，AI 选了谁的分、为什么；picked 仍是现在用的那份。
ALTER TABLE airesults_reviews ADD COLUMN pick_ai text NOT NULL DEFAULT '';
ALTER TABLE airesults_reviews ADD COLUMN pick_why text NOT NULL DEFAULT '';
-- 终审还没确定时再提醒一次。
ALTER TABLE airesults_periods ADD COLUMN final_reminded_at text;
-- 还没审完的评审人，上次提醒是什么时候。
ALTER TABLE airesults_period_reviewers ADD COLUMN reminded_at text;
-- 几分到哪一档 {"1":分数,"2":…,"3":…,"fix":…}，fix 以上没到三档的算补材料可能获奖。没填时页面不分组，换了用谁的分也不自动重排。
ALTER TABLE airesults_review_rules ADD COLUMN lines jsonb NOT NULL DEFAULT '{}';
