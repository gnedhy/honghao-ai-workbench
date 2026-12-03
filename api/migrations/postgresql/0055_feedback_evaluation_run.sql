ALTER TABLE answer_feedback ADD COLUMN evaluation_run_id text REFERENCES task_runs(id) ON DELETE SET NULL;
