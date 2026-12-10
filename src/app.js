'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const { createStorage } = require('./storage/interface');
const { openDatabase, migrateFromJson } = require('./db');
const Gallery = require('./gallery');
const Categories = require('./categories');
const Auth = require('./auth');
const createBans = require('./bans');
const { createGeo } = require('./geo');
const { extractEmbeddedVideo } = require('./motion');

async function migrateEmbeddedMotionPhotos(storage, gallery) {
  const fsp = fs.promises;
  let changed = 0;
  const snapshot = gallery.all();
  for (const r of snapshot) {
    if (r.type === 'live') continue;
    const still = r.files.find((f) => f.kind === 'still');
    if (!still || !/\.jpe?g$/i.test(still.ext)) continue;
    try {
      const localPath = storage.localPath ? storage.localPath(still.path) : null;
      const buf = localPath ? await fsp.readFile(localPath) : await storage.getBuffer(still.path);
      const motion = extractEmbeddedVideo(buf);
      if (!motion) continue;
      const base = still.path.replace(/\.[^.]+$/, '');
      const motionRel = `${base}.mp4`;
      if (localPath) {
        await fsp.writeFile(localPath, motion.still);
        await fsp.writeFile(storage.localPath(motionRel), motion.video);
      } else {
        await storage.put(still.path, motion.still);
        await storage.put(motionRel, motion.video);
      }
      r.type = 'live';
      r.files.push({ kind: 'motion', path: motionRel, ext: '.mp4', size: motion.video.length });
      let total = 0;
      for (const f of r.files) {
        if (f.kind !== 'still' && f.kind !== 'motion') continue;
        f.size = await storage.size(f.path);
        total += f.size;
      }
      r.size = total;
      gallery.update(r.id, { type: r.type, size: r.size, files: r.files });
      changed += 1;
      console.log(`[motion] ${r.id} 已识别为实况照片（提取内嵌视频 ${Math.round(motion.video.length / 1024)}KB）`);
    } catch (e) {
      console.error(`[motion] ${r.id} 处理失败: ${e.message}`);
    }
  }
  if (changed) console.log(`[motion] 迁移完成，共升级 ${changed} 张实况照片`);
}

/** 预览图已取消：启动时把旧记录里的 preview 文件删掉，索引与体积一起更新 */
async function prunePreviews(storage, gallery) {
  let removed = 0;
  let freedTotal = 0;
  for (const r of gallery.all()) {
    const previews = r.files.filter((f) => f.kind === 'preview');
    if (!previews.length) continue;
    let freed = 0;
    for (const f of previews) {
      await storage.delete(f.path).catch(() => {});
      freed += f.size || 0;
    }
    r.files = r.files.filter((f) => f.kind !== 'preview');
    gallery.update(r.id, { files: r.files, size: Math.max(0, r.size - freed) });
    removed += previews.length;
    freedTotal += freed;
  }
  if (removed) console.log(`[preview] 已删除 ${removed} 个预览图，回收 ${Math.round(freedTotal / 1024)}KB`);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function cookieMiddleware() {
  return (req, res, next) => {
    req.cookies = {};
    const header = req.headers.cookie;
    if (header) {
      for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i < 1) continue;
        const name = part.slice(0, i).trim();
        if (!name) continue;
        let raw = part.slice(i + 1).trim();
        if (raw.length > 1 && raw[0] === '"' && raw[raw.length - 1] === '"') raw = raw.slice(1, -1);
        req.cookies[name] = safeDecode(raw);
      }
    }
    next();
  };
}

const CSP_BASE = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'"
];

/** Turnstile 需要放行 Cloudflare 的脚本、iframe 与回连；没启用就不放行 */
function buildCsp(config) {
  const c = config && config.security && config.security.captcha;
  const turnstile = !!(c && c.enabled && c.type === 'turnstile');
  if (!turnstile) return CSP_BASE.join('; ');
  const host = 'https://challenges.cloudflare.com';
  const parts = CSP_BASE.map((rule) => {
    if (rule.startsWith('script-src')) return `${rule} ${host}`;
    if (rule.startsWith('connect-src')) return `${rule} ${host}`;
    if (rule.startsWith('img-src')) return `${rule} ${host}`;
    return rule;
  });
  parts.push(`frame-src ${host}`);
  return parts.join('; ');
}

function securityHeaders(config) {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', buildCsp(config));
    next();
  };
}

function createApp(config, options = {}) {
  const app = express();
  app.disable('x-powered-by');

  /* 放在 Nginx/Caddy 后面时必须打开：否则 req.ip 全是 127.0.0.1，
     登录日志与 IP 封禁会把所有访客当成同一个来源。默认不信任，防止伪造请求头。 */
  const trustProxy = config.security && config.security.trustProxy;
  if (trustProxy !== undefined && trustProxy !== null && trustProxy !== false) {
    app.set('trust proxy', trustProxy);
  }

  const rootDir = process.cwd();
  const dataDir = config.dataDir
    ? path.resolve(rootDir, config.dataDir)
    : path.resolve(rootDir, process.env.IB_DATA_DIR || 'data');
  const publicDir = config.publicDir ? path.resolve(rootDir, config.publicDir) : path.join(rootDir, 'public');

  const db = openDatabase(path.join(dataDir, 'index.db'));
  migrateFromJson(db, dataDir);

  const storage = createStorage(config.storage);
  const gallery = Gallery(db);
  const categories = Categories(db);
  const bans = createBans(db);
  const geo = createGeo(config, options.geoFetch ? { fetchImpl: options.geoFetch } : {});
  const auth = Auth(config).attachBans(bans).attachGeo(geo);

  app.use(express.json({ limit: '64kb' }));
  app.use(securityHeaders(config));
  app.use(cookieMiddleware());

  app.use('/api', require('./routes/auth')({ config, auth }));
  const apiRoutes = require('./routes/api');
  app.use('/api', apiRoutes.createApiRouter({
    config, storage, gallery, auth, categories, geo,
    persist: typeof options.persistConfig === 'function' ? options.persistConfig : null
  }));
  app.use('/', apiRoutes.createFileRouter({ config, storage, gallery }));

  /* 上传已经并入后台，旧地址直接跳过去 */
  app.get('/upload.html', (req, res) => res.redirect(301, '/manage.html#/upload'));

  app.use((req, res, next) => {
    if (req.path === '/' || req.path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    /* 后台与登录页不参与收录；robots.txt 之外的第二道保险 */
    if (req.path === '/manage.html' || req.path === '/login.html' || req.path === '/upload.html') {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    next();
  });

  app.use(express.static(publicDir, { maxAge: 0, etag: true }));

  app.use((req, res, next) => {
    res.status(404).sendFile(path.join(publicDir, '404.html'), (err) => {
      if (err) next(err);
    });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const isApi = req.path.startsWith('/api/') || req.path === '/api';

    if (err && err.type === 'entity.parse.failed') {
      return isApi
        ? res.status(400).json({ error: '请求体不是合法的 JSON' })
        : res.status(400).type('text/plain; charset=utf-8').send('请求体格式错误');
    }
    if (err && err.type === 'entity.too.large') {
      return isApi
        ? res.status(413).json({ error: '请求体过大' })
        : res.status(413).type('text/plain; charset=utf-8').send('请求体过大');
    }

    console.error(`[error] ${req.method} ${req.originalUrl} -> ${(err && err.message) || err}`);
    if (err && err.stack) console.error(err.stack);

    if (isApi) return res.status(500).json({ error: '服务器内部错误' });
    res.status(500).type('text/html; charset=utf-8').send(
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>500 · 出错了</title>' +
      '<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;flex-direction:column;gap:8px}</style>' +
      '</head><body><h1>500</h1><p>服务器内部错误，请稍后再试。</p><p><a href="/">返回画廊</a></p></body></html>'
    );
  });

  app.context = { config, db, dataDir, storage, gallery, auth, categories, bans, geo };

  migrateEmbeddedMotionPhotos(storage, gallery).catch((e) => {
    console.error(`[motion] 迁移失败: ${e.message}`);
  });
  prunePreviews(storage, gallery).catch((e) => {
    console.error(`[preview] 清理失败: ${e.message}`);
  });

  app.close = () => {
    try {
      db.close();
    } catch {}
  };

  return app;
}

module.exports = { createApp, cookieMiddleware };
