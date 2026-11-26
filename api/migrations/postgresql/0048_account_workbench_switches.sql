-- Store account-specific pauses independently of the assigned workbench roles.
ALTER TABLE identity_users ADD COLUMN disabled_workbenches text[] NOT NULL DEFAULT '{}'
    CHECK (disabled_workbenches <@ ARRAY['procurement','research','sales','management']::text[]);
