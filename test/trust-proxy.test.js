const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const request = require('supertest');
const { parseTrustProxy } = require('../src/config/trustProxy');

// src/app.js reads TRUST_PROXY when it loads; node --test runs each file in its own process.
process.env.TRUST_PROXY = '1';

// express-rate-limit reports misconfiguration (e.g. ERR_ERL_UNEXPECTED_X_FORWARDED_FOR) via console.error.
const loggedErrors = [];
const originalConsoleError = console.error;
console.error = (...args) => {
    loggedErrors.push(args);
    originalConsoleError(...args);
};
after(() => {
    console.error = originalConsoleError;
});

const app = require('../src/app');

function remaining(response) {
    const match = /\br=(\d+)/.exec(response.headers.ratelimit ?? '');
    assert.ok(match, `missing RateLimit header: ${JSON.stringify(response.headers)}`);
    return Number(match[1]);
}

test('parseTrustProxy leaves trust proxy unset when TRUST_PROXY is unset or empty', () => {
    assert.equal(parseTrustProxy(undefined), undefined);
    assert.equal(parseTrustProxy(''), undefined);
    assert.equal(parseTrustProxy('  '), undefined);
});

test('parseTrustProxy turns a hop count into a number', () => {
    assert.equal(parseTrustProxy('1'), 1);
    assert.equal(parseTrustProxy(' 2 '), 2);
    assert.equal(parseTrustProxy('0'), 0);
});

test('parseTrustProxy passes address and subnet lists through as a string', () => {
    assert.equal(parseTrustProxy('loopback, 172.16.0.0/12'), 'loopback, 172.16.0.0/12');
    assert.equal(parseTrustProxy('10.0.0.1'), '10.0.0.1');
});

test('parseTrustProxy refuses true', () => {
    assert.throws(() => parseTrustProxy('true'), /TRUST_PROXY=true/);
    assert.throws(() => parseTrustProxy('TRUE'), /TRUST_PROXY=true/);
});

test('global limiter counts each X-Forwarded-For client separately', async () => {
    assert.equal(app.get('trust proxy'), 1);

    const first = await request(app).get('/health').set('X-Forwarded-For', '203.0.113.10');
    const second = await request(app).get('/health').set('X-Forwarded-For', '203.0.113.10');
    const other = await request(app).get('/health').set('X-Forwarded-For', '203.0.113.20');

    assert.equal(first.status, 200);
    assert.equal(remaining(second), remaining(first) - 1);
    assert.equal(remaining(other), remaining(first));
});

test('exhausting the global limiter from one client does not block another', async () => {
    const health = (address) => request(app).get('/health').set('X-Forwarded-For', address);

    // The first request uses one unit of the quota: the rest is what the header reports.
    const first = await health('198.51.100.10');
    assert.equal(first.status, 200);
    for (let left = remaining(first); left > 0; left -= 1) {
        assert.equal((await health('198.51.100.10')).status, 200);
    }
    assert.equal((await health('198.51.100.10')).status, 429);
    assert.equal((await health('198.51.100.20')).status, 200);
});

test('express-rate-limit reports no validation errors', () => {
    const rateLimitErrors = loggedErrors.filter((args) => args.some((arg) => /ERR_ERL_/.test(String(arg?.code ?? arg))));
    assert.deepEqual(rateLimitErrors, []);
});
