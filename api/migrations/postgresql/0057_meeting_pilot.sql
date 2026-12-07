ALTER TABLE identity_users DROP CONSTRAINT identity_users_disabled_workbenches_check;
ALTER TABLE identity_users ADD CHECK (disabled_workbenches <@ ARRAY['procurement','research','sales','management','meetings']::text[]);

CREATE TABLE meeting_project (id text PRIMARY KEY, name text NOT NULL);
INSERT INTO meeting_project VALUES ('pilot', '会议试点项目');
CREATE TABLE meeting (
    id text PRIMARY KEY, project_id text NOT NULL REFERENCES meeting_project,
    title text NOT NULL, date date NOT NULL, source text NOT NULL, status text NOT NULL DEFAULT 'ready',
    media_ref bytea, duration double precision, deleted_at timestamptz
);
CREATE INDEX meeting_project_date ON meeting(project_id, date DESC) WHERE deleted_at IS NULL;
CREATE TABLE meeting_cue (
    meeting_id text NOT NULL REFERENCES meeting, seq integer NOT NULL,
    speaker_account_id text REFERENCES identity_users, speaker_label text NOT NULL,
    t_start double precision CHECK (t_start >= 0), words text NOT NULL,
    PRIMARY KEY (meeting_id, seq)
);
CREATE TABLE meeting_task (
    id text PRIMARY KEY, meeting_id text NOT NULL REFERENCES meeting, title text NOT NULL,
    owner_id text REFERENCES identity_users, due timestamp, reviewer_id text REFERENCES identity_users,
    mode text NOT NULL CHECK (mode IN ('direct','confirm')),
    status text NOT NULL CHECK (status IN ('draft','pending','adjustment','active','blocked','acceptance','done')),
    cue_meeting_id text NOT NULL, cue_seq integer NOT NULL,
    version integer NOT NULL DEFAULT 1, deleted_at timestamptz,
    proposed_due timestamp, helper_id text REFERENCES identity_users,
    CHECK (meeting_id = cue_meeting_id),
    FOREIGN KEY (cue_meeting_id,cue_seq) REFERENCES meeting_cue,
    CHECK (status = 'draft' OR (owner_id IS NOT NULL AND due IS NOT NULL AND deleted_at IS NULL)),
    CHECK (owner_id <> reviewer_id), CHECK (date_trunc('hour',due) = due)
);
CREATE INDEX meeting_task_meeting ON meeting_task(meeting_id);
CREATE TABLE meeting_task_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, task_id text NOT NULL REFERENCES meeting_task,
    kind text NOT NULL, actor_id text NOT NULL REFERENCES identity_users,
    payload jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_task_event_history ON meeting_task_event(task_id,id);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON meeting_task_event
    FOR EACH ROW EXECUTE FUNCTION reconciliation_immutable();
