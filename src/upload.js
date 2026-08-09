'use strict';

const path = require('path');
const { genId, dateDir, extOf } = require('./util');
const { isStill, metaOf, generateThumbToBuffer, generatePreviewToBuffer } = require('./image');
const { extractEmbeddedVideo } = require('./motion');

function isVideo(ext, videoExts) {
  return videoExts.includes((ext || '').toLowerCase());
}

async function processUploadedFile(config, storage, file) {
  const ext = extOf(file.originalname);
  const id = genId();
  const dir = dateDir();
  const rel = `${dir}/${id}${ext}`;

  const fs = require('fs');
  const buf = await fs.promises.readFile(file.path);
  try {
    fs.unlinkSync(file.path);
  } catch {}

  if (isStill(ext) && buf.length > 64) {
    const motion = extractEmbeddedVideo(buf);
    if (motion) {
      const stillRel = `${dir}/${id}${ext}`;
      const motionRel = `${dir}/${id}.mp4`;
      await storage.put(stillRel, motion.still);
      await storage.put(motionRel, motion.video);
      return [
        { id, ext, dir, path: stillRel, originalname: file.originalname },
        { id, ext: '.mp4', dir, path: motionRel, originalname: file.originalname.replace(/\.[^.]+$/, '') + '.mp4' }
      ];
    }
  }

  await storage.put(rel, buf);
  return { id, ext, dir, path: rel, originalname: file.originalname };
}

function groupByBaseName(files) {
  const groups = new Map();
  for (const f of files) {
    const base = f.originalname.replace(/\.[^.]+$/, '').toLowerCase();
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(f);
  }
  return [...groups.values()];
}

function isLivePair(group, videoExts) {
  const stills = group.filter((f) => isStill(f.ext));
  const videos = group.filter((f) => isVideo(f.ext, videoExts));
  return stills.length === 1 && videos.length === 1;
}

async function buildRecord(config, storage, group) {
  const first = group[0];
  const record = {
    id: first.id,
    type: 'image',
    createdAt: Date.now(),
    size: 0,
    width: null,
    height: null,
    hdr: false,
    ultraHd: false,
    files: []
  };

  if (isLivePair(group, config.upload.videoExtensions)) {
    record.type = 'live';
    for (const f of group) {
      const kind = isStill(f.ext) ? 'still' : 'motion';
      record.files.push({ kind, path: f.path, ext: f.ext, size: 0 });
    }
  } else {
    const still = group.find((f) => isStill(f.ext));
    if (!still) return null;
    record.files.push({ kind: 'still', path: still.path, ext: still.ext, size: 0 });
  }

  const stillFile = record.files.find((f) => f.kind === 'still');
  for (const f of record.files) {
    const size = await storage.size(f.path);
    f.size = size;
    record.size += size;
  }
  record.ultraHd = record.size > config.image.ultraHdThresholdMB * 1024 * 1024;

  const localPath = storage.localPath ? storage.localPath(stillFile.path) : null;
  const metaInput = localPath || await storage.getBuffer(stillFile.path);
  const meta = await metaOf(metaInput);
  record.width = meta.width;
  record.height = meta.height;
  record.hdr = meta.hdr;

  return record;
}

async function generateDerivatives(config, storage, record) {
  const stillFile = record.files.find((f) => f.kind === 'still');
  if (!stillFile) return record;

  const base = stillFile.path.replace(/\.[^.]+$/, '');
  const localPath = storage.localPath ? storage.localPath(stillFile.path) : null;
  const input = localPath || await storage.getBuffer(stillFile.path);

  const thumbPath = `${base}.thumb.webp`;
  if (await generateDerived(config.image.thumb, input, thumbPath, storage)) {
    record.files.push({ kind: 'thumb', path: thumbPath, ext: '.webp', size: await storage.size(thumbPath) });
  }

  const previewThreshold = (config.image.previewThresholdMB || config.image.ultraHdThresholdMB || 5) * 1024 * 1024;
  if (record.size > previewThreshold && isStill(stillFile.ext)) {
    const previewPath = `${base}.preview.webp`;
    if (await generateDerived(config.image.preview, input, previewPath, storage, true)) {
      record.files.push({ kind: 'preview', path: previewPath, ext: '.webp', size: await storage.size(previewPath) });
    }
  }
  return record;
}

async function generateDerived(cfg, input, relPath, storage, isPreview) {
  const out = isPreview
    ? await generatePreviewToBuffer(input, cfg)
    : await generateThumbToBuffer(input, cfg);
  if (!out) return false;
  const localPath = storage.localPath ? storage.localPath(relPath) : null;
  if (localPath) {
    const fsp = require('fs').promises;
    await fsp.mkdir(require('path').dirname(localPath), { recursive: true });
    await fsp.writeFile(localPath, out);
  } else {
    await storage.put(relPath, out);
  }
  return true;
}

module.exports = {
  processUploadedFile,
  groupByBaseName,
  buildRecord,
  generateDerivatives
};
