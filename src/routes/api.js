'use strict';

const express = require('express');
const multer = require('multer');
const os = require('os');
const path = require('path');
const { processUploadedFile, groupByBaseName, buildRecord, generateDerivatives } = require('../upload');

function publicShape(record) {
  const file = (kind) => record.files.find((f) => f.kind === kind);
  const still = file('still');
  const thumb = file('thumb') || file('preview');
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
    url: `/i/${record.id}`,
    thumbUrl: thumb ? `/i/${record.id}/thumb` : null,
    previewUrl: file('preview') ? `/i/${record.id}/preview` : null,
    motionUrl: record.type === 'live' ? `/i/${record.id}/motion` : null
  };
}

function serveFile(storage, relPath, req, res) {
  storage.size(relPath).then((total) => {
    const mime = storage.mime(relPath);
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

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

function createApiRouter({ config, storage, gallery, auth, categories }) {
  const router = express.Router();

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
    const valid = [];
    let c = cursor;
    let guard = 0;
    let lastId = null;
    let hasMore = false;
    while (valid.length < limit && guard++ < 1000) {
      const page = gallery.listAfter(c, limit, sort === 'oldest' ? 'asc' : 'desc');
      if (!page.items.length) break;
      await pruneOrphansIn(page.items);
      for (const r of page.items) {
        lastId = r.id;
        const still = r.files.find((f) => f.kind === 'still');
        if (!still) continue;
        const exists = await storage.exists(still.path);
        if (!exists) { gallery.remove(r.id); continue; }
        if (category && (r.category || '') !== category) continue;
        valid.push(r);
        if (valid.length >= limit) break;
      }
      hasMore = !!page.nextCursor;
      if (!hasMore) break;
      c = page.nextCursor;
    }
    res.json({
      items: valid.map(publicShape),
      nextCursor: hasMore ? lastId : null,
      total: gallery.count()
    });
  });

  router.get('/stats', (req, res) => {
    res.json({ total: gallery.count(), images: gallery.records.filter((r) => r.type === 'image').length, live: gallery.records.filter((r) => r.type === 'live').length });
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
      for (const r of gallery.records) {
        if ((r.category || '') === oldName) {
          gallery.update(r.id, { category: newName.trim() });
        }
      }
    }
    res.json(result);
  });

  router.delete('/categories/:name', auth.requireAuth.bind(auth), (req, res) => {
    const name = req.params.name;
    const result = categories.remove(name);
    if (result.error) return res.status(400).json({ error: result.error });
    for (const r of gallery.records) {
      if ((r.category || '') === name) {
        gallery.update(r.id, { category: '' });
      }
    }
    res.json(result);
  });

  router.patch('/images/:id', auth.requireAuth.bind(auth), (req, res) => {
    const record = gallery.get(req.params.id);
    if (!record) return res.status(404).json({ error: '记录不存在' });
    const category = typeof (req.body && req.body.category) === 'string' ? req.body.category.trim() : '';
    const updated = gallery.update(record.id, { category });
    res.json({ ok: true, category: updated.category });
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
      try {
        for (const f of files) {
          const result = await processUploadedFile(config, storage, f);
          if (Array.isArray(result)) processed.push(...result);
          else processed.push(result);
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
          errors.push({ name: group[0].originalname, error: `处理失败: ${e.message}` });
          for (const f of group) await storage.delete(f.path).catch(() => {});
          continue;
        }
        if (!record) {
          errors.push({ name: group[0].originalname, error: '无法识别为图片或实况照片' });
          for (const f of group) await storage.delete(f.path).catch(() => {});
          continue;
        }
        record.category = categories.all().includes(category) ? category : '';
        const saved = gallery.add(record);
        created.push(saved);
        createdGroups.push(group);
        try {
          await generateDerivatives(config, storage, record);
          gallery.update(record.id, record);
        } catch {}
      }

      console.log(`[upload] files=${files.length} created=${created.length} errors=${errors.length}`);
      res.status(201).json({
        created: created.map((rec, i) => ({
          ...publicShape(rec),
          fileNames: createdGroups[i].map((f) => f.originalname)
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

  router.get('/i/:id', (req, res) => serveKind(req, res, 'still'));
  router.get('/i/:id/thumb', (req, res) => serveKind(req, res, 'thumb'));
  router.get('/i/:id/preview', (req, res) => serveKind(req, res, 'preview'));
  router.get('/i/:id/motion', (req, res) => serveKind(req, res, 'motion'));

  return router;
};

function createFileRouter({ storage, gallery }) {
  const router = express.Router();

  function serveKind(req, res, kind) {
    const record = gallery.get(req.params.id);
    if (!record) return res.status(404).json({ error: '图片不存在' });
    let file = record.files.find((f) => f.kind === kind);
    if (!file) {
      if (kind === 'thumb' || kind === 'preview') {
        file = record.files.find((f) => f.kind === 'still');
        if (!file) return res.status(404).json({ error: '无可用文件' });
        return serveFile(storage, file.path, req, res);
      }
      return res.status(404).json({ error: '文件不存在' });
    }
    serveFile(storage, file.path, req, res);
  }

  router.get('/i/:id', (req, res) => serveKind(req, res, 'still'));
  router.get('/i/:id/thumb', (req, res) => serveKind(req, res, 'thumb'));
  router.get('/i/:id/preview', (req, res) => serveKind(req, res, 'preview'));
  router.get('/i/:id/motion', (req, res) => serveKind(req, res, 'motion'));

  return router;
}
