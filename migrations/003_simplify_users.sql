-- Authentik is the only identity provider: the local username/password login is gone.
ALTER TABLE users
    DROP COLUMN IF EXISTS password_hash;

-- A deleted account is no longer blocked: if the same Authentik user logs in again
-- (because their Authentik login was not deleted), they start with an empty account.
DROP TABLE IF EXISTS disabled_authentik_subjects;
