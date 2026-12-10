'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  PASSWORD,
  makeConfig,
  startServer,
  stopServer,
  request,
  login,
  makeJpeg,
  fakeMp4,
  form,
  countFiles,
  cleanup
} = require('./helpers');

test('图床 HTTP 接口', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const port = ctx.port;
  let cookie = null;

  await t.test('安全响应头', async () => {
    const r = await request(port, '/');
    assert.equal(r.status, 200);
    assert.equal(r.res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((r.res.headers.get('content-security-policy') || '').includes("default-src 'self'"));
  });

  await t.test('空列表与统计', async () => {
    const list = await request(port, '/api/images');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.items, []);
    assert.equal(list.data.total, 0);

    const stats = await request(port, '/api/stats');
    assert.deepEqual(stats.data, { total: 0, images: 0, live: 0 });
  });

  await t.test('畸形 cookie 与伪造会话不会 500', async () => {
    for (const bad of ['ib_session=%E0%A4%A', 'ib_session=abc.xyz', 'ib_session=garbage', 'ib_session=..']) {
      const r = await request(port, '/api/auth/me', { cookie: bad });
      assert.equal(r.status, 200, bad);
      assert.equal(r.data.authed, false, bad);
    }
  });

  await t.test('未登录不能上传', async () => {
    const r = await request(port, '/api/upload', {
      method: 'POST',
      form: form([{ name: 'x.jpg', data: await makeJpeg(), type: 'image/jpeg' }])
    });
    assert.equal(r.status, 401);
  });

  await t.test('登录成功并能访问受保护接口', async () => {
    const r = await login(port);
    assert.equal(r.status, 200);
    assert.ok(r.cookie, '应下发会话 cookie');
    cookie = r.cookie;

    const me = await request(port, '/api/auth/me', { cookie });
    assert.equal(me.data.authed, true);

    const bad = await login(port, 'wrong-password');
    assert.equal(bad.status, 401);
  });

  let firstId = null;
  let firstPath = null;

  await t.test('上传两张图片并生成缩略图', async () => {
    const files = [
      { name: 'a.jpg', data: await makeJpeg(1200, 800), type: 'image/jpeg' },
      { name: 'b.jpg', data: await makeJpeg(800, 1200), type: 'image/jpeg' }
    ];
    const r = await request(port, '/api/upload', { method: 'POST', cookie, form: form(files, '风景') });
    assert.equal(r.status, 201);
    assert.equal(r.data.created.length, 2);
    assert.equal(r.data.errors.length, 0);
    for (const c of r.data.created) {
      assert.equal(c.type, 'image');
      assert.ok(c.thumbUrl, '应有缩略图');
      assert.equal(c.category, '风景');
    }

    firstId = r.data.created[0].id;
    const record = ctx.app.context.gallery.get(firstId);
    firstPath = record.files.find((f) => f.kind === 'still').path;

    const thumb = await request(port, r.data.created[0].thumbUrl);
    assert.equal(thumb.status, 200);
    assert.equal(thumb.res.headers.get('content-type'), 'image/webp');
    assert.ok(thumb.res.headers.get('cache-control').includes('immutable'));

    const original = await request(port, `/i/${firstId}`);
    assert.equal(original.status, 200);
    assert.ok(original.res.headers.get('accept-ranges').includes('bytes'));
  });

  await t.test('直链带真实扩展名，旧的无后缀链接仍可用', async () => {
    const list = await request(port, '/api/images?limit=1');
    const item = list.data.items[0];
    assert.match(item.url, /^\/i\/[\w-]+\.jpe?g$/, '原图链接应带扩展名');
    assert.match(item.thumbUrl, /^\/i\/[^/]+\/[\w-]+\.webp$/, '缩略图链接使用随机名 + 扩展名');

    const withExt = await request(port, item.url);
    assert.equal(withExt.status, 200);
    assert.equal(withExt.res.headers.get('content-type'), 'image/jpeg');
    assert.match(withExt.res.headers.get('content-disposition') || '', /^inline;/);

    const thumbExt = await request(port, item.thumbUrl);
    assert.equal(thumbExt.status, 200);
    assert.equal(thumbExt.res.headers.get('content-type'), 'image/webp');

    /* 旧链接（无后缀）与扩展名不匹配时都回退到真实文件 */
    for (const legacy of [`/i/${item.id}`, `/i/${item.id}/thumb`, `/i/${item.id}.png`]) {
      const r = await request(port, legacy);
      assert.equal(r.status, 200, legacy);
    }
    const wrongKind = await request(port, `/i/${item.id}/nope.webp`);
    assert.equal(wrongKind.status, 404);
  });

  await t.test('上传直接用文件名做 ID，重名自动加序号', async () => {
    const first = await request(port, '/api/upload', {
      method: 'POST',
      cookie,
      form: form([{ name: '海边日落.jpg', data: await makeJpeg(640, 480), type: 'image/jpeg' }])
    });
    assert.equal(first.status, 201);
    const item = first.data.created[0];
    assert.equal(item.id, '海边日落', 'ID 就是文件名');
    assert.equal(item.url, '/i/海边日落.jpg');

    const got = await request(port, encodeURI(item.url));
    assert.equal(got.status, 200);
    assert.equal(got.res.headers.get('content-type'), 'image/jpeg');

    const again = await request(port, '/api/upload', {
      method: 'POST',
      cookie,
      form: form([{ name: '海边日落.jpg', data: await makeJpeg(640, 480), type: 'image/jpeg' }])
    });
    assert.equal(again.data.created[0].id, '海边日落-2', '同名自动加序号');
  });

  await t.test('重命名只换公开 ID，不动磁盘文件', async () => {
    const list = await request(port, '/api/images?limit=1');
    const item = list.data.items[0];
    const before = ctx.app.context.gallery.get(item.id);
    const filesBefore = JSON.stringify(before.files);

    const blank = await request(port, `/api/images/${encodeURIComponent(item.id)}/rename`, {
      method: 'POST', cookie, json: { name: '   ' }
    });
    assert.equal(blank.status, 400);

    const ok = await request(port, `/api/images/${encodeURIComponent(item.id)}/rename`, {
      method: 'POST', cookie, json: { name: '重命名 测试' }
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.item.id, '重命名-测试');
    assert.equal(ok.data.item.url, '/i/重命名-测试.jpg');

    const gallery = ctx.app.context.gallery;
    assert.equal(gallery.get(item.id), null, '旧 ID 已不存在');
    assert.equal(JSON.stringify(gallery.get('重命名-测试').files), filesBefore, '文件路径没被改动');

    assert.equal((await request(port, encodeURI(item.url))).status, 404);
    assert.equal((await request(port, encodeURI(ok.data.item.url))).status, 200);

    const clash = await request(port, `/api/images/${encodeURIComponent('重命名-测试')}/rename`, {
      method: 'POST', cookie, json: { name: firstId }
    });
    assert.equal(clash.status, 409, '名字被占用时拒绝');
  });

  await t.test('同名 JPG + MP4 合并为实况照片', async () => {
    const files = [
      { name: 'live.jpg', data: await makeJpeg(1000, 700), type: 'image/jpeg' },
      { name: 'live.mp4', data: fakeMp4(), type: 'video/mp4' }
    ];
    const r = await request(port, '/api/upload', { method: 'POST', cookie, form: form(files) });
    assert.equal(r.status, 201);
    const created = r.data.created[0];
    assert.equal(created.type, 'live');
    assert.ok(created.motionUrl);

    const motion = await request(port, created.motionUrl);
    assert.equal(motion.status, 200);
    assert.equal(motion.res.headers.get('content-type'), 'video/mp4');
  });

  await t.test('内嵌实况视频再叠加同名 mp4 不留下孤儿文件', async () => {
    const still = Buffer.concat([await makeJpeg(900, 600), fakeMp4()]);
    const before = countFiles(config.storage.options.rootDir);

    const r = await request(port, '/api/upload', {
      method: 'POST',
      cookie,
      form: form([
        { name: 'dup.jpg', data: still, type: 'image/jpeg' },
        { name: 'dup.mp4', data: fakeMp4(), type: 'video/mp4' }
      ])
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.created[0].type, 'image', '存在两个视频时不合并为实况');

    const after = countFiles(config.storage.options.rootDir);
    assert.equal(after - before, 2, '只新增原图与缩略图，多余视频被清理');
  });

  await t.test('超高清按分辨率判定，HDR 按位深判定', async () => {
    const huge = await makeJpeg(8000, 5000);
    const r = await request(port, '/api/upload', {
      method: 'POST',
      cookie,
      form: form([{ name: 'huge.jpg', data: huge, type: 'image/jpeg' }])
    });
    const big = r.data.created[0];
    assert.equal(big.ultraHd, true, '8000×5000 应标记为超高清');
    assert.equal(big.hdr, false, '8bit JPEG 不应标记 HDR');
    assert.ok(big.size < 20 * 1024 * 1024, '该图体积远小于旧阈值');

    const small = await request(port, '/api/upload', {
      method: 'POST',
      cookie,
      form: form([{ name: 'small.jpg', data: await makeJpeg(640, 480), type: 'image/jpeg' }])
    });
    assert.equal(small.data.created[0].ultraHd, false, '640×480 不应标记超高清');
  });

  await t.test('分类重命名与删除同步到图片', async () => {
    const created = await request(port, '/api/categories', { method: 'POST', cookie, json: { name: '旅行' } });
    assert.equal(created.status, 200);
    assert.ok(created.data.categories.includes('旅行'));

    await request(port, `/api/images/${firstId}`, { method: 'PATCH', cookie, json: { category: '旅行' } });
    assert.equal(ctx.app.context.gallery.get(firstId).category, '旅行');

    const renamed = await request(port, `/api/categories/${encodeURIComponent('旅行')}`, {
      method: 'PATCH',
      cookie,
      json: { name: '出游' }
    });
    assert.equal(renamed.status, 200);
    assert.equal(ctx.app.context.gallery.get(firstId).category, '出游');

    const removed = await request(port, `/api/categories/${encodeURIComponent('出游')}`, { method: 'DELETE', cookie });
    assert.equal(removed.status, 200);
    assert.equal(ctx.app.context.gallery.get(firstId).category, '');
  });

  await t.test('分类筛选时 total 只统计该分类', async () => {
    await request(port, '/api/categories', { method: 'POST', cookie, json: { name: '筛选测试' } });
    const gallery = ctx.app.context.gallery;
    const target = gallery.all('desc')[0];
    await request(port, `/api/images/${target.id}`, { method: 'PATCH', cookie, json: { category: '筛选测试' } });

    const filtered = await request(port, `/api/images?category=${encodeURIComponent('筛选测试')}`);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.total, 1, 'total 应只统计该分类');
    assert.equal(filtered.data.items.length, 1);
    assert.ok(filtered.data.items.every((i) => i.category === '筛选测试'));

    const all = await request(port, '/api/images');
    assert.equal(all.data.total, ctx.app.context.gallery.count(), '未筛选时统计全量');

    await request(port, `/api/images/${target.id}`, { method: 'PATCH', cookie, json: { category: '' } });
  });

  await t.test('分页游标：无重复、无遗漏', async () => {    const gallery = ctx.app.context.gallery;
    const base = Date.now();
    for (let i = 0; i < 12; i++) {
      gallery.add({
        id: `seed${String(i).padStart(2, '0')}`,
        type: 'image',
        category: '',
        createdAt: base + i * 1000,
        size: 1,
        width: 10,
        height: 10,
        files: [{ kind: 'still', path: firstPath, ext: '.jpg', size: 1 }]
      });
    }

    const seen = [];
    let cursor = null;
    let total = 0;
    for (let i = 0; i < 50; i++) {
      const q = `/api/images?limit=4${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const r = await request(port, q);
      assert.equal(r.status, 200);
      total = r.data.total;
      seen.push(...r.data.items.map((x) => x.id));
      cursor = r.data.nextCursor;
      if (!cursor) break;
    }

    assert.equal(seen.length, total, '遍历条数与总数一致');
    assert.equal(new Set(seen).size, seen.length, '无重复');

    const afterDelete = await request(port, `/api/images/${firstId}`, { method: 'DELETE', cookie });
    assert.equal(afterDelete.status, 200);
    assert.equal(ctx.app.context.gallery.get(firstId), null);
  });

  await t.test('已移除的死路由返回 404', async () => {
    const r = await request(port, '/api/i/nonexistent');
    assert.equal(r.status, 404);
  });

  await t.test('非法 JSON 与超限请求体', async () => {
    const r = await request(port, '/api/auth/login', { method: 'POST', json: undefined, form: 'not-json' });
    assert.equal(r.status, 400);
  });

  await t.test('未知路径返回 404 页面', async () => {
    const r = await request(port, '/nothing-here');
    assert.equal(r.status, 404);
    assert.ok(r.text.includes('404'));
  });

  await t.test('安全管理：状态、改密码、吊销会话', async () => {
    const info = await request(port, '/api/admin/security', { cookie });
    assert.equal(info.status, 200);
    assert.equal(info.data.username, 'admin');
    assert.ok(info.data.upload.maxFileSizeMB >= 30);
    assert.equal(info.data.captcha.enabled, false, '默认不开启人机验证');
    assert.ok(Array.isArray(info.data.session.options) && info.data.session.options.includes(7));
    assert.ok(Array.isArray(info.data.rateLimit.logs), '返回登录日志');

    const wrong = await request(port, '/api/admin/password', {
      method: 'POST', cookie, json: { current: 'not-the-password', next: 'newpass123' }
    });
    assert.equal(wrong.status, 400);

    const short = await request(port, '/api/admin/password', {
      method: 'POST', cookie, json: { current: PASSWORD, next: '123' }
    });
    assert.equal(short.status, 400);

    const changed = await request(port, '/api/admin/password', {
      method: 'POST', cookie, json: { current: PASSWORD, next: 'newpass123' }
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.revoked, true, '改密码会强制所有设备退出');
    assert.equal((await request(port, '/api/admin/security', { cookie })).status, 401, '改密码后旧会话立刻失效');

    assert.equal((await login(port, PASSWORD)).status, 401, '旧密码立即失效');
    const fresh = await login(port, 'newpass123');
    assert.equal(fresh.status, 200, '新密码可用');
    cookie = fresh.cookie;

    const revoke = await request(port, '/api/admin/session/revoke', { method: 'POST', cookie });
    assert.equal(revoke.status, 200);
    const after = await request(port, '/api/admin/security', { cookie });
    assert.equal(after.status, 401, '换密钥后旧会话立刻失效');
  });

  await t.test('设置：会话有效期与人机验证开关', async (t2) => {
    const cookie = (await login(port, 'newpass123')).cookie;

    const badDays = await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { sessionMaxAgeDays: 0 }
    });
    assert.equal(badDays.status, 400);

    const days = await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { sessionMaxAgeDays: 30 }
    });
    assert.equal(days.status, 200);
    const info = await request(port, '/api/admin/security', { cookie });
    assert.equal(info.data.session.maxAgeDays, 30);

    const badType = await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { captcha: { enabled: true, type: 'nope' } }
    });
    assert.equal(badType.status, 400);

    const noKeys = await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { captcha: { enabled: true, type: 'turnstile' } }
    });
    assert.equal(noKeys.status, 400, 'Turnstile 缺少密钥时拒绝启用');

    const enabled = await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { captcha: { enabled: true, type: 'image' } }
    });
    assert.equal(enabled.status, 200);

    /* 开启图形验证码后：无验证码登录直接失败 */
    const noCaptcha = await request(port, '/api/auth/login', {
      method: 'POST', json: { username: 'admin', password: 'newpass123' }
    });
    assert.equal(noCaptcha.status, 400);
    assert.equal(noCaptcha.data.captcha, true);

    const captcha = require('../src/captcha');
    const cfg = await request(port, '/api/auth/captcha/config');
    assert.equal(cfg.data.enabled, true);
    assert.equal(cfg.data.type, 'image');

    const challenge = await request(port, '/api/auth/captcha');
    assert.equal(challenge.status, 200);
    assert.match(challenge.data.image, /^data:image\/png;base64,/);
    const answer = captcha._peek(challenge.data.id);
    assert.equal(answer.length, 4);

    const wrongCode = await request(port, '/api/auth/login', {
      method: 'POST',
      json: { username: 'admin', password: 'newpass123', captchaId: challenge.data.id, captchaCode: 'ZZZZ' }
    });
    assert.equal(wrongCode.status, 400);

    const second = await request(port, '/api/auth/captcha');
    const ok = await request(port, '/api/auth/login', {
      method: 'POST',
      json: {
        username: 'admin',
        password: 'newpass123',
        captchaId: second.data.id,
        captchaCode: captcha._peek(second.data.id)
      }
    });
    assert.equal(ok.status, 200, '验证码正确时可以登录');

    /* 登录日志里应该有成功与失败记录 */
    const okCookie = ok.cookies[0].split(';')[0];
    const logs = (await request(port, '/api/admin/security', { cookie: okCookie })).data.rateLimit.logs;
    assert.ok(logs.length >= 2);
    assert.ok(logs.some((l) => l.ok === true));
    assert.ok(logs.some((l) => l.ok === false && l.reason));
    assert.ok(logs[0].ip, '日志记录来源 IP');
    assert.ok(logs[0].at > 0, '日志记录时间');

    await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { captcha: { enabled: false, type: 'image' } }
    });

    /* Turnstile 需要 CSP 放行 Cloudflare，没开启时不该放行 */
    const before = await request(port, '/');
    assert.ok(!before.res.headers.get('content-security-policy').includes('challenges.cloudflare.com'));

    await request(port, '/api/admin/settings', {
      method: 'POST',
      cookie,
      json: { captcha: { enabled: true, type: 'turnstile', turnstileSiteKey: '0xsite', turnstileSecret: 'secret' } }
    });
    const after = await request(port, '/');
    const csp = after.res.headers.get('content-security-policy');
    assert.ok(csp.includes('challenges.cloudflare.com'), '启用 Turnstile 后 CSP 放行 Cloudflare');
    assert.ok(csp.includes('frame-src'));

    await request(port, '/api/admin/settings', {
      method: 'POST', cookie, json: { captcha: { enabled: false, type: 'image' } }
    });
    const reset = await request(port, '/');
    assert.ok(!reset.res.headers.get('content-security-policy').includes('challenges.cloudflare.com'));
  });
});

test('登录限流：失败 5 次后拦截', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const first = await login(ctx.port, 'wrong');
  assert.equal(first.status, 401);
  assert.equal(first.data.remaining, 4, '失败后告诉用户还剩几次');
  assert.equal(first.data.max, 5);
  assert.match(first.data.error, /还可尝试 4 次/);

  for (let i = 1; i < 4; i++) {
    const r = await login(ctx.port, 'wrong');
    assert.equal(r.status, 401, `第 ${i + 1} 次失败`);
    assert.equal(r.data.remaining, 4 - i);
  }

  const last = await login(ctx.port, 'wrong');
  assert.equal(last.status, 429, '第 5 次失败当场封禁并提示');
  assert.equal(last.data.banned, true);
  assert.equal(last.data.remaining, 0);
  assert.ok(last.data.retryAfterSec > 0, '给出解除倒计时');
  assert.ok(Number(last.res.headers.get('retry-after')) > 0);

  /* 页面刷新后也能问到锁定状态 */
  const st = await request(ctx.port, '/api/auth/status');
  assert.equal(st.status, 200);
  assert.equal(st.data.locked, true);
  assert.ok(st.data.retryAfterSec > 0);
  assert.equal(st.data.remaining, 0);

  const blocked = await request(ctx.port, '/api/auth/login', {
    method: 'POST',
    json: { username: 'admin', password: PASSWORD }
  });
  assert.equal(blocked.status, 429, '超限后即使密码正确也被拦截');
  assert.ok(Number(blocked.res.headers.get('retry-after')) > 0);
});


test('登录防护：可配置阈值，超限封禁、列表与解除', async (t) => {
  const { config, dir } = makeConfig({
    security: { loginRateLimit: { windowMs: 60000, max: 3, banMs: 60000 } }
  });
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const cookie = (await login(ctx.port)).cookie;

  for (let i = 0; i < 2; i += 1) {
    const r = await login(ctx.port, 'wrong-pass');
    assert.equal(r.status, 401, `第 ${i + 1} 次失败`);
    assert.equal(r.data.remaining, 2 - i);
  }

  /* 第三次失败正好触顶：当场返回 429 并告知封禁时长 */
  const hit = await login(ctx.port, 'wrong-pass');
  assert.equal(hit.status, 429, '触顶的那次就提示已封禁');
  assert.equal(hit.data.banned, true);
  assert.match(hit.data.error, /已被封禁/);

  const banned = await login(ctx.port);
  assert.equal(banned.status, 429, '达到阈值后直接封禁');
  assert.equal(banned.data.banned, true);
  assert.ok(banned.data.until > Date.now(), '临时封禁带解除时间');

  const info = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(info.data.rateLimit.banMs, 60000);
  assert.ok(info.data.rateLimit.options.bans.includes(0), '可选"永久"');
  const row = info.data.rateLimit.bans.find((b) => b.ip === '127.0.0.1');
  assert.ok(row, '封禁列表里应有该 IP');
  assert.equal(row.failures, 3);
  assert.ok(row.bannedAt > 0);

  /* 设置校验：不在档位里的值拒绝 */
  const badWindow = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { loginRateLimit: { windowMs: 1234 } }
  });
  assert.equal(badWindow.status, 400);
  const badBan = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { loginRateLimit: { banMs: 123 } }
  });
  assert.equal(badBan.status, 400);

  const okSet = await request(ctx.port, '/api/admin/settings', {
    method: 'POST',
    cookie,
    json: { loginRateLimit: { windowMs: 300000, max: 10, banMs: 0 } }
  });
  assert.equal(okSet.status, 200);
  const after = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(after.data.rateLimit.windowMs, 300000);
  assert.equal(after.data.rateLimit.max, 10);
  assert.equal(after.data.rateLimit.banMs, 0, '0 表示永久');

  /* 解除封禁后立刻可以登录 */
  const unban = await request(ctx.port, '/api/admin/bans/unban', {
    method: 'POST', cookie, json: { ip: '127.0.0.1' }
  });
  assert.equal(unban.status, 200);
  assert.equal(unban.data.removed, true);
  assert.equal((await login(ctx.port)).status, 200, '解除后可正常登录');

  /* 永久封禁：until 为 null */
  for (let i = 0; i < 10; i += 1) await login(ctx.port, 'wrong-pass');
  const perm = await login(ctx.port);
  assert.equal(perm.status, 429);
  assert.equal(perm.data.until, null, '永久封禁没有解除时间');
  assert.match(perm.data.error, /永久/);

  const cleared = await request(ctx.port, '/api/admin/bans/clear', { method: 'POST', cookie });
  assert.equal(cleared.status, 200);
  assert.ok(cleared.data.removed >= 1);
  assert.equal((await request(ctx.port, '/api/admin/security', { cookie })).data.rateLimit.bans.length, 0);
});

test('反代后按 X-Forwarded-For 记录真实 IP', async (t) => {
  const { config, dir } = makeConfig({
    security: {
      trustProxy: 1,
      loginRateLimit: { windowMs: 60000, max: 5, banMs: 60000 },
      captcha: { enabled: false, type: 'image' },
      geoLookup: { enabled: false }
    }
  });
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const r = await request(ctx.port, '/api/auth/login', {
    method: 'POST',
    json: { username: 'admin', password: PASSWORD },
    headers: { 'X-Forwarded-For': '203.0.113.9' }
  });
  assert.equal(r.status, 200);
  const cookie = r.cookies[0].split(';')[0];

  const sec = await request(ctx.port, '/api/admin/security', {
    cookie,
    headers: { 'X-Forwarded-For': '203.0.113.9' }
  });
  assert.equal(sec.data.rateLimit.logs[0].ip, '203.0.113.9', '日志里应是真实访客 IP');
  assert.equal(sec.data.rateLimit.logs[0].ok, true);
  assert.equal(sec.data.network.ip, '203.0.113.9');
  assert.equal(sec.data.network.forwardedFor, '203.0.113.9');
  assert.equal(sec.data.network.trustProxy, 1);
});

test('安全设置：地区识别开关可保存与校验', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const cookie = (await login(ctx.port)).cookie;

  const info = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(info.data.geo.enabled, false, '测试配置里默认关闭');

  const on = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { geoLookup: { enabled: true } }
  });
  assert.equal(on.status, 200);
  assert.ok(on.data.changed.includes('geo'));

  const after = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(after.data.geo.enabled, true, '开启后立即生效');

  const bad = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { geoLookup: { enabled: 'yes' } }
  });
  assert.equal(bad.status, 400);
});

test('上传结果返回解码后的中文文件名，不误报失败', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const cookie = (await login(ctx.port)).cookie;
  const r = await request(ctx.port, '/api/upload', {
    method: 'POST',
    cookie,
    form: form([{ name: '海边日落.jpg', data: await makeJpeg(), type: 'image/jpeg' }])
  });

  assert.equal(r.status, 201);
  assert.equal(r.data.created.length, 1);
  assert.equal(r.data.created[0].fileNames[0], '海边日落.jpg', '文件名应与浏览器发送的一致');
  assert.deepEqual(r.data.errors, [], '不应产生错误项');
});

test('上传并发数可配置且被校验', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const cookie = (await login(ctx.port)).cookie;
  const info = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(info.data.upload.concurrency, 2, '默认 2 组');

  const ok = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { uploadConcurrency: 3 }
  });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.changed.includes('upload'));

  const after = await request(ctx.port, '/api/admin/security', { cookie });
  assert.equal(after.data.upload.concurrency, 3);

  const bad = await request(ctx.port, '/api/admin/settings', {
    method: 'POST', cookie, json: { uploadConcurrency: 9 }
  });
  assert.equal(bad.status, 400);
});

test('图片直链可跨域引用，且对爬虫声明不索引', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const cookie = (await login(ctx.port)).cookie;
  const up = await request(ctx.port, '/api/upload', {
    method: 'POST',
    cookie,
    form: form([{ name: 'blog-ref.jpg', data: await makeJpeg(320, 240), type: 'image/jpeg' }])
  });
  assert.equal(up.status, 201);
  const id = up.data.created[0].id;

  const img = await request(ctx.port, `/i/${id}.jpg`, {
    headers: { Origin: 'https://blog.example.com' }
  });
  assert.equal(img.status, 200);
  assert.equal(img.res.headers.get('access-control-allow-origin'), '*');
  assert.equal(img.res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.match(img.res.headers.get('x-robots-tag') || '', /noimageindex/);
  assert.match(img.res.headers.get('access-control-expose-headers') || '', /Content-Range/);

  const pre = await request(ctx.port, `/i/${id}.jpg`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://blog.example.com', 'Access-Control-Request-Headers': 'range' }
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.res.headers.get('access-control-allow-origin'), '*');
});

test('robots.txt 禁止后台与图片，后台页面带 noindex', async (t) => {
  const { config, dir } = makeConfig();
  const ctx = await startServer(config);
  t.after(async () => {
    await stopServer(ctx);
    cleanup(dir);
  });

  const robots = await request(ctx.port, '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.res.headers.get('content-type') || '', /text\/plain/);
  assert.match(robots.text, /Disallow: \/manage\.html/);
  assert.match(robots.text, /Disallow: \/i\//);
  assert.match(robots.text, /Disallow: \/api\//);

  const manage = await request(ctx.port, '/manage.html');
  assert.equal(manage.status, 200);
  assert.match(manage.res.headers.get('x-robots-tag') || '', /noindex/);
  assert.match(manage.text, /name="robots"/);
});
