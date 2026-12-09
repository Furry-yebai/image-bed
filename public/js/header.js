(function () {
  let toggling = false;
  let currentPage = '';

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
    currentPage = active || '';

    slot.innerHTML = `
      <header class="site-header" data-glass data-glass-bevel="24" data-glass-scale="46" data-glass-aberration="18" data-glass-tint="0.44" data-glass-frost="1">
        <div class="header-inner">
          <a class="brand" href="/">
            <span class="brand-mark" aria-hidden="true">${Icon.icon('imageSquare', 'sm')}</span>
            <span class="brand-name">夜白的图床</span>
          </a>
          <nav class="nav" data-slot="cats" aria-label="分类筛选"></nav>
          <div class="header-actions">
            <span data-auth="logged" style="display:none">
              <a class="btn btn-primary btn-sm" href="/manage.html" data-page="manage">${Icon.icon('grid', 'sm')} 后台</a>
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

    bindScrollState(slot.querySelector('.site-header'));

    /* 当前页高亮 */
    if (active) {
      const cur = slot.querySelector(`[data-page="${active}"]`);
      if (cur) {
        cur.classList.add('is-current');
        cur.setAttribute('aria-current', 'page');
      }
    }

    API.request('/api/auth/me').then((me) => {
      applyAuth(!!me.authed);
    }).catch(() => {});
  }

  /* 滚动后顶栏加深：吸附态需要一条更明确的边界 */
  function bindScrollState(header) {
    if (!header) return;
    let ticking = false;
    const sync = () => {
      header.classList.toggle('is-scrolled', window.scrollY > 4);
      ticking = false;
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(sync);
    };
    sync();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function applyAuth(authed) {
    document.querySelectorAll('[data-auth="logged"]').forEach(el => { el.style.display = authed ? '' : 'none'; });
    /* 已经在登录页时不再显示"登录"按钮 */
    document.querySelectorAll('[data-auth="guest"]').forEach(el => {
      el.style.display = authed || currentPage === 'login' ? 'none' : '';
    });
  }

  window.Header = { render: renderHeader };
})();
