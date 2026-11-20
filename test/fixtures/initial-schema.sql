CREATE TABLE users (
    id               text PRIMARY KEY,
    username         text NOT NULL UNIQUE,
    password_hash    text NOT NULL,
    email            text UNIQUE,
    telegram_chat_id text
);

CREATE TABLE categories (
    name text NOT NULL CHECK (length(btrim(name)) > 0) PRIMARY KEY
);

CREATE TABLE lists (
    id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    list_name text NOT NULL CHECK (length(btrim(list_name)) > 0),
    last_ts timestamptz
);
CREATE INDEX lists_owner_idx ON lists (owner_id, id DESC);

CREATE TABLE list_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_name text NOT NULL CHECK (length(btrim(item_name)) > 0),
    category text REFERENCES categories(name) ON DELETE SET NULL,
    quantity numeric(10,2) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
    last_added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    category text REFERENCES categories(name) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (name, category)
);

CREATE TABLE product_history (
    product_id bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action_ts timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (product_id, user_id)
);
