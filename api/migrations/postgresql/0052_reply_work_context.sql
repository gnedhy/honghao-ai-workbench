CREATE TABLE ai_reply_work_contexts (
    conversation_id text PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    markdown text NOT NULL
);
