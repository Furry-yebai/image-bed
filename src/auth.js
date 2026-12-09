'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const COOKIE_NAME = 'ib_session';

/** 把 UA 压成一句人话，日志里更好读 */
function describeUa(ua) {
  const s = String(ua || '');
  if (!s) return '未知设备';

  let browser = '其他浏览器';
  if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/Chrome\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s)) browser = 'Safari';
  else if (/curl\//i.test(s)) browser = 'curl';
  else if (/python|axios|node-fetch|undici|okhttp/i.test(s)) browser = '脚本';

  let os = '';
  if (/Windows NT/.test(s)) os = 'Windows';
  else if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Mac OS X/.test(s)) os = 'macOS';
  else if (/Linux/.test(s)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

/** 秒数转成人话：45 秒 / 3 分钟 / 2 小时 / 5 天 */
function humanDuration(sec) {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} 小时`;
  return `${Math.round(h / 24)} 天`;
}

class Auth {
  constructor(config) {
    this.config = config;
    this.secret = config.session.secret;

    this.failures = new Map();
    this.bans = null;

    /* 登录日志只存内存（重启就清空），个人图床没必要落库 */
    this.logLimit = (config.security && config.security.loginLogSize) || 50;
    this.logs = [];
    const gc = setInterval(() => this._sweep(), this.rlWindowMs);
    if (typeof gc.unref === 'function') gc.unref();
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

  /** 修改密码：先验旧密码，成功后写回内存里的 config */
  async changePassword(current, next) {
    if (!(await this.verifyPassword(current))) return { error: '当前密码不正确' };
    if (typeof next !== 'string' || next.length < 8) return { error: '新密码至少 8 位' };
    if (next === current) return { error: '新密码不能和当前密码相同' };
    this.config.user.passwordHash = await bcrypt.hash(next, 10);
    this.config.user.passwordUpdatedAt = Date.now();
    return { ok: true };
  }

  /** 换会话密钥：所有已发出的 cookie 立刻失效 */
  rotateSecret() {
    this.secret = crypto.randomBytes(32).toString('base64url');
    this.config.session.secret = this.secret;
    this.config.session.secretRotatedAt = Date.now();
    return this.secret;
  }

  /** 会话有效期（天） */
  sessionMaxAgeDays() {
    const days = Number(this.config.session.maxAgeDays);
    return Number.isFinite(days) && days > 0 ? days : 7;
  }

  setSessionMaxAgeDays(days) {
    this.config.session.maxAgeDays = days;
  }

  /** 记一条登录日志：成功与否、来源 IP、设备、原因；地区由 geo 异步补上 */
  recordLogin({ ip, ua, ok, reason }) {
    const entry = {
      at: Date.now(),
      ip: (ip || 'unknown').slice(0, 64),
      device: describeUa(ua),
      ok: !!ok,
      reason: reason || '',
      region: ''
    };
    this.logs.unshift(entry);
    if (this.logs.length > this.logLimit) this.logs.length = this.logLimit;
    if (this.geo) this.geo.attach(entry);
    return entry;
  }

  /** 挂上地区查询，没挂就只有 IP */
  attachGeo(geo) {
    this.geo = geo || null;
    return this;
  }

  loginLogs(limit = 20) {
    return this.logs.slice(0, Math.max(1, Math.min(limit, this.logLimit)));
  }

  /* 登录防护设置：每次读取配置，后台改完立刻生效。
     取值范围由设置接口负责校验，这里只保证拿到的是有效数字。 */
  get rlWindowMs() {
    const n = Number(
      this.config.security && this.config.security.loginRateLimit
        && this.config.security.loginRateLimit.windowMs
    );
    return Number.isFinite(n) && n > 0 ? n : 60000;
  }

  get rlMax() {
    const n = Number(
      this.config.security && this.config.security.loginRateLimit
        && this.config.security.loginRateLimit.max
    );
    return Number.isFinite(n) && n >= 1 ? Math.round(n) : 5;
  }

  /** 封禁时长（毫秒）；0 表示永久 */
  get rlBanMs() {
    const raw = this.config.security && this.config.security.loginRateLimit
      ? this.config.security.loginRateLimit.banMs
      : undefined;
    if (raw === 0) return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 5 * 60 * 1000;
  }

  /** 挂上封禁存储（SQLite），没挂就退化成纯内存限流 */
  attachBans(store) {
    this.bans = store || null;
    if (this.bans) this.bans.sweepExpired();
    return this;
  }

  /** 当前生效的封禁（过期的顺手清掉） */
  banOf(ip) {
    if (!this.bans) return null;
    const rec = this.bans.get(ip);
    if (!rec) return null;
    if (rec.expires_at && rec.expires_at <= Date.now()) {
      this.bans.remove(ip);
      return null;
    }
    return rec;
  }

  listBans() {
    if (!this.bans) return [];
    this.bans.sweepExpired();
    return this.bans.list();
  }

  unban(ip) {
    if (!this.bans || typeof ip !== 'string' || !ip) return false;
    return this.bans.remove(ip);
  }

  unbanAll() {
    return this.bans ? this.bans.clear() : 0;
  }

  /** 当前窗口内仍在被限流的来源 */
  failedLogins() {
    const now = Date.now();
    const out = [];
    for (const [ip, rec] of this.failures) {
      if (now - rec.start >= this.rlWindowMs) continue;
      out.push({
        ip,
        count: rec.count,
        resetInSec: Math.max(0, Math.ceil((rec.start + this.rlWindowMs - now) / 1000))
      });
    }
    return out.sort((a, b) => b.count - a.count);
  }

  issueSession() {
    const maxAgeDays = this.sessionMaxAgeDays();
    const payload = Buffer.from(
      JSON.stringify({ u: this.config.user.username, exp: Date.now() + maxAgeDays * 864e5 })
    ).toString('base64url');
    const sig = this._sign(payload);
    return `${payload}.${sig}`;
  }

  verifySession(value) {
    if (typeof value !== 'string') return false;
    const dot = value.lastIndexOf('.');
    if (dot < 1 || dot === value.length - 1) return false;
    const payload = value.slice(0, dot);
    const sig = value.slice(dot + 1);

    const expected = this._sign(payload);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (a.length !== b.length) return false;
    try {
      if (!crypto.timingSafeEqual(a, b)) return false;
    } catch {
      return false;
    }

    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (typeof data.exp !== 'number' || data.exp <= Date.now()) return false;
      if (this.config.user && data.u !== this.config.user.username) return false;
      return true;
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
      maxAge: this.sessionMaxAgeDays() * 864e5
    };
  }

  requireAuth(req, res, next) {
    if (this.verifySession(req.cookies && req.cookies[COOKIE_NAME])) return next();
    res.status(401).json({ error: '未登录或会话已过期' });
  }

  _rateKey(req) {
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  _sweep() {
    const now = Date.now();
    for (const [key, rec] of this.failures) {
      if (now - rec.start >= this.rlWindowMs) this.failures.delete(key);
    }
    if (this.bans) this.bans.sweepExpired(now);
  }

  /** 当前 IP 的尝试次数（窗口过期就当作 0） */
  attemptState(req) {
    const key = this._rateKey(req);
    const rec = this.failures.get(key);
    const now = Date.now();
    const count = rec && now - rec.start < this.rlWindowMs ? rec.count : 0;
    const max = this.rlMax;
    return { count, max, remaining: Math.max(0, max - count) };
  }

  /**
   * 记一次登录失败；达到阈值就把这个 IP 写进封禁表。
   * 返回给登录接口用的提示信息：还能试几次、是否刚被封、多久后能再试。
   */
  registerLoginFailure(req) {
    const key = this._rateKey(req);
    const now = Date.now();
    const rec = this.failures.get(key);
    if (!rec || now - rec.start >= this.rlWindowMs) {
      this.failures.set(key, { start: now, count: 1 });
    } else {
      rec.count += 1;
    }

    const current = this.failures.get(key);
    const max = this.rlMax;

    if (current && current.count >= max && this.bans) {
      const banMs = this.rlBanMs;
      const until = banMs > 0 ? now + banMs : null;
      this.bans.upsert(key, {
        failures: current.count,
        until,
        reason: '登录失败次数超限'
      });
      this.failures.delete(key);
      return {
        count: current.count,
        max,
        remaining: 0,
        banned: true,
        permanent: !until,
        until,
        retryAfterSec: until ? Math.max(1, Math.ceil((until - now) / 1000)) : null
      };
    }

    const count = current ? current.count : 0;
    const remaining = Math.max(0, max - count);
    return {
      count,
      max,
      remaining,
      banned: false,
      permanent: false,
      until: null,
      /* 没有封禁表时只能靠窗口限流，告诉前端还要等多久 */
      retryAfterSec: remaining === 0
        ? Math.max(1, Math.ceil((current.start + this.rlWindowMs - now) / 1000))
        : null
    };
  }

  clearLoginFailures(req) {
    this.failures.delete(this._rateKey(req));
  }

  rateLimiter() {
    return (req, res, next) => {
      const ip = this._rateKey(req);
      const ban = this.banOf(ip);
      if (ban) {
        if (this.bans) this.bans.bumpHits(ip);
        const wait = ban.expires_at ? Math.max(1, Math.ceil((ban.expires_at - Date.now()) / 1000)) : null;
        if (wait) res.setHeader('Retry-After', String(wait));
        res.setHeader('Cache-Control', 'no-store');
        return res.status(429).json({
          error: wait
            ? `该 IP 已被封禁，请 ${humanDuration(wait)}后再试`
            : '该 IP 已被永久封禁，请联系管理员解除',
          banned: true,
          until: ban.expires_at || null
        });
      }

      const rec = this.failures.get(ip);
      const now = Date.now();
      if (rec && now - rec.start < this.rlWindowMs && rec.count >= this.rlMax) {
        const wait = Math.max(1, Math.ceil((rec.start + this.rlWindowMs - now) / 1000));
        res.setHeader('Retry-After', String(wait));
        return res.status(429).json({ error: `尝试次数过多，请 ${humanDuration(wait)}后再试` });
      }
      next();
    };
  }
}

module.exports = (config) => new Auth(config);
module.exports.COOKIE_NAME = COOKIE_NAME;
module.exports.describeUa = describeUa;
module.exports.humanDuration = humanDuration;
