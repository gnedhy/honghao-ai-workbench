ALTER TABLE meeting_task
    ALTER COLUMN cue_meeting_id DROP NOT NULL,
    ALTER COLUMN cue_seq DROP NOT NULL,
    DROP CONSTRAINT meeting_task_cue_meeting_id_cue_seq_fkey,
    ADD FOREIGN KEY (cue_meeting_id, cue_seq) REFERENCES meeting_cue MATCH FULL,
    ADD COLUMN adjustment_from text CHECK (adjustment_from IN ('pending','active','blocked'));

CREATE OR REPLACE VIEW meeting_eligible_recipient AS
    SELECT u.id,u.display_name,u._order,coalesce(m.access_level,1) AS access_level
    FROM identity_users u LEFT JOIN identity_user_scopes m ON m.user_id=u.id AND m.scope_id='meetings'
    WHERE u.is_active=1 AND NOT ('meetings'=ANY(u.disabled_workbenches)) AND
      (m.access_level>=2 OR (m.user_id IS NULL AND EXISTS (
          SELECT 1 FROM identity_user_scopes s WHERE s.user_id=u.id AND s.access_level>=2
          AND s.scope_id IN ('procurement','research','sales','management')
          AND NOT (s.scope_id=ANY(u.disabled_workbenches)))));

ALTER TABLE meeting_notification DROP CONSTRAINT meeting_notification_kind_check,
    ADD CHECK (kind IN ('assigned','due_soon','overdue','overdue_escalate','owner_unavailable',
        'adjust_request','rescheduled','help','review','returned','briefing_ready'));

ALTER TABLE meeting_project ADD COLUMN briefing_revision integer NOT NULL DEFAULT 0;
UPDATE meeting_project SET briefing_revision=current_briefing_version;
CREATE TABLE meeting_briefing_withdrawal (
    briefing_id text PRIMARY KEY REFERENCES meeting_briefing,
    actor_id text NOT NULL REFERENCES identity_users,
    withdrawn_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON meeting_briefing_withdrawal
    FOR EACH ROW EXECUTE FUNCTION reconciliation_immutable();
CREATE VIEW meeting_briefing_visibility AS
    SELECT b.*,w.briefing_id IS NOT NULL AS withdrawn
    FROM meeting_briefing b LEFT JOIN meeting_briefing_withdrawal w ON w.briefing_id=b.id;
