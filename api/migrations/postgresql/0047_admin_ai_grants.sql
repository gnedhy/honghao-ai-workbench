-- Existing administrators keep their effective grants until their account is edited.
ALTER TABLE identity_users ADD COLUMN admin_ai_customized boolean NOT NULL DEFAULT false;
