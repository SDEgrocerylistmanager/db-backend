-- Authentik-backed accounts do not have a local password credential.
ALTER TABLE users
    ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE disabled_authentik_subjects (
    subject     text PRIMARY KEY,
    disabled_at timestamptz NOT NULL DEFAULT now()
);

-- Keep existing user items by assigning them to that user's first list.
-- Create a default list only for users who have items but no lists yet.
INSERT INTO lists (owner_id, list_name)
SELECT DISTINCT item.user_id, 'Default'
FROM list_items AS item
WHERE NOT EXISTS (
    SELECT 1
    FROM lists AS existing
    WHERE existing.owner_id = item.user_id
);

ALTER TABLE lists
    ADD CONSTRAINT lists_id_owner_unique UNIQUE (id, owner_id);

ALTER TABLE list_items
    ADD COLUMN list_id bigint;

UPDATE list_items AS item
SET list_id = (
    SELECT list.id
    FROM lists AS list
    WHERE list.owner_id = item.user_id
    ORDER BY list.id
    LIMIT 1
);

ALTER TABLE list_items
    ALTER COLUMN list_id SET NOT NULL,
    ADD CONSTRAINT list_items_list_owner_fkey
        FOREIGN KEY (list_id, user_id)
        REFERENCES lists (id, owner_id)
        ON DELETE CASCADE;

CREATE INDEX list_items_list_idx ON list_items (list_id, id DESC);

