'use strict';

const sharp = require('sharp');

const STILL_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.bmp']);

function isStill(ext) {
  return STILL_EXTS.has((ext || '').toLowerCase());
}

async function metaOf(input) {
  try {
    const m = await sharp(input, { failOn: 'none' }).metadata();
    return {
      width: m.width || null,
      height: m.height || null,
      format: m.format || null,
      hasAlpha: !!m.hasAlpha,
      hdr: (m.bitsPerSample || 8) > 8 || m.format === 'avif' || m.format === 'heif'
    };
  } catch {
    return { width: null, height: null, format: null, hasAlpha: false, hdr: false };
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

async function generatePreviewToBuffer(input, cfg) {
  try {
    return await sharp(input, { failOn: 'none' })
      .rotate()
      .resize({ width: cfg.maxWidth || 2560, withoutEnlargement: true })
      .webp({ quality: cfg.quality || 82 })
      .toBuffer();
  } catch {
    return null;
  }
}

module.exports = { isStill, metaOf, generateThumbToBuffer, generatePreviewToBuffer };
