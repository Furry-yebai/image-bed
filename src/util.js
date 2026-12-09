'use strict';

const crypto = require('crypto');

function genId(len = 10) {
  return crypto.randomBytes(Math.ceil((len * 6) / 8)).toString('base64url').slice(0, len);
}

function dateDir(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}/${m}`;
}

function extOf(name) {
  const ext = (name || '').match(/\.[^.]+$/);
  return ext ? ext[0].toLowerCase() : '';
}

/** multer 的 originalname 对非 ASCII 是按 latin1 解出来的，这里还原成 UTF-8 */
function decodeOriginalName(name) {
  const raw = String(name || '');
  if (!raw) return '';
  if (/[\u00c0-\u00ff]/.test(raw)) {
    try {
      const decoded = Buffer.from(raw, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\ufffd')) return decoded;
    } catch {}
  }
  return raw;
}

/** 文件名 → 公开 ID：保留中英文数字，其余折成短横线 */
function slugFromName(name) {
  const base = decodeOriginalName(name).replace(/\.[^.]+$/, '');
  let s = base
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+/, '');
  s = s.slice(0, 60).replace(/[-_]+$/, '');
  return s || 'image';
}

module.exports = { genId, dateDir, extOf, decodeOriginalName, slugFromName };
