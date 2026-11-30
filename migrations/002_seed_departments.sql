-- Supermarket departments returned by grocery-categorizer (GET /departments).
-- list_items.category and products.category reference categories(name), so the
-- Categorize button can only save these values once they exist here.
-- Safe on databases that already contain some of them.
INSERT INTO categories (name) VALUES
    ('Produce'),
    ('Meat & Fish'),
    ('Dairy'),
    ('Bakery'),
    ('Pantry'),
    ('Beverages'),
    ('Household'),
    ('Other')
ON CONFLICT (name) DO NOTHING;
