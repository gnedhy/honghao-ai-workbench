ALTER TABLE meeting_task
    ADD COLUMN initial_due timestamp,
    ADD COLUMN initial_owner_id text REFERENCES identity_users;

-- Draft edit events contain complete snapshots. Only snapshots before first dispatch qualify.
WITH first_dispatch AS (
    SELECT task_id, min(id) AS id FROM meeting_task_event WHERE kind = 'dispatch' GROUP BY task_id
), snapshots AS (
    SELECT d.task_id, snapshot.payload
    FROM first_dispatch d
    CROSS JOIN LATERAL (
        SELECT payload FROM meeting_task_event
        WHERE task_id = d.task_id AND id < d.id AND kind IN ('create', 'edit')
        ORDER BY id DESC LIMIT 1
    ) snapshot
)
UPDATE meeting_task t
SET initial_due = CASE WHEN pg_input_is_valid(s.payload->>'due', 'timestamp')
                       THEN (s.payload->>'due')::timestamp END,
    initial_owner_id = u.id
FROM snapshots s LEFT JOIN identity_users u ON u.id = s.payload->>'owner_id'
WHERE t.id = s.task_id;
