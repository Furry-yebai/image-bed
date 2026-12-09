'use strict';

const test = require('node:test');
const assert = require('node:assert');

const Auth = require('../src/auth');

function makeAuth(overrides = {}) {
  return Auth({
    user: { username: 'admin', passwordHash: '$2a$04$abcdefghijklmnopqrstuv' },
    session: { secret: 'unit-test-secret', maxAgeDays: 1 },
    security: { loginRateLimit: { windowMs: 60000, max: 3 } },
    ...overrides
  });
}

test('会话签发与校验', () => {
  const auth = makeAuth();
  const token = auth.issueSession();
  assert.equal(auth.verifySession(token), true);
  assert.equal(auth.verifySession(token + 'x'), false);
});

test('畸形 cookie 不会抛异常', () => {
  const auth = makeAuth();
  const cases = [
    undefined,
    null,
    '',
    'garbage',
    '.',
    'abc.xyz',
    'abc.',
    '.signature',
    `${Buffer.from(JSON.stringify({ u: 'admin', exp: Date.now() + 1000 })).toString('base64url')}.short`,
    'aaaa.bbbb.cccc',
    '%E0%A4%A'
  ];
  for (const value of cases) {
    assert.doesNotThrow(() => auth.verifySession(value), `输入: ${String(value)}`);
    assert.equal(auth.verifySession(value), false, `输入: ${String(value)}`);
  }
});

test('签名被篡改或过期均拒绝', () => {
  const auth = makeAuth();
  const payload = Buffer.from(JSON.stringify({ u: 'admin', exp: Date.now() + 100000 })).toString('base64url');
  const forged = `${payload}.${'A'.repeat(43)}`;
  assert.equal(auth.verifySession(forged), false);

  const expired = Buffer.from(JSON.stringify({ u: 'admin', exp: Date.now() - 1000 })).toString('base64url');
  assert.equal(auth.verifySession(`${expired}.${auth._sign(expired)}`), false);

  const wrongUser = Buffer.from(JSON.stringify({ u: 'someone', exp: Date.now() + 100000 })).toString('base64url');
  assert.equal(auth.verifySession(`${wrongUser}.${auth._sign(wrongUser)}`), false);
});

test('登录限流只统计失败且可清零', () => {
  const auth = makeAuth();
  const req = { ip: '10.0.0.1' };
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.code = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };

  const call = () => {
    let passed = false;
    auth.rateLimiter()(req, res, () => { passed = true; });
    return passed;
  };

  let info = null;
  for (let i = 0; i < 3; i++) {
    assert.equal(call(), true, `第 ${i + 1} 次应放行`);
    info = auth.registerLoginFailure(req);
  }
  assert.equal(info.remaining, 0, '机会用完后剩余为 0');
  assert.equal(info.banned, false, '没挂封禁表时只走窗口限流');
  assert.ok(info.retryAfterSec > 0, '给出窗口剩余时间');

  assert.equal(call(), false, '超过上限应拦截');
  assert.equal(res.code, 429);
  assert.ok(Number(res.headers['Retry-After']) > 0, '应给出 Retry-After');

  auth.clearLoginFailures(req);
  assert.equal(call(), true, '成功登录后恢复');
  assert.equal(auth.attemptState(req).remaining, 3, '清零后剩余次数回到上限');

  const other = { ip: '10.0.0.2' };
  for (let i = 0; i < 3; i++) auth.registerLoginFailure(other);
  let otherPassed = false;
  auth.rateLimiter()(other, res, () => { otherPassed = true; });
  assert.equal(otherPassed, false, '其他 IP 独立计数');
});

test('窗口过期后计数重置', () => {
  const auth = makeAuth({ security: { loginRateLimit: { windowMs: 20, max: 1 } } });
  const req = { ip: '10.0.0.3' };
  const res = { setHeader() {}, status() { return this; }, json() {} };

  auth.registerLoginFailure(req);
  let passed = false;
  auth.rateLimiter()(req, res, () => { passed = true; });
  assert.equal(passed, false);

  return new Promise((resolve) => {
    setTimeout(() => {
      let ok = false;
      auth.rateLimiter()(req, res, () => { ok = true; });
      assert.equal(ok, true, '窗口过期后放行');
      resolve();
    }, 40);
  });
});
