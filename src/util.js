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

module.exports = { genId, dateDir, extOf };
