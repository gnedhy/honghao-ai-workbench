CREATE TABLE meeting_briefing (
    id text PRIMARY KEY,
    project_id text NOT NULL REFERENCES meeting_project,
    version integer NOT NULL CHECK (version > 0),
    status text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','published','discarded')),
    window_from date NOT NULL,
    window_to date NOT NULL CHECK (window_to >= window_from),
    sections jsonb NOT NULL,
    evidence jsonb NOT NULL,
    source_hash text NOT NULL,
    generated_at timestamptz NOT NULL DEFAULT now(),
    decided_by text REFERENCES identity_users,
    decided_at timestamptz,
    CHECK ((status = 'suggested' AND decided_by IS NULL AND decided_at IS NULL)
        OR (status <> 'suggested' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
    UNIQUE (project_id, version),
    UNIQUE (project_id, id, version)
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON meeting_briefing
    FOR EACH ROW WHEN (OLD.status IN ('published','discarded')) EXECUTE FUNCTION reconciliation_immutable();

ALTER TABLE meeting_project
    ADD COLUMN current_briefing_id text,
    ADD COLUMN current_briefing_version integer NOT NULL DEFAULT 0,
    ADD CHECK ((current_briefing_id IS NULL) = (current_briefing_version = 0)),
    ADD FOREIGN KEY (id,current_briefing_id,current_briefing_version)
        REFERENCES meeting_briefing (project_id,id,version);

CREATE TABLE meeting_notification (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id text NOT NULL REFERENCES meeting_project,
    recipient_id text NOT NULL REFERENCES identity_users,
    kind text NOT NULL CHECK (kind IN ('assigned','due_soon','overdue','overdue_escalate',
        'owner_unavailable','adjust_request','help','review','returned','briefing_ready')),
    task_id text REFERENCES meeting_task,
    briefing_id text REFERENCES meeting_briefing,
    title text NOT NULL,
    body text NOT NULL,
    dedupe_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    CHECK ((task_id IS NULL) <> (briefing_id IS NULL)),
    UNIQUE(project_id,recipient_id,kind,dedupe_key)
);
CREATE INDEX meeting_notification_inbox ON meeting_notification (project_id,recipient_id,id DESC);
CREATE VIEW meeting_eligible_recipient AS
    SELECT u.id,u.display_name,u._order,s.access_level
    FROM identity_users u JOIN identity_user_scopes s ON u.id=s.user_id
    WHERE s.scope_id='meetings' AND s.access_level>=2 AND u.is_active=1
      AND NOT ('meetings'=ANY(u.disabled_workbenches));
