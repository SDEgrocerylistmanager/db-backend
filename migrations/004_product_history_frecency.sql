-- Suggestions are ranked by frecency: every add counts +1 and the weight of past adds
-- halves every 30 days. `score` is the value at `action_ts`; readers decay it to now.
-- Existing rows start at 1, so they keep ranking by recency until they are used again.
ALTER TABLE product_history
    ADD COLUMN score double precision NOT NULL DEFAULT 1 CHECK (score >= 0);
