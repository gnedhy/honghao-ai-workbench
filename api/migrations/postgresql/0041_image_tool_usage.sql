ALTER TABLE ai_request_usage DROP CONSTRAINT ai_request_usage_purpose_check;
ALTER TABLE ai_request_usage ADD CONSTRAINT ai_request_usage_purpose_check CHECK(purpose IN ('foreground','compaction','title','memory','test','web_search','web_fetch','web_image_search'));
