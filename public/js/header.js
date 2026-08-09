(function () {
  let toggling = false;

  function doThemeToggle(btn) {
    const done = () => { toggling = false; };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof document.startViewTransition !== 'function') {
      Theme.toggle();
      done();
      return;
    }
    const rect = btn.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const vt = document.startViewTransition(() => { Theme.toggle(); });
    const ready = Promise.resolve(vt.ready).then(() => {
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxRadius}px at ${x}px ${y}px)`]
        },
        { duration: 500, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
    Promise.allSettled([ready, vt.finished]).then(done);
  }

  function renderHeader(active) {
    const slot = document.querySelector('[data-slot="header"]');
    if (!slot) return;

    const nav = [
      { href: '/', label: '全部', key: 'home' }
    ];

    slot.innerHTML = `
      <header class="site-header">
        <div class="header-inner">
          <a class="brand" href="/">
            <span class="brand-mark" aria-hidden="true">${Icon.icon('imageSquare', 'sm')}</span>
            <span class="brand-name">夜白的图床</span>
          </a>
          <nav class="nav" aria-label="主导航">
            ${nav.map(n => `<a class="nav-link ${active === n.key ? 'active' : ''}" href="${n.href}">${n.label}</a>`).join('')}
          </nav>
          <div class="header-actions">
            ${active === 'home' ? `
            <div class="sort-toggle" data-slot="sort" role="group" aria-label="排序方式">
              <button type="button" data-sort="latest" class="active" aria-pressed="true">最新</button>
              <button type="button" data-sort="oldest" aria-pressed="false">最旧</button>
            </div>` : ''}
            <span data-auth="logged" style="display:none">
              <a class="btn btn-primary btn-sm" href="/upload.html">${Icon.icon('upload', 'sm')} 上传</a>
              <button class="icon-btn" id="logout-btn" aria-label="退出登录" title="退出登录">${Icon.icon('logout')}</button>
            </span>
            <span data-auth="guest" style="display:none">
              <a class="btn btn-ghost btn-sm" href="/login.html">${Icon.icon('lock', 'sm')} 登录</a>
            </span>
            <button class="icon-btn" id="theme-toggle" aria-label="切换明暗主题" title="切换主题">
              ${Icon.icon('sun')}
            </button>
          </div>
        </div>
      </header>
    `;

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        logoutBtn.disabled = true;
        try { await API.request('/api/auth/logout', { method: 'POST' }); } catch {}
        if (window.AuthState) AuthState.clear();
        applyAuth(false);
        if (location.pathname === '/') location.reload();
        else location.href = '/';
      });
    }

    const toggle = document.getElementById('theme-toggle');
    if (toggle) {
      toggle.addEventListener('click', () => {
        toggle.classList.remove('theme-flip');
        void toggle.offsetWidth;
        toggle.classList.add('theme-flip');
        if (toggling) return;
        toggling = true;
        doThemeToggle(toggle);
      });
      const syncIcon = () => {
        const dark = Theme.current() === 'dark';
        toggle.innerHTML = dark ? Icon.icon('sun') : Icon.icon('moon');
      };
      document.addEventListener('themechange', syncIcon);
      syncIcon();
    }

    API.request('/api/auth/me').then((me) => {
      applyAuth(!!me.authed);
    }).catch(() => {});
  }

  function applyAuth(authed) {
    document.querySelectorAll('[data-auth="logged"]').forEach(el => { el.style.display = authed ? '' : 'none'; });
    document.querySelectorAll('[data-auth="guest"]').forEach(el => { el.style.display = authed ? 'none' : ''; });
  }

  window.Header = { render: renderHeader };
})();
