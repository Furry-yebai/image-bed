'use strict';

const sharp = require('sharp');

const STILL_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.bmp']);

function isStill(ext) {
  return STILL_EXTS.has((ext || '').toLowerCase());
}

function bitDepthOf(meta) {
  const b = meta.bitsPerSample;
  if (Array.isArray(b)) {
    const nums = b.filter((n) => typeof n === 'number' && Number.isFinite(n));
    return nums.length ? Math.max(...nums) : 8;
  }
  return typeof b === 'number' && Number.isFinite(b) ? b : 8;
}

async function metaOf(input) {
  try {
    const m = await sharp(input, { failOn: 'none' }).metadata();
    const depth = bitDepthOf(m);
    return {
      width: m.width || null,
      height: m.height || null,
      format: m.format || null,
      hasAlpha: !!m.hasAlpha,
      bitDepth: depth,
      hdr: depth > 8
    };
  } catch {
    return { width: null, height: null, format: null, hasAlpha: false, bitDepth: 8, hdr: false };
  }
}

async function generateThumbToBuffer(input, cfg) {
  try {
    return await sharp(input, { failOn: 'none', animated: false })
      .rotate()
      .resize({ width: cfg.width || 400, withoutEnlargement: true })
      .webp({ quality: cfg.quality || 80 })
      .toBuffer();
  } catch {
    return null;
  }
}

module.exports = { isStill, metaOf, generateThumbToBuffer };
