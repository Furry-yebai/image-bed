'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const COOKIE_NAME = 'ib_session';

class Auth {
  constructor(config) {
    this.config = config;
    this.secret = config.session.secret;
  }

  async verifyPassword(password) {
    const hash = this.config.user.passwordHash;
    if (!hash || hash === 'PASTE_HASH_HERE') return false;
    try {
      return await bcrypt.compare(password, hash);
    } catch {
      return false;
    }
  }

  issueSession() {
    const maxAgeDays = this.config.session.maxAgeDays || 7;
    const payload = Buffer.from(
      JSON.stringify({ u: this.config.user.username, exp: Date.now() + maxAgeDays * 864e5 })
    ).toString('base64url');
    const sig = this._sign(payload);
    return `${payload}.${sig}`;
  }

  verifySession(value) {
    if (!value || !value.includes('.')) return false;
    const [payload, sig] = value.split('.');
    const expected = this._sign(payload);
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof data.exp === 'number' && data.exp > Date.now();
    } catch {
      return false;
    }
  }

  _sign(payload) {
    return crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
  }

  cookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'strict',
      secure: !!this.config.session.cookieSecure,
      path: '/',
      maxAge: (this.config.session.maxAgeDays || 7) * 864e5
    };
  }

  requireAuth(req, res, next) {
    if (this.verifySession(req.cookies && req.cookies[COOKIE_NAME])) return next();
    res.status(401).json({ error: '未登录或会话已过期' });
  }

  rateLimiter() {
    const { windowMs, max } = this.config.security.loginRateLimit || { windowMs: 60000, max: 5 };
    const hits = new Map();
    return (req, res, next) => {
      const key = req.ip || 'unknown';
      const now = Date.now();
      const rec = hits.get(key);
      if (!rec || now - rec.start > windowMs) {
        hits.set(key, { start: now, count: 1 });
        return next();
      }
      rec.count += 1;
      if (rec.count > max) {
        return res.status(429).json({ error: '尝试次数过多，请稍后再试' });
      }
      next();
    };
  }
}

module.exports = (config) => new Auth(config);
module.exports.COOKIE_NAME = COOKIE_NAME;
