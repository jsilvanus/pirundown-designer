import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { decide, normalizePattern, readAccessKeys, readEnforceMode, routeLevel, levelFromAuthorization } from '../src/access.js';

const KEYS = {
  PIRUNDOWN_DESIGNER_KEY_VIEW: 'key-view',
  PIRUNDOWN_DESIGNER_KEY_CONTENT_CREATION: 'key-content',
  PIRUNDOWN_DESIGNER_KEY_OPERATE: 'key-operate',
  PIRUNDOWN_DESIGNER_KEY_SETUP: 'key-setup',
  PIRUNDOWN_DESIGNER_KEY_ADMIN: 'key-admin',
};

async function appFor(mode: 'off' | 'log' | 'on') {
  const config = { ...loadConfig(), access: { mode, keys: readAccessKeys(KEYS, 'PIRUNDOWN_DESIGNER') } };
  return createServer(config);
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

test('pirundown-designer access: flag, keys, classes, prefixes', () => {
  assert.equal(readEnforceMode({}, 'PIRUNDOWN_DESIGNER'), 'off');
  const keys = readAccessKeys(KEYS, 'PIRUNDOWN_DESIGNER');
  assert.equal(levelFromAuthorization('Bearer key-setup', keys), 'setup');
  assert.equal(normalizePattern('/api/v1/designer/state'), '/designer/state');
  assert.equal(normalizePattern('/api/designer/state'), '/designer/state');
  assert.equal(routeLevel('POST', normalizePattern('/api/v1/push')), 'operate');
  assert.equal(routeLevel('DELETE', normalizePattern('/api/v1/storage/:id')), 'setup');
  assert.equal(decide('POST', '/push', 'Bearer key-content', keys).status, 403);
});

test('pirundown-designer off and log: unchanged for the caller', async () => {
  const off = await appFor('off');
  assert.notEqual((await off.inject({ method: 'GET', url: '/api/v1/templates' })).statusCode, 401);
  await off.close();
  const log = await appFor('log');
  assert.notEqual((await log.inject({ method: 'GET', url: '/api/v1/templates' })).statusCode, 401);
  await log.close();
});

test('pirundown-designer on: levels enforced under both prefixes; health and page open', async () => {
  const app = await appFor('on');
  try {
    assert.equal((await app.inject({ method: 'GET', url: '/health' })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/templates' })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/templates', headers: bearer('key-view') })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/templates', headers: bearer('key-view') })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/push', headers: bearer('key-content'), payload: {} })).statusCode, 403);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/v1/storage/x', headers: bearer('key-operate') })).statusCode, 403);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/push', headers: bearer('key-operate'), payload: {} });
    assert.notEqual(ok.statusCode, 401);
    assert.notEqual(ok.statusCode, 403);
  } finally {
    await app.close();
  }
});
