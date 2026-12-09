'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const { createApp } = require('../src/app');

const PASSWORD = 'test-pass-123';

function makeConfig(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ib-test-'));
  const config = {
    port: 0,
    dataDir: path.join(dir, 'data'),
    user: { username: 'admin', passwordHash: bcrypt.hashSync(PASSWORD, 4) },
    session: { secret: 'test-secret-0123456789abcdef0123456789abcdef', maxAgeDays: 1, cookieSecure: false },
    storage: { type: 'local', options: { rootDir: path.join(dir, 'uploads') } },
    upload: {
      maxFileSizeMB: 30,
      maxFiles: 20,
      allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.bmp', '.mp4', '.mov', '.m4v'],
      videoExtensions: ['.mp4', '.mov', '.m4v']
    },
    image: {
      ultraHdMinPixels: 33177600,
      previewThresholdMB: 5,
      thumb: { width: 200, quality: 70 },
      preview: { maxWidth: 800, quality: 70 }
    },
    security: {
      loginRateLimit: { windowMs: 60000, max: 5, banMs: 60000 },
      geoLookup: { enabled: false }
    }
  };

  /* 先留住默认的 image 配置：Object.assign 会把整个对象换掉 */
  const baseImage = config.image;
  Object.assign(config, overrides);
  if (overrides.image) config.image = { ...baseImage, ...overrides.image };
  return { config, dir };
}

async function startServer(config) {
  const app = createApp(config);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { app, server, port: server.address().port, dir: path.dirname(config.dataDir) };
}

async function stopServer(ctx) {
  await new Promise((resolve) => ctx.server.close(resolve));
  if (ctx.app.close) ctx.app.close();
}

async function request(port, pathname, opts = {}) {
  const headers = {};
  if (opts.headers) Object.assign(headers, opts.headers);
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: opts.method || 'GET',
    headers,
    body,
    redirect: 'manual'
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { res, status: res.status, data, text, cookies };
}

async function login(port, password = PASSWORD) {
  const r = await request(port, '/api/auth/login', {
    method: 'POST',
    json: { username: 'admin', password }
  });
  const raw = r.cookies && r.cookies[0] ? r.cookies[0].split(';')[0] : null;
  return { ...r, cookie: raw };
}

async function makeJpeg(width = 1200, height = 800) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 130, b: 140 } }
  })
    .jpeg({ quality: 70 })
    .toBuffer();
}

function fakeMp4(size = 1024) {
  const header = Buffer.alloc(24);
  header.writeUInt32BE(24, 0);
  header.write('ftyp', 4, 'latin1');
  header.write('mp42', 8, 'latin1');
  header.write('isommp42', 12, 'latin1');
  const moov = Buffer.concat([Buffer.from([0, 0, 0, 12]), Buffer.from('moov', 'latin1'), Buffer.alloc(4)]);
  return Buffer.concat([header, moov, Buffer.alloc(size, 7)]);
}

function form(files, category) {
  const fd = new FormData();
  for (const f of files) {
    fd.append('files', new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.name);
  }
  if (category) fd.append('category', category);
  return fd;
}

function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(d, entry.name));
      else n++;
    }
  };
  walk(dir);
  return n;
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

module.exports = {
  PASSWORD,
  makeConfig,
  startServer,
  stopServer,
  request,
  login,
  makeJpeg,
  fakeMp4,
  form,
  countFiles,
  cleanup
};
