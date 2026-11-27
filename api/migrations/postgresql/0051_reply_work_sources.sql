-- A null query marks a source that also requires library access.
CREATE TABLE ai_reply_work_sources (
    conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    query_id text REFERENCES ai_business_queries(id)
);
CREATE INDEX ai_reply_work_conversation ON ai_reply_work_sources(conversation_id);
CREATE INDEX ai_reply_work_query ON ai_reply_work_sources(query_id);
