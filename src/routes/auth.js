'use strict';

const express = require('express');
const { COOKIE_NAME, humanDuration } = require('../auth');
const captcha = require('../captcha');

module.exports = function createAuthRouter({ config, auth }) {
  const router = express.Router();

  function clientIp(req) {
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function log(ok, reason) {
    return (req) => auth.recordLogin({
      ip: clientIp(req),
      ua: req.headers['user-agent'],
      ok,
      reason
    });
  }

  /**
   * 登录失败时把"还能试几次 / 已被封多久"一并告诉前端。
   * 达到阈值的那一次直接返回 429，让提示立刻出现在页面上。
   */
  function rejectLogin(req, res, info) {
    log(false, '用户名或密码错误')(req);

    if (info.banned) {
      if (info.retryAfterSec) res.setHeader('Retry-After', String(info.retryAfterSec));
      res.setHeader('Cache-Control', 'no-store');
      return res.status(429).json({
        error: info.permanent
          ? '密码错误次数过多，该 IP 已被永久封禁，请联系管理员解除'
          : `密码错误次数过多，该 IP 已被封禁 ${humanDuration(info.retryAfterSec)}`,
        banned: true,
        permanent: !!info.permanent,
        until: info.until,
        retryAfterSec: info.retryAfterSec,
        remaining: 0,
        max: info.max
      });
    }

    /* 没挂封禁表时只靠窗口限流，同样要说明还要等多久 */
    if (info.remaining === 0) {
      if (info.retryAfterSec) res.setHeader('Retry-After', String(info.retryAfterSec));
      return res.status(429).json({
        error: `尝试次数过多，请 ${humanDuration(info.retryAfterSec)}后再试`,
        retryAfterSec: info.retryAfterSec,
        remaining: 0,
        max: info.max
      });
    }

    const banWord = auth.rlBanMs === 0 ? '永久封禁' : '临时封禁';
    return res.status(401).json({
      error: info.remaining <= 2
        ? `用户名或密码错误，再失败 ${info.remaining} 次将被${banWord}`
        : `用户名或密码错误，还可尝试 ${info.remaining} 次`,
      remaining: info.remaining,
      max: info.max,
      banned: false
    });
  }

  /** 登录页打开时先问一下：现在还能试几次、是不是已经被锁 */
  router.get('/auth/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ban = auth.banOf(clientIp(req));
    if (ban) {
      const retryAfterSec = ban.expires_at
        ? Math.max(1, Math.ceil((ban.expires_at - Date.now()) / 1000))
        : null;
      return res.json({
        locked: true,
        banned: true,
        permanent: !ban.expires_at,
        until: ban.expires_at || null,
        retryAfterSec,
        remaining: 0,
        max: auth.rlMax
      });
    }
    const st = auth.attemptState(req);
    res.json({
      locked: false,
      banned: false,
      permanent: false,
      until: null,
      retryAfterSec: null,
      remaining: st.remaining,
      max: st.max,
      /* 给"再失败 N 次会被封多久"的提示用 */
      permanentBan: auth.rlBanMs === 0,
      banMs: auth.rlBanMs
    });
  });

  /** 登录页想知道要不要显示人机验证、显示哪种 */
  router.get('/auth/captcha/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(captcha.publicConfig(config));
  });

  /** 取一张图形验证码（PNG data URL） */
  router.get('/auth/captcha', async (req, res, next) => {
    const cfg = captcha.publicConfig(config);
    if (!cfg.enabled || cfg.type !== 'image') {
      return res.status(404).json({ error: '当前没有启用图形验证码' });
    }
    try {
      const challenge = await captcha.createChallenge({ dark: req.query.theme === 'dark' });
      res.setHeader('Cache-Control', 'no-store');
      res.json(challenge);
    } catch (e) {
      next(e);
    }
  });

  router.post('/auth/login', auth.rateLimiter(), async (req, res) => {
    const body = req.body || {};
    const { username, password } = body;
    if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

    const cfg = captcha.publicConfig(config);
    if (cfg.enabled) {
      if (cfg.type === 'image') {
        const check = captcha.verifyImage(body.captchaId, body.captchaCode);
        if (!check.ok) {
          auth.recordLogin({ ip: clientIp(req), ua: req.headers['user-agent'], ok: false, reason: '验证码未通过' });
          return res.status(400).json({ error: check.error, captcha: true });
        }
      } else {
        const check = await captcha.verifyTurnstile(
          config.security.captcha.turnstileSecret,
          body.captchaToken,
          clientIp(req)
        );
        if (!check.ok) {
          auth.recordLogin({ ip: clientIp(req), ua: req.headers['user-agent'], ok: false, reason: '人机验证未通过' });
          return res.status(400).json({ error: check.error, captcha: true });
        }
      }
    }

    if (username !== config.user.username) {
      return rejectLogin(req, res, auth.registerLoginFailure(req));
    }
    const ok = await auth.verifyPassword(password);
    if (!ok) {
      return rejectLogin(req, res, auth.registerLoginFailure(req));
    }

    auth.clearLoginFailures(req);
    log(true, '')(req);
    res.cookie(COOKIE_NAME, auth.issueSession(), auth.cookieOptions());
    res.json({ ok: true, username });
  });

  router.post('/auth/logout', (req, res) => {
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/auth/me', (req, res) => {
    const authed = auth.verifySession(req.cookies && req.cookies[COOKIE_NAME]);
    res.json({ authed, username: authed ? config.user.username : null });
  });

  return router;
};
