'use strict';

/**
 * 人机验证：
 *  - image：svg-captcha 生成字形（矢量路径 + 自带字体），
 *           再用 sharp 光栅化成 PNG，并叠加逐字符旋转/斜切与波浪扭曲。
 *           输出是像素图，脚本读不到答案；每个字的形变都不同，模板匹配也失效。
 *  - turnstile：Cloudflare Turnstile，服务端校验 token。
 */

const crypto = require('crypto');
const sharp = require('sharp');
const svgCaptcha = require('svg-captcha');

/* 去掉了容易看错的 0 O 1 I L */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/* 输出尺寸；内部按 3 倍超采样绘制，再缩回来做抗锯齿 */
const WIDTH = 176;
const HEIGHT = 58;
const SCALE = 3;

const TTL_MS = 3 * 60 * 1000;
const MAX_ENTRIES = 400;
const MAX_TRIES = 5;

/** id -> { code, exp, tries } */
const store = new Map();

function sweep() {
  const now = Date.now();
  for (const [id, rec] of store) if (rec.exp <= now) store.delete(id);
}

function rnd(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * 给每个字形单独套一层 transform：旋转 + 斜切 + 轻微缩放。
 * svg-captcha 的字形是 <path fill="#hex" d="M x y ..."/>，
 * 路径起点就是这个字的定位点，所以能按字符施加互不相同的形变。
 */
function distortGlyphs(svg, height, scale) {
  return svg.replace(/<path fill="(#[0-9a-fA-F]{6})" d="([^"]+)"\/>/g, (m, fill, d) => {
    const head = d.match(/^M(-?[\d.]+) (-?[\d.]+)/);
    if (!head) return m;
    const cx = Number(head[1]);
    const cy = height / 2;
    if (!Number.isFinite(cx)) return m;

    const rotate = rnd(-9, 9).toFixed(1);
    const skew = rnd(-6, 6).toFixed(1);
    const zoom = rnd(0.94, 1.05).toFixed(2);
    const nudgeX = rnd(-3, 3) * scale;
    const nudgeY = rnd(-2, 2) * scale;

    return (
      `<g transform="translate(${cx} ${cy}) rotate(${rotate}) skewX(${skew}) scale(${zoom}) ` +
      `translate(${-cx} ${-cy}) translate(${nudgeX.toFixed(1)} ${nudgeY.toFixed(1)})">` +
      `<path fill="${fill}" d="${d}"/></g>`
    );
  });
}

/** 像素级波浪扭曲：逐行按正弦平移，再叠一点纵向错位 */
function warp(raw, width, height, channels) {
  const out = Buffer.alloc(raw.length);
  const ampX = rnd(0.6, 1.5);
  const ampY = rnd(0.4, 1.1);
  const kx = (Math.PI * 2) / rnd(26, 42);
  const ky = (Math.PI * 2) / rnd(30, 48);

  for (let y = 0; y < height; y += 1) {
    const shift = Math.sin(y * ky) * ampX;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(width - 1, Math.max(0, x + shift + Math.sin(x / 6) * ampY * 0.6));
      const sy = Math.min(height - 1, Math.max(0, y + Math.cos(x * kx) * ampY * 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, width - 1);
      const y1 = Math.min(y0 + 1, height - 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const dst = (y * width + x) * channels;
      for (let c = 0; c < channels; c += 1) {
        const p00 = raw[(y0 * width + x0) * channels + c];
        const p10 = raw[(y0 * width + x1) * channels + c];
        const p01 = raw[(y1 * width + x0) * channels + c];
        const p11 = raw[(y1 * width + x1) * channels + c];
        out[dst + c] = Math.round(
          p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy
        );
      }
    }
  }
  return out;
}

async function renderImage(code, dark = false) {
  const background = dark ? '#131a24' : '#f6faff';
  /* svg-captcha 的默认导出就是 createCaptcha(text, options)：
     直接传我们的 text，才能保证图片和存下来的答案一致（.create() 会自己随机生成）。 */
  const svg = svgCaptcha(code, {
    noise: 2,
    color: false,
    inverse: !!dark,
    width: WIDTH * SCALE,
    height: HEIGHT * SCALE,
    fontSize: Math.round(HEIGHT * SCALE * 0.86)
  });

  const distorted = distortGlyphs(svg, HEIGHT * SCALE, SCALE);
  const base = await sharp(Buffer.from(distorted))
    .resize(WIDTH, HEIGHT, { kernel: 'lanczos3' })
    .flatten({ background })
    .blur(0.3)
    .raw()
    .toBuffer({ resolveWithObject: true });

  const warped = warp(base.data, WIDTH, HEIGHT, base.info.channels);
  return sharp(warped, { raw: { width: WIDTH, height: HEIGHT, channels: base.info.channels } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function createCode(length = 4) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** 生成一个图形验证码：返回 id + PNG data URL */
async function createChallenge(options = {}) {
  sweep();
  if (store.size > MAX_ENTRIES) {
    const excess = store.size - MAX_ENTRIES;
    let i = 0;
    for (const key of store.keys()) {
      if (i >= excess) break;
      store.delete(key);
      i += 1;
    }
  }

  const code = createCode(4);
  const png = await renderImage(code, !!options.dark);
  const id = crypto.randomBytes(16).toString('base64url');
  store.set(id, { code, exp: Date.now() + TTL_MS, tries: 0 });
  return { id, image: `data:image/png;base64,${png.toString('base64')}`, expiresIn: Math.round(TTL_MS / 1000) };
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a).toUpperCase(), 'utf8');
  const y = Buffer.from(String(b).toUpperCase(), 'utf8');
  if (x.length !== y.length) return false;
  try {
    return crypto.timingSafeEqual(x, y);
  } catch {
    return false;
  }
}

/** 校验图形验证码；无论成功失败都作废，避免被反复试 */
function verifyImage(id, input) {
  const rec = typeof id === 'string' ? store.get(id) : null;
  if (!rec || rec.exp <= Date.now()) {
    if (rec) store.delete(id);
    return { ok: false, error: '验证码已失效，请重新获取' };
  }
  rec.tries += 1;
  if (rec.tries > MAX_TRIES) {
    store.delete(id);
    return { ok: false, error: '验证码尝试次数过多，请重新获取' };
  }
  if (!safeEqual(rec.code, input || '')) {
    return { ok: false, error: '验证码不正确' };
  }
  store.delete(id);
  return { ok: true };
}

/** 校验 Cloudflare Turnstile */
async function verifyTurnstile(secret, token, ip) {
  if (!secret) return { ok: false, error: '服务端尚未配置 Turnstile 密钥' };
  if (!token) return { ok: false, error: '请先完成人机验证' };
  if (typeof fetch !== 'function') return { ok: false, error: '当前 Node 版本不支持人机验证' };

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(8000)
    });
    const data = await res.json().catch(() => ({}));
    if (data && data.success) return { ok: true };
    return { ok: false, error: '人机验证未通过，请重试' };
  } catch {
    return { ok: false, error: '人机验证服务暂时不可用，请稍后再试' };
  }
}

/** 登录接口与设置页共用的配置视图 */
function publicConfig(config) {
  const c = (config.security && config.security.captcha) || {};
  const type = c.type === 'turnstile' ? 'turnstile' : 'image';
  const ready = type === 'image' || !!(c.turnstileSiteKey && c.turnstileSecret);
  return {
    enabled: !!c.enabled && ready,
    type,
    siteKey: type === 'turnstile' ? c.turnstileSiteKey || '' : '',
    ready
  };
}

module.exports = {
  createChallenge,
  verifyImage,
  verifyTurnstile,
  publicConfig,
  TTL_MS,
  /* 仅用于测试：拿到某个挑战的明文答案 */
  _peek(id) {
    const rec = store.get(id);
    return rec ? rec.code : null;
  }
};
