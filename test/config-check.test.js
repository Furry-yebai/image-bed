'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { checkConfig, assertConfig } = require('../src/config-check');

const GOOD = {
  session: { secret: 'a'.repeat(43), maxAgeDays: 7 },
  user: { username: 'admin', passwordHash: '$2b$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ012345' }
};

test('占位符配置会被拦下', () => {
  const problems = checkConfig({
    session: { secret: '换成一串随机长字符串，或用环境变量 IB_SESSION_SECRET 覆盖' },
    user: { passwordHash: '运行 npm run hashpass 生成 bcrypt 哈希后填入' }
  });
  assert.equal(problems.length, 2);
  assert.deepEqual(problems.map((p) => p.field), ['session.secret', 'user.passwordHash']);
  assert.ok(problems[0].message.includes('占位'));
  assert.ok(problems[1].message.includes('bcrypt'));
});

test('过短或缺失的密钥同样拦下', () => {
  assert.equal(checkConfig({ session: { secret: 'short' }, user: GOOD.user }).length, 1);
  assert.ok(checkConfig({ session: { secret: 'short' }, user: GOOD.user })[0].message.includes('太短'));
  assert.equal(checkConfig({ user: GOOD.user }).length, 1);
  assert.equal(checkConfig({ session: {}, user: {} }).length, 2);
});

test('不是 bcrypt 格式的哈希会被认出来', () => {
  const problems = checkConfig({ session: GOOD.session, user: { passwordHash: 'admin123' } });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].field, 'user.passwordHash');
});

test('合法配置直接通过，assertConfig 不打印东西', () => {
  assert.deepEqual(checkConfig(GOOD), []);
  const lines = [];
  const log = { error: (m) => lines.push(m) };
  assert.equal(assertConfig(GOOD, log), true);
  assert.equal(lines.length, 0);

  assert.equal(assertConfig({ user: {} }, log), false);
  const out = lines.join('\n');
  assert.ok(out.includes('session.secret'));
  assert.ok(out.includes('user.passwordHash'));
  assert.ok(out.includes('config/config.json'));
});
