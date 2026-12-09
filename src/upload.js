'use strict';

const path = require('path');
const { genId, dateDir, extOf, slugFromName } = require('./util');
const { isStill, metaOf, generateThumbToBuffer } = require('./image');
const { extractEmbeddedVideo } = require('./motion');

const DEFAULT_ULTRA_HD_PIXELS = 33177600;
const RESERVED_KEYS = new Set(['thumb', 'preview', 'motion']);

function isVideo(ext, videoExts) {
  return videoExts.includes((ext || '').toLowerCase());
}

/** 主键冲突时依次试 -2、-3…，都满了再退回随机后缀 */
function pickId(base, taken) {
  if (typeof taken !== 'function' || !taken(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base}-${n}`;
    if (!taken(candidate)) return candidate;
  }
  return `${base}-${genId(6)}`;
}

/** 缩略图用随机名，换图/重命名后 CDN 不会命中旧缓存 */
function thumbKey() {
  let key = genId(8);
  while (RESERVED_KEYS.has(key)) key = genId(8);
  return key;
}

async function processUploadedFile(config, storage, file, taken) {
  const ext = extOf(file.originalname);
  const id = pickId(slugFromName(file.originalname), taken);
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

  const localPath = storage.localPath ? storage.localPath(stillFile.path) : null;
  const metaInput = localPath || await storage.getBuffer(stillFile.path);
  const meta = await metaOf(metaInput);
  record.width = meta.width;
  record.height = meta.height;
  record.hdr = meta.hdr;

  const minPixels = Number.isFinite(config.image.ultraHdMinPixels) && config.image.ultraHdMinPixels > 0
    ? config.image.ultraHdMinPixels
    : DEFAULT_ULTRA_HD_PIXELS;
  const pixels = record.width && record.height ? record.width * record.height : 0;
  record.ultraHd = pixels >= minPixels;

  return record;
}

async function generateDerivatives(config, storage, record) {
  const stillFile = record.files.find((f) => f.kind === 'still');
  if (!stillFile) return record;

  const base = stillFile.path.replace(/\.[^.]+$/, '');
  const localPath = storage.localPath ? storage.localPath(stillFile.path) : null;
  const input = localPath || await storage.getBuffer(stillFile.path);

  /* 只生成缩略图：预览图已取消，超过阈值的图直接走原图 */
  const key = thumbKey();
  const thumbPath = `${base}.${key}.webp`;
  if (await generateDerived(config.image.thumb, input, thumbPath, storage)) {
    record.files.push({ kind: 'thumb', path: thumbPath, ext: '.webp', size: await storage.size(thumbPath), key });
  }
  return record;
}

async function generateDerived(cfg, input, relPath, storage) {
  const out = await generateThumbToBuffer(input, cfg);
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
