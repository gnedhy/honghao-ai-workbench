ALTER TABLE task_runs ADD COLUMN native_sources jsonb NOT NULL DEFAULT '{}';
ALTER TABLE workspace_files ADD COLUMN layout_usage_id text REFERENCES ai_request_usage(id),
    ADD COLUMN layout_provider_file text;
ALTER TABLE ai_request_usage ADD COLUMN server_tool_use jsonb;
ALTER TABLE ai_request_usage DROP CONSTRAINT ai_request_usage_purpose_check;
ALTER TABLE ai_request_usage ADD CONSTRAINT ai_request_usage_purpose_check CHECK (purpose IN
    ('foreground','compaction','title','memory','test','web_search','web_fetch','web_image_search','business_query','document_parse'));
