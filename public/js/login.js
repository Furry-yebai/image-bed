(function () {
  let captchaCfg = { enabled: false, type: 'image', siteKey: '', ready: true };
  let captchaId = '';
  let turnstileToken = '';
  let turnstileWidget = null;

  function el(id) {
    return document.getElementById(id);
  }

  /* ---------- 人机验证 ---------- */

  async function loadCaptchaConfig() {
    try {
      const cfg = await API.request('/api/auth/captcha/config');
      if (cfg && typeof cfg === 'object') captchaCfg = cfg;
    } catch {
      captchaCfg = { enabled: false };
    }
  }

  async function refreshImageCaptcha() {
    const box = el('captcha');
    const btn = box.querySelector('#captcha-refresh');
    const img = box.querySelector('#captcha-img');
    if (!img) return;
    btn.classList.add('is-loading');
    try {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      const res = await API.request(`/api/auth/captcha?theme=${dark ? 'dark' : 'light'}`);
      captchaId = res.id;
      img.src = res.image;
    } catch (err) {
      Toast.error(err.message);
    } finally {
      btn.classList.remove('is-loading');
    }
  }

  function loadTurnstileScript() {
    return new Promise((resolve, reject) => {
      if (window.turnstile) return resolve();
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('无法加载 Turnstile'));
      document.head.appendChild(script);
    });
  }

  /** Turnstile 没加载出来时给个能点的重试，而不是一句"刷新页面" */
  function showTurnstileError(reason) {
    const slot = el('captcha').querySelector('#turnstile-slot');
    if (!slot) return;
    try {
      if (window.turnstile && turnstileWidget != null) window.turnstile.remove(turnstileWidget);
    } catch {}
    turnstileWidget = null;
    turnstileToken = '';
    slot.innerHTML = `
      <div class="captcha-fallback">
        <p>人机验证没能加载${reason ? `：${reason}` : ''}</p>
        <button type="button" class="captcha-retry">重新加载</button>
      </div>
    `;
    slot.querySelector('.captcha-retry').addEventListener('click', () => {
      slot.innerHTML = '';
      slot.classList.remove('is-failed');
      mountTurnstile();
    });
    slot.classList.add('is-failed');
  }

  async function mountTurnstile() {
    const slot = el('captcha').querySelector('#turnstile-slot');
    if (!slot) return;
    try {
      await loadTurnstileScript();
      const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      /* 窄屏用 compact（150×140），够宽用 flexible（随容器自适应）。
         两种都由 Cloudflare 按真实尺寸渲染，不会自己缩放，文字不会发虚 */
      const size = (slot.clientWidth || 300) < 320 ? 'compact' : 'flexible';
      turnstileWidget = window.turnstile.render(slot, {
        sitekey: captchaCfg.siteKey,
        theme,
        size,
        language: 'zh-cn',
        appearance: 'always',
        retry: 'auto',
        'refresh-expired': 'auto',
        callback: (token) => { turnstileToken = token; },
        'expired-callback': () => { turnstileToken = ''; },
        'timeout-callback': () => {
          turnstileToken = '';
          showTurnstileError('验证超时');
        },
        'error-callback': (code) => {
          turnstileToken = '';
          showTurnstileError(code === '110200' ? '站点域名没在后台登记' : '请检查网络或站点密钥');
          return true;
        }
      });
    } catch (err) {
      showTurnstileError(err.message);
    }
  }

  function renderCaptcha() {
    const box = el('captcha');
    if (!captchaCfg.enabled) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;

    if (captchaCfg.type === 'image') {
      box.innerHTML = `
        <div class="captcha-row">
          <input class="input" id="captcha-code" type="text" inputmode="text" maxlength="4"
                 placeholder="验证码" autocomplete="off" spellcheck="false" aria-label="图形验证码">
          <button class="captcha-img" id="captcha-refresh" type="button" title="看不清？换一张">
            <img id="captcha-img" alt="验证码，点击换一张">
          </button>
        </div>
      `;
      box.querySelector('#captcha-refresh').addEventListener('click', refreshImageCaptcha);
      refreshImageCaptcha();
    } else {
      box.innerHTML = '<div class="turnstile-slot" id="turnstile-slot"></div>';
      mountTurnstile();
    }
  }

  /* ---------- 登录失败提示 / 锁定倒计时 ---------- */

  async function loadLoginStatus() {
    try {
      return await API.request('/api/auth/status');
    } catch {
      return null;
    }
  }

  /* ---------- 登录成功 ---------- */

  function playSuccess(target) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      location.href = target;
      return;
    }

    const btn = el('submit-btn');
    btn.disabled = true;
    btn.classList.add('is-success');
    btn.innerHTML = `
      <svg class="btn-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.6 9.6 17.6 19.6 6.6"/></svg>
      登录成功
    `;

    /* 光环与光晕都从按钮中心扩散 */
    const rect = btn.getBoundingClientRect();
    document.body.style.setProperty('--flash-x', `${rect.left + rect.width / 2}px`);
    document.body.style.setProperty('--flash-y', `${rect.top + rect.height / 2}px`);
    for (let i = 0; i < 2; i += 1) {
      const ring = document.createElement('span');
      ring.className = 'auth-ring';
      ring.style.left = `${rect.left + rect.width / 2}px`;
      ring.style.top = `${rect.top + rect.height / 2}px`;
      ring.style.animationDelay = `${i * 130}ms`;
      document.body.appendChild(ring);
    }

    document.body.classList.add('is-success');
    setTimeout(() => document.body.classList.add('is-leaving'), 640);
    setTimeout(() => { location.href = target; }, 1000);
  }

  /* ---------- 启动 ---------- */

  async function init() {
    Header.render('login');

    const form = el('login-form');
    const errBox = el('form-error');
    const btn = el('submit-btn');

    const params = new URLSearchParams(location.search);
    const nextParam = params.get('next');
    const target = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')
      ? nextParam
      : '/manage.html';

    let lockTimer = null;

    /* tone: '' 报错 / 'locked' 已被锁定 / 'info' 普通提示 */
    const setNote = (msg, tone) => {
      const shown = errBox.classList.contains('show');
      errBox.textContent = msg;
      errBox.classList.toggle('is-locked', tone === 'locked');
      errBox.classList.toggle('is-info', tone === 'info');
      if (shown) return;
      errBox.classList.remove('show');
      void errBox.offsetWidth;
      errBox.classList.add('show');
    };
    const showError = (msg) => setNote(msg);

    const fmtLeft = (sec) => {
      const s = Math.max(0, Math.round(sec));
      if (s >= 86400) return `${Math.round((s / 86400) * 10) / 10} 天`;
      if (s >= 3600) return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };

    /* 锁定期间禁掉提交按钮，并逐秒刷新剩余时间 */
    const startLock = (info) => {
      clearInterval(lockTimer);
      lockTimer = null;
      btn.disabled = true;

      if (info.permanent) {
        btn.textContent = '已锁定';
        setNote('密码错误次数过多，该 IP 已被永久封禁，请联系管理员解除', 'locked');
        return;
      }

      const secs = Math.max(1, Number(info.retryAfterSec) || 60);
      const deadline = Date.now() + secs * 1000;
      const reason = info.banned ? '密码错误次数过多，该 IP 已被封禁' : '尝试次数过多';

      const paint = () => {
        const left = Math.ceil((deadline - Date.now()) / 1000);
        if (left <= 0) {
          clearInterval(lockTimer);
          lockTimer = null;
          btn.disabled = false;
          btn.textContent = '登录';
          setNote('锁定已解除，可以重新登录了', 'info');
          if (captchaCfg.enabled && captchaCfg.type === 'image') refreshImageCaptcha();
          return;
        }
        btn.textContent = `已锁定 ${fmtLeft(left)}`;
        setNote(`${reason}，请在 ${fmtLeft(left)} 后再试`, 'locked');
      };

      paint();
      lockTimer = setInterval(paint, 500);
    };

    await loadCaptchaConfig();
    renderCaptcha();

    /* 打开页面先问一次状态：已被封就直接倒计时，之前失败过则提醒剩余次数 */
    const status = await loadLoginStatus();
    if (status && status.locked) {
      startLock(status);
    } else if (status && status.remaining > 0 && status.remaining < status.max) {
      setNote(
        `当前 IP 还有 ${status.remaining} 次尝试机会，用完后将被${status.permanentBan ? '永久' : '临时'}封禁`,
        'info'
      );
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.classList.contains('is-success')) return;

      const username = el('username').value.trim();
      const password = el('password').value;
      if (!username || !password) {
        showError('请输入用户名和密码');
        return;
      }

      const payload = { username, password };

      if (captchaCfg.enabled) {
        if (captchaCfg.type === 'image') {
          const code = el('captcha-code');
          if (!code || !code.value.trim()) {
            showError('请输入图形验证码');
            code && code.focus();
            return;
          }
          payload.captchaId = captchaId;
          payload.captchaCode = code.value.trim();
        } else {
          if (!turnstileToken) {
            showError('请先完成人机验证');
            return;
          }
          payload.captchaToken = turnstileToken;
        }
      }

      errBox.classList.remove('show');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm"></span> 登录中…';
      try {
        await API.request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
        playSuccess(target);
      } catch (err) {
        const info = err.data || {};
        if (info.banned || info.retryAfterSec) {
          /* 已触发封禁或本次窗口用尽：不用再刷验证码，等倒计时结束 */
          startLock(info);
          return;
        }

        showError(err.message);
        btn.disabled = false;
        btn.innerHTML = '登录';
        /* 验证码是一次性的，失败后必须换一张 */
        if (captchaCfg.enabled) {
          if (captchaCfg.type === 'image') {
            refreshImageCaptcha();
            const code = el('captcha-code');
            if (code) { code.value = ''; code.focus(); }
          } else if (window.turnstile && turnstileWidget != null) {
            try { window.turnstile.reset(turnstileWidget); } catch {}
            turnstileToken = '';
          }
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
