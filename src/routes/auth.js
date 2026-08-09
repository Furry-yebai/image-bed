'use strict';

const express = require('express');
const { COOKIE_NAME } = require('../auth');

module.exports = function createAuthRouter({ config, auth }) {
  const router = express.Router();

  router.post('/auth/login', auth.rateLimiter(), async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });
    if (username !== config.user.username) return res.status(401).json({ error: '用户名或密码错误' });
    const ok = await auth.verifyPassword(password);
    if (!ok) return res.status(401).json({ error: '用户名或密码错误' });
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
