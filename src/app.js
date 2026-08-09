'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const { createStorage } = require('./storage/interface');
const Gallery = require('./gallery');
const Categories = require('./categories');
const Auth = require('./auth');
const { extractEmbeddedVideo } = require('./motion');

async function migrateEmbeddedMotionPhotos(storage, gallery) {
  const fsp = fs.promises;
  let changed = 0;
  for (const r of gallery.records) {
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

function cookieMiddleware() {
  return (req, res, next) => {
    req.cookies = {};
    const header = req.headers.cookie;
    if (header) {
      for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i > -1) {
          req.cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
        }
      }
    }
    next();
  };
}

function createApp(config) {
  const app = express();
  app.disable('x-powered-by');

  const storage = createStorage(config.storage);
  const gallery = Gallery(path.join(process.cwd(), 'data', 'index.json'));
  const categories = Categories(path.join(process.cwd(), 'data', 'categories.json'));
  const auth = Auth(config);

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieMiddleware());

  app.use('/api', require('./routes/auth')({ config, auth }));
  const apiRoutes = require('./routes/api');
  app.use('/api', apiRoutes.createApiRouter({ config, storage, gallery, auth, categories }));
  app.use('/', apiRoutes.createFileRouter({ storage, gallery }));

  app.use((req, res, next) => {
    if (req.path === '/' || req.path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.static(path.join(process.cwd(), 'public'), { maxAge: 0, etag: true }));

  app.use((req, res) => {
    res.status(404).sendFile(path.join(process.cwd(), 'public', '404.html'));
  });

  app.context = { config, storage, gallery, auth, categories };

  migrateEmbeddedMotionPhotos(storage, gallery).catch((e) => {
    console.error(`[motion] 迁移失败: ${e.message}`);
  });

  return app;
}

module.exports = { createApp, cookieMiddleware };
