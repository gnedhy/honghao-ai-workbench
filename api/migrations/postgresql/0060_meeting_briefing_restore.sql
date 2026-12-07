-- A data-only restore copies projects and their current briefings in one transaction.
ALTER TABLE meeting_project
    ALTER CONSTRAINT meeting_project_id_current_briefing_id_current_briefing_ve_fkey
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE meeting_briefing
    ALTER CONSTRAINT meeting_briefing_project_id_fkey DEFERRABLE INITIALLY DEFERRED;
