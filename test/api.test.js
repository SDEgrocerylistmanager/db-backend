const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { after, before, test } = require('node:test');
const request = require('supertest');

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
    throw new Error('Set TEST_DATABASE_URL to a disposable PostgreSQL database ending in _test.');
}
const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.slice(1));
if (!databaseName.endsWith('_test')) {
    throw new Error('Refusing to run integration tests: TEST_DATABASE_URL must name a database ending in _test.');
}

process.env.DATABASE_URL = testDatabaseUrl;
process.env.AUTHENTIK_ISSUER = 'https://authentik.test/application/o/grocery/';
process.env.AUTHENTIK_AUDIENCE = 'grocery-sso-tests';

const { pool } = require('../src/config/database');
const { runMigrations } = require('../src/config/migrate');
const app = require('../src/app');

let authentikServer;
let authentikPrivateKey;
let authentikPublicJwk;
let baseUrl;
let firstLegacyListId;

// An access token as Authentik would issue it, signed with the key served by the fake JWKS.
async function authentikToken(subject, { audience = process.env.AUTHENTIK_AUDIENCE, ...claims } = {}) {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'integration-test-key' })
        .setIssuer(process.env.AUTHENTIK_ISSUER)
        .setAudience(audience)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(authentikPrivateKey);
}

before(async () => {
    const jose = await import('jose');
    const keys = await jose.generateKeyPair('RS256');
    authentikPrivateKey = keys.privateKey;
    authentikPublicJwk = await jose.exportJWK(keys.publicKey);
    authentikPublicJwk.kid = 'integration-test-key';
    authentikPublicJwk.use = 'sig';
    authentikPublicJwk.alg = 'RS256';

    authentikServer = createServer((req, res) => {
        if (req.url !== '/jwks') {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [authentikPublicJwk] }));
    });
    await new Promise((resolve) => authentikServer.listen(0, '127.0.0.1', resolve));
    const { port } = authentikServer.address();
    process.env.AUTHENTIK_JWKS_URL = `http://127.0.0.1:${port}/jwks`;

    await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
    await pool.query('CREATE SCHEMA public');
    const initialSchema = await readFile(path.join(__dirname, 'fixtures/initial-schema.sql'), 'utf8');
    await pool.query(initialSchema);

    await pool.query(
        `INSERT INTO users (id, username, password_hash)
         VALUES ('legacy-a', 'legacy-a', 'old-hash'), ('legacy-b', 'legacy-b', 'old-hash')`,
    );
    const firstList = await pool.query(
        `INSERT INTO lists (owner_id, list_name) VALUES ('legacy-a', 'First') RETURNING id`,
    );
    firstLegacyListId = firstList.rows[0].id;
    await pool.query(`INSERT INTO lists (owner_id, list_name) VALUES ('legacy-a', 'Second')`);
    await pool.query(
        `INSERT INTO list_items (user_id, item_name) VALUES
         ('legacy-a', 'Stored in first list'), ('legacy-b', 'Stored in a default list')`,
    );
    await runMigrations();
    await runMigrations();

    baseUrl = request(app);
});

after(async () => {
    if (authentikServer) {
        await new Promise((resolve) => authentikServer.close(resolve));
    }
    await pool.end();
});

test('authentication, ownership, item history, and account lifecycle', async () => {
    const openApi = await baseUrl.get('/api/openapi.json').expect(200);
    assert.ok(openApi.body.paths['/api/v1/auth/me']);
    assert.equal(openApi.body.paths['/api/v1/auth/register'], undefined);
    assert.equal(openApi.body.paths['/api/v1/auth/login'], undefined);
    assert.equal(openApi.body.paths['/api/v1/auth/me/password'], undefined);
    assert.ok(openApi.body.paths['/api/v1/lists/{listId}/items/{itemId}']);
    assert.equal(openApi.body.paths['/api/v1/users'], undefined);
    assert.equal(openApi.body.paths['/api/v1/categories'], undefined);
    assert.equal(openApi.body.paths['/api/v1/products'], undefined);
    await baseUrl.get('/api/v1/lists').expect(401);

    const legacyItems = await pool.query(
        `SELECT user_id, list_id FROM list_items WHERE item_name LIKE 'Stored in %' ORDER BY user_id`,
    );
    assert.equal(legacyItems.rows.find((row) => row.user_id === 'legacy-a').list_id, firstLegacyListId);
    const legacyDefault = await pool.query(
        `SELECT l.list_name FROM list_items AS i JOIN lists AS l ON l.id = i.list_id WHERE i.user_id = 'legacy-b'`,
    );
    assert.equal(legacyDefault.rows[0].list_name, 'Default');

    // Migration 003: no local passwords and no blocked subjects any more
    const leftovers = await pool.query(
        `SELECT
             (SELECT count(*)::int FROM information_schema.columns
              WHERE table_name = 'users' AND column_name = 'password_hash') AS password_column,
             to_regclass('disabled_authentik_subjects') IS NULL AS no_blocked_table`,
    );
    assert.equal(leftovers.rows[0].password_column, 0);
    assert.equal(leftovers.rows[0].no_blocked_table, true);

    const wrongAudience = await authentikToken('alice-subject', { audience: 'someone-else' });
    await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${wrongAudience}`).expect(401);

    // The first request of an Authentik user creates their account
    const aliceToken = await authentikToken('alice-subject', { preferred_username: 'alice' });
    const aliceProfile = await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${aliceToken}`).expect(200);
    const alice = aliceProfile.body.data;
    assert.deepEqual(alice, {
        id: 'alice-subject', username: 'authentik:alice-subject', email: null, telegram_chat_id: null,
    });
    const bobToken = await authentikToken('bob-subject', { preferred_username: 'bob' });
    await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${bobToken}`).expect(200);

    // There is no local login: Authentik is the only identity provider
    await baseUrl.post('/api/v1/auth/register').set('Authorization', `Bearer ${bobToken}`)
        .send({ username: 'mallory', password: 'password-123' }).expect(404);
    await baseUrl.post('/api/v1/auth/login').set('Authorization', `Bearer ${bobToken}`)
        .send({ identifier: 'mallory', password: 'password-123' }).expect(404);

    // Shared category/product tables remain available to item/history internals,
    // but no authenticated user may access them through the public API.
    await baseUrl.get('/api/v1/categories').set('Authorization', `Bearer ${aliceToken}`).expect(404);
    await baseUrl.delete('/api/v1/categories/Dairy').set('Authorization', `Bearer ${aliceToken}`).expect(404);
    await baseUrl.post('/api/v1/products').set('Authorization', `Bearer ${aliceToken}`)
        .send({ name: 'Unsafe product' }).expect(404);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM categories WHERE name = 'Dairy'")).rows[0].count, 1);

    const aliceList = await baseUrl.post('/api/v1/lists')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ list_name: 'Weekly shopping' })
        .expect(201);
    const aliceListId = aliceList.body.data.id;
    const bobList = await baseUrl.post('/api/v1/lists')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ list_name: 'Bob shopping' })
        .expect(201);
    const bobListId = bobList.body.data.id;
    assert.equal((await baseUrl.get('/api/v1/lists').set('Authorization', `Bearer ${aliceToken}`).expect(200)).body.data.length, 1);
    assert.equal((await baseUrl.get('/api/v1/lists').set('Authorization', `Bearer ${bobToken}`).expect(200)).body.data.length, 1);

    const milk = await baseUrl.post(`/api/v1/lists/${aliceListId}/items`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ item_name: 'Milk', quantity: 2 })
        .expect(201);
    const milkId = milk.body.data.id;
    assert.equal(milk.body.data.list_id, aliceListId);

    const aliceHistory = await baseUrl.get('/api/v1/product-history')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
    assert.deepEqual(aliceHistory.body.data.map((row) => row.name), ['Milk']);
    const bobHistory = await baseUrl.get('/api/v1/product-history')
        .set('Authorization', `Bearer ${bobToken}`)
        .expect(200);
    assert.deepEqual(bobHistory.body.data, []);

    const duplicateMilk = await baseUrl.post(`/api/v1/lists/${aliceListId}/items`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ item_name: 'milk' })
        .expect(201);
    assert.equal(duplicateMilk.body.data.id, milkId);
    assert.equal(duplicateMilk.body.data.quantity, 3);

    const milkRows = await pool.query(
        'SELECT id FROM list_items WHERE list_id = $1 AND lower(item_name) = lower($2)',
        [aliceListId, 'Milk'],
    );
    assert.equal(milkRows.rows.length, 1);

    const milkProduct = await pool.query('SELECT id FROM products WHERE name = $1 AND category IS NULL', ['Milk']);
    const milkHistory = await pool.query('SELECT count(*)::int AS count FROM product_history WHERE product_id = $1 AND user_id = $2', [milkProduct.rows[0].id, alice.id]);
    assert.equal(milkHistory.rows[0].count, 1);
    await baseUrl.get(`/api/v1/product-history/${milkProduct.rows[0].id}`)
        .set('Authorization', `Bearer ${bobToken}`)
        .expect(404);

    await baseUrl.get(`/api/v1/lists/${aliceListId}`).set('Authorization', `Bearer ${bobToken}`).expect(404);
    await baseUrl.post(`/api/v1/lists/${aliceListId}/items`)
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ item_name: 'Forbidden' })
        .expect(404);
    await baseUrl.patch(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ quantity: 100 })
        .expect(404);
    await baseUrl.delete(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${bobToken}`)
        .expect(404);

    await baseUrl.patch(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ item_name: 'Oat milk' })
        .expect(200);
    const changedItem = await baseUrl.get(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
    // The duplicate Milk POST added the default quantity of 1 to the original 2.
    assert.equal(changedItem.body.data.quantity, 3);
    const updatedHistory = await baseUrl.get('/api/v1/product-history')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(200);
    assert.deepEqual(new Set(updatedHistory.body.data.map((row) => row.name)), new Set(['Milk', 'Oat milk']));

    // Deleting the account takes its lists, items and history with it (ON DELETE CASCADE)
    await baseUrl.delete(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(204);
    await baseUrl.post(`/api/v1/lists/${aliceListId}/items`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ item_name: 'Bread' })
        .expect(201);
    await baseUrl.delete('/api/v1/auth/me')
        .set('Authorization', `Bearer ${aliceToken}`)
        .expect(204);

    const deletionState = await pool.query(
        `SELECT
             (SELECT count(*)::int FROM users WHERE id IN ($1, $2)) AS users,
             (SELECT count(*)::int FROM lists WHERE owner_id = $1) AS alice_lists,
             (SELECT count(*)::int FROM list_items WHERE user_id = $1) AS alice_items,
             (SELECT count(*)::int FROM product_history WHERE user_id = $1) AS alice_history`,
        [alice.id, 'bob-subject'],
    );
    assert.deepEqual(deletionState.rows[0], { users: 1, alice_lists: 0, alice_items: 0, alice_history: 0 });
    await baseUrl.get(`/api/v1/lists/${bobListId}`).set('Authorization', `Bearer ${bobToken}`).expect(200);

    // The Authentik login is not deleted here: logging in again starts a new, empty account
    const again = await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${aliceToken}`).expect(200);
    assert.equal(again.body.data.id, alice.id);
    const emptyLists = await baseUrl.get('/api/v1/lists').set('Authorization', `Bearer ${aliceToken}`).expect(200);
    assert.deepEqual(emptyLists.body.data, []);
});

test('telegram chat id in the profile and department categories', async () => {
    const departments = ['Produce', 'Meat & Fish', 'Dairy', 'Bakery', 'Pantry', 'Beverages', 'Household', 'Other'];
    const seeded = await pool.query('SELECT name FROM categories WHERE name = ANY($1)', [departments]);
    assert.equal(seeded.rowCount, departments.length);

    const carolToken = await authentikToken('carol-subject', { preferred_username: 'carol' });
    const carol = await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${carolToken}`).expect(200);
    assert.equal(carol.body.data.telegram_chat_id, null);

    const linked = await baseUrl.patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ telegram_chat_id: ' 123456789 ' })
        .expect(200);
    assert.equal(linked.body.data.telegram_chat_id, '123456789');
    const profile = await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${carolToken}`).expect(200);
    assert.equal(profile.body.data.telegram_chat_id, '123456789');

    // Username and email belong to Authentik: only the Telegram link is writable
    for (const body of [{ username: 'carol2' }, { email: 'carol@example.com' }, {}, [], null]) {
        await baseUrl.patch('/api/v1/auth/me')
            .set('Authorization', `Bearer ${carolToken}`)
            .set('Content-Type', 'application/json')
            .send(JSON.stringify(body))
            .expect(400);
    }
    for (const invalid of ['abc', '12a', '', 1.5, true, '1'.repeat(21)]) {
        await baseUrl.patch('/api/v1/auth/me')
            .set('Authorization', `Bearer ${carolToken}`)
            .send({ telegram_chat_id: invalid })
            .expect(400);
    }
    const group = await baseUrl.patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ telegram_chat_id: -100123 })
        .expect(200);
    assert.equal(group.body.data.telegram_chat_id, '-100123');

    const unlinked = await baseUrl.patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ telegram_chat_id: null })
        .expect(200);
    assert.equal(unlinked.body.data.telegram_chat_id, null);

    // A department returned by the categorizer can be saved on an item
    const list = await baseUrl.post('/api/v1/lists')
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ list_name: 'Departments' })
        .expect(201);
    const item = await baseUrl.post(`/api/v1/lists/${list.body.data.id}/items`)
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ item_name: 'milk' })
        .expect(201);
    const categorized = await baseUrl.patch(`/api/v1/lists/${list.body.data.id}/items/${item.body.data.id}`)
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ category: 'Meat & Fish' })
        .expect(200);
    assert.equal(categorized.body.data.category, 'Meat & Fish');
});

test('suggestions rank by frecency: often added first, edits do not count', async () => {
    const token = await authentikToken('dave-subject', { preferred_username: 'dave' });
    const auth = ['Authorization', `Bearer ${token}`];
    const newList = async (name) => (await baseUrl.post('/api/v1/lists').set(...auth)
        .send({ list_name: name }).expect(201)).body.data.id;
    const add = async (listId, body) => (await baseUrl.post(`/api/v1/lists/${listId}/items`).set(...auth)
        .send(body).expect(201)).body.data;
    const history = async () => (await baseUrl.get('/api/v1/product-history').set(...auth).expect(200)).body.data;
    const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} is not about ${expected}`);

    const weekly = await newList('Weekly');
    const party = await newList('Party');
    await add(weekly, { item_name: 'Bread' });
    const milk = await add(weekly, { item_name: 'Milk' });
    await add(weekly, { item_name: 'Milk' }); // already in the list: merged, still a use
    await add(party, { item_name: 'Milk' });
    await add(party, { item_name: 'Eggs' }); // the newest, but added once

    let rows = await history();
    assert.deepEqual(rows.map((row) => row.name), ['Milk', 'Eggs', 'Bread']);
    close(rows[0].score, 3);
    close(rows[1].score, 1);
    close(rows[2].score, 1);

    // Sorting into a department records (Milk, Dairy) with nothing added
    await baseUrl.patch(`/api/v1/lists/${weekly}/items/${milk.id}`).set(...auth)
        .send({ category: 'Dairy' }).expect(200);
    rows = await history();
    const milkRows = rows.filter((row) => row.name === 'Milk');
    assert.deepEqual(milkRows.map((row) => row.category).sort(), ['Dairy', null].sort());
    close(milkRows.find((row) => row.category === 'Dairy').score, 0);
    close(milkRows.reduce((total, row) => total + row.score, 0), 3);
    assert.equal(rows.at(-1).name, 'Milk'); // score 0: last
    assert.equal(rows.at(-1).category, 'Dairy');

    // Past adds weigh half after 30 days...
    await pool.query(
        `UPDATE product_history SET action_ts = action_ts - interval '30 days'
         WHERE user_id = $1 AND product_id = (SELECT id FROM products WHERE name = 'Eggs' AND category IS NULL)`,
        ['dave-subject'],
    );
    rows = await history();
    close(rows.find((row) => row.name === 'Eggs').score, 0.5);
    assert.deepEqual(rows.slice(0, 3).map((row) => row.name), ['Milk', 'Bread', 'Eggs']);

    // ...and a new add counts 1 on top of the decayed score
    await add(party, { item_name: 'Eggs' }); // merged into the Party list's Eggs
    rows = await history();
    close(rows.find((row) => row.name === 'Eggs').score, 1.5);

    const one = await baseUrl.get(`/api/v1/product-history/${rows[0].product_id}`).set(...auth).expect(200);
    close(one.body.data.score, rows[0].score);
});
