const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { after, before, test } = require('node:test');
const argon2 = require('argon2');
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
process.env.LOCAL_JWT_SECRET ||= 'test-only-local-jwt-secret-with-at-least-32-bytes';
process.env.LOCAL_JWT_ISSUER = 'grocery-api-tests';
process.env.LOCAL_JWT_AUDIENCE = 'grocery-api-tests';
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

test('registration, authentication providers, ownership, item history, and account lifecycle', async () => {
    const openApi = await baseUrl.get('/api/openapi.json').expect(200);
    assert.ok(openApi.body.paths['/api/v1/auth/register']);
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
    assert.equal(await pool.query('SELECT count(*)::int AS count FROM disabled_authentik_subjects').then((result) => result.rows[0].count), 0);

    const aliceResponse = await baseUrl.post('/api/v1/auth/register').send({
        username: 'Alice',
        email: 'alice@example.com',
        password: 'alice-password-123',
    }).expect(201);
    const alice = aliceResponse.body.data;
    const aliceToken = aliceResponse.body.token;
    assert.equal(alice.username, 'alice');
    assert.equal(Object.hasOwn(alice, 'password_hash'), false);
    const aliceRow = await pool.query('SELECT password_hash FROM users WHERE id = $1', [alice.id]);
    assert.match(aliceRow.rows[0].password_hash, /^\$argon2id\$/);
    assert.equal(await argon2.verify(aliceRow.rows[0].password_hash, 'alice-password-123'), true);

    await baseUrl.post('/api/v1/auth/register').send({
        username: 'bob',
        email: 'bob@example.com',
        password: 'bob-password-123',
    }).expect(201);
    const bobLogin = await baseUrl.post('/api/v1/auth/login').send({
        identifier: 'BOB@example.com',
        password: 'bob-password-123',
    }).expect(200);
    const bobToken = bobLogin.body.token;
    await baseUrl.post('/api/v1/auth/login').send({ identifier: 'bob', password: 'wrong-password' }).expect(401);
    await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${aliceToken}`).expect(200);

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

    await baseUrl.patch('/api/v1/auth/me/password')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ current_password: 'alice-password-123', new_password: 'alice-password-456' })
        .expect(204);
    await baseUrl.post('/api/v1/auth/login').send({ identifier: 'alice', password: 'alice-password-123' }).expect(401);
    const aliceRelogin = await baseUrl.post('/api/v1/auth/login')
        .send({ identifier: 'alice', password: 'alice-password-456' })
        .expect(200);

    const jose = await import('jose');
    const authentikToken = await new jose.SignJWT({ preferred_username: 'external-user' })
        .setProtectedHeader({ alg: 'RS256', kid: 'integration-test-key' })
        .setIssuer(process.env.AUTHENTIK_ISSUER)
        .setAudience(process.env.AUTHENTIK_AUDIENCE)
        .setSubject('authentik-subject-123')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(authentikPrivateKey);
    const externalProfile = await baseUrl.get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authentikToken}`)
        .expect(200);
    assert.equal(externalProfile.body.data.id, 'authentik-subject-123');
    assert.equal(externalProfile.body.data.username, 'authentik:authentik-subject-123');
    const externalStored = await pool.query('SELECT password_hash FROM users WHERE id = $1', ['authentik-subject-123']);
    assert.equal(externalStored.rows[0].password_hash, null);

    await baseUrl.post(`/api/v1/lists/${bobListId}/items`)
        .set('Authorization', `Bearer ${authentikToken}`)
        .send({ item_name: 'External item' })
        .expect(404);
    await baseUrl.post('/api/v1/lists')
        .set('Authorization', `Bearer ${authentikToken}`)
        .send({ list_name: 'External list' })
        .expect(201);

    await baseUrl.delete('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authentikToken}`)
        .expect(204);
    await baseUrl.get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authentikToken}`)
        .expect(401);

    await baseUrl.delete(`/api/v1/lists/${aliceListId}/items/${milkId}`)
        .set('Authorization', `Bearer ${aliceRelogin.body.token}`)
        .expect(204);
    await baseUrl.delete(`/api/v1/lists/${aliceListId}`)
        .set('Authorization', `Bearer ${aliceRelogin.body.token}`)
        .expect(204);
    await baseUrl.delete('/api/v1/auth/me')
        .set('Authorization', `Bearer ${aliceRelogin.body.token}`)
        .expect(204);
    await baseUrl.get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${aliceRelogin.body.token}`)
        .expect(401);

    const deletionState = await pool.query(
        `SELECT
             (SELECT count(*)::int FROM users WHERE id IN ($1, $2)) AS users,
             (SELECT count(*)::int FROM lists WHERE owner_id = $1) AS alice_lists,
             (SELECT count(*)::int FROM product_history WHERE user_id = $1) AS alice_history,
             (SELECT count(*)::int FROM disabled_authentik_subjects WHERE subject = $3) AS blocked_external`,
        [alice.id, bobLogin.body.data.id, 'authentik-subject-123'],
    );
    assert.equal(deletionState.rows[0].users, 1);
    assert.equal(deletionState.rows[0].alice_lists, 0);
    assert.equal(deletionState.rows[0].alice_history, 0);
    assert.equal(deletionState.rows[0].blocked_external, 1);
});

test('telegram chat id in the profile and department categories', async () => {
    const departments = ['Produce', 'Meat & Fish', 'Dairy', 'Bakery', 'Pantry', 'Beverages', 'Household', 'Other'];
    const seeded = await pool.query('SELECT name FROM categories WHERE name = ANY($1)', [departments]);
    assert.equal(seeded.rowCount, departments.length);

    const carol = await baseUrl.post('/api/v1/auth/register').send({
        username: 'carol',
        password: 'carol-password-123',
    }).expect(201);
    const carolToken = carol.body.token;
    assert.equal(carol.body.data.telegram_chat_id, null);

    const linked = await baseUrl.patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${carolToken}`)
        .send({ telegram_chat_id: ' 123456789 ' })
        .expect(200);
    assert.equal(linked.body.data.telegram_chat_id, '123456789');
    const profile = await baseUrl.get('/api/v1/auth/me').set('Authorization', `Bearer ${carolToken}`).expect(200);
    assert.equal(profile.body.data.telegram_chat_id, '123456789');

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

    // Authentik users have no local password: linking Telegram must work for them too
    const jose = await import('jose');
    const authentikToken = await new jose.SignJWT({ preferred_username: 'telegram-user' })
        .setProtectedHeader({ alg: 'RS256', kid: 'integration-test-key' })
        .setIssuer(process.env.AUTHENTIK_ISSUER)
        .setAudience(process.env.AUTHENTIK_AUDIENCE)
        .setSubject('authentik-telegram-subject')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(authentikPrivateKey);
    const external = await baseUrl.patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authentikToken}`)
        .send({ telegram_chat_id: '987654321' })
        .expect(200);
    assert.equal(external.body.data.telegram_chat_id, '987654321');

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
