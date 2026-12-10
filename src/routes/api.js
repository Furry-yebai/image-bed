'use strict';

const express = require('express');
const multer = require('multer');
const os = require('os');
const path = require('path');
const { processUploadedFile, groupByBaseName, buildRecord, generateDerivatives } = require('../upload');
const { slugFromName, decodeOriginalName } = require('../util');
const { COOKIE_NAME } = require('../auth');

/** 会话有效期可选档位（天） */
const SESSION_DAY_OPTIONS = [1, 3, 7, 14, 30, 90, 365];
/** 同时上传的组数 */
const UPLOAD_CONCURRENCY_OPTIONS = [1, 2, 3, 4];

/** 登录防护的可选档位：统计时长 / 允许失败次数 / 封禁时长（0 = 永久） */
const RATE_LIMIT_OPTIONS = {
  windows: [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000],
  maxes: [3, 5, 10, 20],
  bans: [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000, 24 * 3600 * 1000, 7 * 24 * 3600 * 1000, 0]
};

function publicShape(record) {
  const file = (kind) => record.files.find((f) => f.kind === kind);
  const still = file('still');
  const thumb = file('thumb');
  const motion = record.type === 'live' ? file('motion') : null;
  /* 缩略图用随机名（thumb.key），重传或重命名后 CDN 不会命中旧缓存；
     老记录的缩略图没有 key，继续用 /thumb。 */
  return {
    id: record.id,
    type: record.type,
    category: record.category || '',
    createdAt: record.createdAt,
    size: record.size,
    width: record.width,
    height: record.height,
    hdr: record.hdr,
    ultraHd: record.ultraHd,
    ext: still ? still.ext : null,
    url: `/i/${record.id}${still && still.ext ? still.ext : ''}`,
    thumbUrl: thumb ? `/i/${record.id}/${thumb.key || 'thumb'}${thumb.ext || ''}` : null,
    motionUrl: motion ? `/i/${record.id}/motion${motion.ext || ''}` : null
  };
}

function serveFile(storage, relPath, req, res) {
  storage.size(relPath).then((total) => {
    const mime = storage.mime(relPath);
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    /* 明确是"内联显示的图片/视频"，避免被中间层当成附件或文档处理 */
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(path.basename(relPath))}"`);

    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        let start = m[1] ? parseInt(m[1], 10) : 0;
        let end = m[2] ? parseInt(m[2], 10) : total - 1;
        if (isNaN(start) || start >= total) {
          res.setHeader('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        if (end >= total) end = total - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', end - start + 1);
        res.setHeader('Content-Type', mime);
        storage.readStream(relPath, { start, end }).pipe(res);
        return;
      }
    }
    res.setHeader('Content-Length', total);
    res.setHeader('Content-Type', mime);
    storage.getStream(relPath).pipe(res);
  }).catch((err) => {
    if (err && err.code === 'ENOENT') return res.status(404).json({ error: '文件不存在' });
    res.status(500).json({ error: '读取失败' });
  });
}

module.exports = { createApiRouter, createFileRouter };

function createApiRouter({ config, storage, gallery, auth, categories, geo, persist }) {
  function uploadConcurrency() {
    const n = Number(config.upload && config.upload.concurrency);
    return UPLOAD_CONCURRENCY_OPTIONS.includes(n) ? n : 2;
  }

  const router = express.Router();
  const shape = publicShape;

  /* 把改动写回 config/config.json；写不进去就把原因带回去给前端 */
  function persistConfig() {
    if (typeof persist !== 'function') return { ok: false, error: '没有配置文件写入通道' };
    try {
      persist(config);
      return { ok: true };
    } catch (e) {
      console.error(`[config] 写入失败: ${e.message}`);
      return { ok: false, error: /EROFS|EACCES|EPERM/.test(e.message) ? '配置文件只读' : e.message };
    }
  }

  async function pruneOrphansIn(pageRecords) {
    for (const r of pageRecords) {
      const still = r.files.find((f) => f.kind === 'still');
      if (!still || !(await storage.exists(still.path))) {
        gallery.remove(r.id);
        for (const f of r.files) {
          if (f.kind !== 'still') await storage.delete(f.path);
        }
        continue;
      }
      const motion = r.files.find((f) => f.kind === 'motion');
      if (motion && !(await storage.exists(motion.path))) {
        r.type = 'image';
        r.files = r.files.filter((f) => f.kind !== 'motion');
        gallery.update(r.id, { type: 'image', files: r.files });
      }
    }
  }

  router.get('/images', async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 24, 100);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const sort = req.query.sort === 'oldest' ? 'oldest' : 'latest';
    const type = ['live', 'hdr', 'uhd', 'uncat'].includes(req.query.type) ? req.query.type : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    const valid = [];
    let c = cursor;
    let guard = 0;
    let lastScanned = null;
    let hasMore = false;
    while (valid.length < limit && guard++ < 1000) {
      const page = gallery.listAfter(c, limit, sort === 'oldest' ? 'asc' : 'desc');
      if (!page.items.length) break;
      await pruneOrphansIn(page.items);

      let consumedAll = true;
      for (const r of page.items) {
        lastScanned = r;
        const still = r.files.find((f) => f.kind === 'still');
        if (!still) continue;
        const exists = await storage.exists(still.path);
        if (!exists) { gallery.remove(r.id); continue; }
        if (category && (r.category || '') !== category) continue;
        if (type === 'live' && r.type !== 'live') continue;
        if (type === 'hdr' && !r.hdr) continue;
        if (type === 'uhd' && !r.ultraHd) continue;
        if (type === 'uncat' && (r.category || '')) continue;
        if (q && !String(r.id).includes(q) && !(r.category || '').includes(q)) continue;
        valid.push(r);
        if (valid.length >= limit) { consumedAll = false; break; }
      }

      hasMore = !consumedAll || page.hasMore;
      if (!hasMore) break;
      if (!consumedAll) break;
      c = page.nextCursor;
    }

    res.json({
      items: valid.map(shape),
      nextCursor: hasMore && lastScanned ? gallery.encodeCursor(lastScanned) : null,
      total: gallery.countFiltered({ category, type, q })
    });
  });

  /** 后台概览：总量 / 体积 / 类型分布 / 每个分类的张数 */
  router.get('/admin/overview', auth.requireAuth.bind(auth), (req, res) => {
    const o = gallery.overview();
    const counts = new Map(o.byCategory.map((c) => [c.name, c]));
    const list = categories.all().map((name) => ({
      name,
      count: counts.get(name) ? counts.get(name).count : 0,
      bytes: counts.get(name) ? counts.get(name).bytes : 0
    }));
    /* 分类被删除但图片仍挂着名字的，也列出来，避免图片失联 */
    for (const c of o.byCategory) {
      if (!categories.has(c.name)) list.push({ name: c.name, count: c.count, bytes: c.bytes, orphan: true });
    }
    res.json({
      total: o.total,
      bytes: o.bytes,
      live: o.live,
      hdr: o.hdr,
      uhd: o.uhd,
      uncategorized: o.uncategorized,
      categories: list,
      recent: gallery.recent(8).map(shape),
      timeline: gallery.timeline(6)
    });
  });

  /** 批量：删除或归类 */
  router.post('/images/batch', auth.requireAuth.bind(auth), async (req, res) => {
    const body = req.body || {};
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((x) => typeof x === 'string' && x).slice(0, 500)
      : [];
    if (!ids.length) return res.status(400).json({ error: '没有选中任何图片' });

    if (body.action === 'delete') {
      let affected = 0;
      for (const id of ids) {
        const record = gallery.get(id);
        if (!record) continue;
        for (const f of record.files) await storage.delete(f.path);
        gallery.remove(record.id);
        affected += 1;
      }
      return res.json({ ok: true, affected });
    }

    if (body.action === 'category') {
      const name = typeof body.category === 'string' ? body.category.trim() : '';
      if (name && !categories.has(name)) return res.status(400).json({ error: '分类不存在' });
      let affected = 0;
      for (const id of ids) {
        if (gallery.update(id, { category: name })) affected += 1;
      }
      return res.json({ ok: true, affected, category: name });
    }

    return res.status(400).json({ error: '未知的操作' });
  });

  router.get('/stats', (req, res) => {
    res.json(gallery.stats());
  });

  router.get('/categories', (req, res) => {
    res.json({ categories: categories.all() });
  });

  router.post('/categories', auth.requireAuth.bind(auth), (req, res) => {
    const name = (req.body && req.body.name) || '';
    const result = categories.add(name);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
  });

  router.patch('/categories/:name', auth.requireAuth.bind(auth), (req, res) => {
    const oldName = req.params.name;
    const newName = (req.body && req.body.name) || '';
    const result = categories.rename(oldName, newName);
    if (result.error) return res.status(400).json({ error: result.error });
    if (oldName !== newName.trim()) {
      gallery.setCategory(oldName, newName.trim());
    }
    res.json(result);
  });

  router.delete('/categories/:name', auth.requireAuth.bind(auth), (req, res) => {
    const name = req.params.name;
    const result = categories.remove(name);
    if (result.error) return res.status(400).json({ error: result.error });
    gallery.setCategory(name, '');
    res.json(result);
  });

  router.patch('/images/:id', auth.requireAuth.bind(auth), (req, res) => {
    const record = gallery.get(req.params.id);
    if (!record) return res.status(404).json({ error: '记录不存在' });
    const category = typeof (req.body && req.body.category) === 'string' ? req.body.category.trim() : '';
    const updated = gallery.update(record.id, { category });
    res.json({ ok: true, category: updated.category });
  });

  /** 重命名：只换公开 ID（也就是直链里的文件名），磁盘上的文件不动 */
  router.post('/images/:id/rename', auth.requireAuth.bind(auth), (req, res) => {
    const record = gallery.get(req.params.id);
    if (!record) return res.status(404).json({ error: '记录不存在' });
    const raw = req.body && typeof req.body.name === 'string' ? req.body.name : '';
    if (!raw.trim()) return res.status(400).json({ error: '名称不能为空' });
    const next = slugFromName(raw);
    if (next === record.id) return res.json({ ok: true, item: shape(record) });
    if (gallery.get(next)) return res.status(409).json({ error: '这个名字已经被占用了' });
    const updated = gallery.rename(record.id, next);
    if (!updated) return res.status(500).json({ error: '重命名失败' });
    console.log(`[rename] ${record.id} -> ${next}`);
    res.json({ ok: true, item: shape(updated) });
  });

  /** 安全管理：密码、会话、限流、上传限制、安全头一览 */
  /** 安全管理：账号、会话、人机验证、登录日志、限流、上传限制 */
  router.get('/admin/security', auth.requireAuth.bind(auth), (req, res) => {
    const cfg = (config.security && config.security.captcha) || {};
    const captchaView = require('../captcha').publicConfig(config);

    /* 给后台一个"反代到应用这一段到底看到了什么"的快照，方便定位 IP 不对的问题 */
    const trust = req.app.get('trust proxy');
    const network = {
      ip: req.ip || '',
      socketIp: (req.socket && (req.socket.remoteAddress || '')) || '',
      forwardedFor: String(req.headers['x-forwarded-for'] || ''),
      realIp: String(req.headers['x-real-ip'] || ''),
      forwardedProto: String(req.headers['x-forwarded-proto'] || ''),
      trustProxy: trust === undefined ? false : trust
    };

    const logs = auth.loginLogs(20);
    if (geo) logs.forEach((l) => geo.attach(l));

    const bans = auth.listBans().map((b) => {
      if (geo) geo.ensure(b.ip);
      return {
        ip: b.ip,
        failures: b.failures,
        reason: b.reason || '',
        bannedAt: b.banned_at,
        until: b.expires_at,
        hits: b.hits,
        lastAt: b.last_at,
        region: geo ? geo.cachedLabel(b.ip) : ''
      };
    });

    res.json({
      network,
      geo: {
        enabled: geo ? geo.enabled() : false,
        pending: logs.some((l) => l.geoPending) || bans.some((b) => !b.region)
      },
      username: config.user.username,
      session: {
        maxAgeDays: auth.sessionMaxAgeDays(),
        options: SESSION_DAY_OPTIONS,
        cookieSecure: !!config.session.cookieSecure,
        rotatedAt: config.session.secretRotatedAt || null
      },
      captcha: {
        enabled: !!cfg.enabled,
        type: cfg.type === 'turnstile' ? 'turnstile' : 'image',
        siteKey: cfg.turnstileSiteKey || '',
        hasSecret: !!cfg.turnstileSecret,
        ready: captchaView.ready
      },
      rateLimit: {
        windowMs: auth.rlWindowMs,
        max: auth.rlMax,
        banMs: auth.rlBanMs,
        options: RATE_LIMIT_OPTIONS,
        blocked: auth.failedLogins(),
        bans,
        logs
      },
      upload: {
        maxFileSizeMB: config.upload.maxFileSizeMB,
        maxFiles: config.upload.maxFiles,
        concurrency: uploadConcurrency(),
        concurrencyOptions: UPLOAD_CONCURRENCY_OPTIONS,
        allowedExtensions: config.upload.allowedExtensions
      },
      storage: { type: config.storage.type },
      passwordUpdatedAt: config.user.passwordUpdatedAt || null,
      persisted: typeof persist === 'function'
    });
  });

  /** 保存设置：会话有效期、人机验证 */
  router.post('/admin/settings', auth.requireAuth.bind(auth), (req, res) => {
    const body = req.body || {};
    const changed = [];

    if (body.sessionMaxAgeDays !== undefined) {
      const days = Number(body.sessionMaxAgeDays);
      if (!Number.isFinite(days) || days < 1 || days > 365) {
        return res.status(400).json({ error: '会话有效期需要在 1 到 365 天之间' });
      }
      auth.setSessionMaxAgeDays(Math.round(days));
      changed.push('session');
    }

    if (body.captcha && typeof body.captcha === 'object') {
      const c = body.captcha;
      const next = { ...((config.security && config.security.captcha) || {}) };

      if (c.enabled !== undefined) next.enabled = !!c.enabled;
      if (c.type !== undefined) {
        if (c.type !== 'image' && c.type !== 'turnstile') {
          return res.status(400).json({ error: '不支持的人机验证类型' });
        }
        next.type = c.type;
      }
      if (typeof c.turnstileSiteKey === 'string') next.turnstileSiteKey = c.turnstileSiteKey.trim();
      if (Object.prototype.hasOwnProperty.call(c, 'turnstileSecret')) {
        next.turnstileSecret = typeof c.turnstileSecret === 'string' ? c.turnstileSecret.trim() : '';
      }

      if (next.enabled && next.type === 'turnstile' && (!next.turnstileSiteKey || !next.turnstileSecret)) {
        return res.status(400).json({ error: '启用 Turnstile 需要同时填写 Site Key 与 Secret Key' });
      }

      config.security = config.security || {};
      config.security.captcha = next;
      changed.push('captcha');
    }

    if (body.loginRateLimit && typeof body.loginRateLimit === 'object') {
      const rl = body.loginRateLimit;
      const prev = (config.security && config.security.loginRateLimit) || {};
      const next = { ...prev };

      if (rl.windowMs !== undefined) {
        if (!RATE_LIMIT_OPTIONS.windows.includes(Number(rl.windowMs))) {
          return res.status(400).json({ error: '不支持的统计时长' });
        }
        next.windowMs = Number(rl.windowMs);
      }
      if (rl.max !== undefined) {
        if (!RATE_LIMIT_OPTIONS.maxes.includes(Number(rl.max))) {
          return res.status(400).json({ error: '不支持的失败次数' });
        }
        next.max = Number(rl.max);
      }
      if (rl.banMs !== undefined) {
        if (!RATE_LIMIT_OPTIONS.bans.includes(Number(rl.banMs))) {
          return res.status(400).json({ error: '不支持的封禁时长' });
        }
        next.banMs = Number(rl.banMs);
      }

      config.security = config.security || {};
      config.security.loginRateLimit = next;
      changed.push('rateLimit');
    }

    if (body.uploadConcurrency !== undefined) {
      const n = Number(body.uploadConcurrency);
      if (!UPLOAD_CONCURRENCY_OPTIONS.includes(n)) {
        return res.status(400).json({ error: '同时上传数只支持 1~4' });
      }
      config.upload.concurrency = n;
      changed.push('upload');
    }

    if (body.geoLookup && typeof body.geoLookup === 'object') {
      if (typeof body.geoLookup.enabled !== 'boolean') {
        return res.status(400).json({ error: '地区识别开关需要是 true 或 false' });
      }
      config.security = config.security || {};
      config.security.geoLookup = { enabled: body.geoLookup.enabled };
      changed.push('geo');
    }

    if (!changed.length) return res.status(400).json({ error: '没有需要保存的设置' });

    const saved = persistConfig();
    res.json({ ok: true, persisted: saved.ok, persistError: saved.error || null, changed });
  });

  /** 改密码：需要当前密码；成功后立刻换密钥，所有设备强制重新登录 */
  router.post('/admin/password', auth.requireAuth.bind(auth), async (req, res) => {
    const body = req.body || {};
    const current = typeof body.current === 'string' ? body.current : '';
    const next = typeof body.next === 'string' ? body.next : '';
    const result = await auth.changePassword(current, next);
    if (result.error) return res.status(400).json({ error: result.error });

    /* 密码变了，旧会话就不该再有效 */
    auth.rotateSecret();
    auth.logs.length = 0;
    const saved = persistConfig();
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true, persisted: saved.ok, persistError: saved.error || null, revoked: true });
  });

  /** 解除某个 IP 的封禁 */
  router.post('/admin/bans/unban', auth.requireAuth.bind(auth), (req, res) => {
    const ip = req.body && typeof req.body.ip === 'string' ? req.body.ip.trim() : '';
    if (!ip) return res.status(400).json({ error: '缺少 IP' });
    const removed = auth.unban(ip);
    res.json({ ok: true, removed });
  });

  /** 清空封禁名单 */
  router.post('/admin/bans/clear', auth.requireAuth.bind(auth), (req, res) => {
    const removed = auth.unbanAll();
    res.json({ ok: true, removed });
  });

  /** 让所有设备退出：换会话密钥，旧 cookie 全部失效 */
  router.post('/admin/session/revoke', auth.requireAuth.bind(auth), (req, res) => {
    auth.rotateSecret();
    const saved = persistConfig();
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true, persisted: saved.ok, persistError: saved.error || null });
  });

  router.post('/upload', auth.requireAuth.bind(auth), (req, res) => {
    const allowed = config.upload.allowedExtensions;
    const storage_ = multer.diskStorage({
      destination: (r, f, cb) => cb(null, os.tmpdir()),
      filename: (r, f, cb) => cb(null, `ib-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    });
    const up = multer({
      storage: storage_,
      limits: { fileSize: config.upload.maxFileSizeMB * 1024 * 1024, files: config.upload.maxFiles },
      fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) return cb(null, true);
        cb(new Error(`不支持的文件类型: ${ext}`));
      }
    });

    up.array('files')(req, res, async (err) => {
      if (err) {
        const code = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        return res.status(code).json({ error: code === 413 ? `单个文件超过 ${config.upload.maxFileSizeMB}MB 上限` : err.message });
      }
      const files = req.files || [];
      if (files.length === 0) return res.status(400).json({ error: '未选择文件' });
      const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';

      const processed = [];
      /* 本次请求里已经占用的 ID：同名的第二张自动变成 name-2 */
      const claimed = new Set();
      const taken = (id) => claimed.has(id) || !!gallery.get(id);
      try {
        for (const f of files) {
          const result = await processUploadedFile(config, storage, f, taken);
          const list = Array.isArray(result) ? result : [result];
          list.forEach((r) => claimed.add(r.id));
          processed.push(...list);
        }
      } catch (e) {
        console.error(`[upload] 存储失败: ${e.message}`);
        return res.status(500).json({ error: `存储失败: ${e.message}` });
      }

      const created = [];
      const errors = [];
      const createdGroups = [];
      const groups = groupByBaseName(processed);
      for (const group of groups) {
        let record;
        try {
          record = await buildRecord(config, storage, group);
        } catch (e) {
          errors.push({ name: decodeOriginalName(group[0].originalname), error: `处理失败: ${e.message}` });
          for (const f of group) await storage.delete(f.path).catch(() => {});
          continue;
        }
        if (!record) {
          errors.push({ name: decodeOriginalName(group[0].originalname), error: '无法识别为图片或实况照片' });
          for (const f of group) await storage.delete(f.path).catch(() => {});
          continue;
        }
        record.category = categories.all().includes(category) ? category : '';

        const used = new Set(record.files.map((f) => f.path));
        for (const f of group) {
          if (!used.has(f.path)) await storage.delete(f.path).catch(() => {});
        }

        const saved = gallery.add(record);
        let finalRecord = saved;
        try {
          await generateDerivatives(config, storage, record);
          finalRecord = gallery.update(record.id, record) || saved;
        } catch {}

        created.push(finalRecord);
        createdGroups.push(group);
      }

      console.log(`[upload] files=${files.length} created=${created.length} errors=${errors.length}`);
      res.status(201).json({
        created: created.map((rec, i) => ({
          ...shape(rec),
          fileNames: createdGroups[i].map((f) => decodeOriginalName(f.originalname))
        })),
        errors
      });
    });
  });

  router.delete('/images/:id', auth.requireAuth.bind(auth), async (req, res) => {
    const record = gallery.get(req.params.id);
    if (!record) return res.status(404).json({ error: '记录不存在' });
    for (const f of record.files) {
      await storage.delete(f.path);
    }
    gallery.remove(record.id);
    res.json({ ok: true });
  });

  return router;
};

function createFileRouter({ config, storage, gallery }) {
  const router = express.Router();
  const KINDS = new Set(['thumb', 'preview', 'motion']);

  /* 图片是公开资源：允许博客等外部站点直接引用，也允许 canvas/脚本读取。
     同时对爬虫声明「不索引」，避免被图片搜索收录。 */
  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Disposition');
    res.setHeader('Timing-Allow-Origin', '*');
    res.setHeader('X-Robots-Tag', 'noindex, noimageindex');
    /* 带 Range 等自定义头的跨域请求会先发预检，这里直接放行 */
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  /* 去掉路径末段的扩展名：/i/abc.jpg → abc，/i/abc/thumb.webp → thumb */
  function stripExt(name) {
    const s = String(name || '');
    const dot = s.lastIndexOf('.');
    return dot > 0 ? s.slice(0, dot) : s;
  }

  /* 先按完整名字找记录（兼容 ID 里带点的情况），找不到再当作带了扩展名 */
  function resolveId(name) {
    return gallery.get(name) ? name : stripExt(name);
  }

  /* 段名既可能是 still/thumb/motion 这类固定名字，也可能是缩略图的随机名 */
  function findFile(record, seg) {
    if (seg === 'still' || KINDS.has(seg)) {
      return record.files.find((f) => f.kind === seg) || null;
    }
    return record.files.find((f) => f.key === seg) || null;
  }

  function serveKind(id, seg, req, res) {
    const record = gallery.get(id);
    if (!record) return res.status(404).json({ error: '图片不存在' });
    let file = findFile(record, seg);
    if (!file && (seg === 'thumb' || seg === 'preview')) {
      /* 老链接没有 key，或预览图已取消：回退到原图 */
      file = record.files.find((f) => f.kind === 'still');
      if (!file) return res.status(404).json({ error: '无可用文件' });
    }
    if (!file) return res.status(404).json({ error: '文件不存在' });
    serveFile(storage, file.path, req, res);
  }

  /* 原图：/i/<id> 与 /i/<id>.<ext> 等价 */
  router.get('/i/:name', (req, res) => {
    serveKind(resolveId(req.params.name), 'still', req, res);
  });
  /* 派生文件：/i/<id>/thumb、/i/<id>/<随机名>.webp、/i/<id>/motion.mp4 */
  router.get('/i/:name/:seg', (req, res) => {
    serveKind(resolveId(req.params.name), stripExt(req.params.seg), req, res);
  });

  return router;
}
