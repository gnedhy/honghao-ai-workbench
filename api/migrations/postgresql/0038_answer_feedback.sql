CREATE TABLE answer_feedback (
 message_id text PRIMARY KEY REFERENCES conversation_messages(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
 vote text NOT NULL CHECK (vote IN ('up','down')),
 reason text NOT NULL DEFAULT '',
 note text NOT NULL DEFAULT '',
 updated_at text NOT NULL
);
CREATE INDEX answer_feedback_recent ON answer_feedback(updated_at DESC,message_id);
