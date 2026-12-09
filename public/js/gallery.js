(function () {
  const gallery = document.getElementById('gallery');
  const sentinel = document.getElementById('sentinel');
  const PAGE = 24;

  let items = [];
  let cursor = null;
  let done = false;
  let loading = false;
  let authed = false;
  let activeCategory = '';
  let sort = 'latest';
  let lastDateKey = null;
  let gen = 0;
  const authReady = AuthState.check().then((s) => { authed = s.authed; });

  const GAP = 16;
  const BREAKPOINTS = [[1250, 4], [880, 3], [560, 2], [0, 1]];
  let rafId = 0;
  let lastWidth = -1;

  function columnsFor(width) {
    for (const [min, cols] of BREAKPOINTS) {
      if (width >= min) return cols;
    }
    return 1;
  }

  function layout() {
    rafId = 0;
    const width = gallery.clientWidth;
    if (!width) return;
    lastWidth = width;

    const cols = columnsFor(width);
    const colW = Math.max(1, (width - GAP * (cols - 1)) / cols);
    const heights = new Array(cols).fill(0);

    for (const el of gallery.children) {
      if (el.dataset.kind === 'head') {
        const top = Math.max(...heights);
        el.style.width = width + 'px';
        el.style.left = '0px';
        el.style.top = top + 'px';
        const h = el.offsetHeight;
        for (let i = 0; i < cols; i++) heights[i] = top + h + GAP;
        continue;
      }

      const aspect = parseFloat(el.dataset.aspect) || 4 / 3;
      const h = colW / aspect;
      let col = 0;
      for (let i = 1; i < cols; i++) {
        if (heights[i] < heights[col] - 0.5) col = i;
      }
      el.style.width = colW + 'px';
      el.style.height = h.toFixed(2) + 'px';
      el.style.left = (col * (colW + GAP)).toFixed(2) + 'px';
      el.style.top = heights[col].toFixed(2) + 'px';
      heights[col] += h + GAP;
    }

    gallery.style.height = Math.max(0, Math.max(...heights) - GAP) + 'px';
  }

  function layoutNow() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    layout();
  }

  function layoutSoon() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      layout();
    });
  }

  function onViewportResize() {
    const width = gallery.clientWidth;
    if (width === lastWidth) return;
    layoutSoon();
  }

  const imgObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target;
      imgObserver.unobserve(img);
      const src = img.dataset.src;
      if (!src) { img.classList.add('loaded'); continue; }
      img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
      img.addEventListener('error', () => {
        const fallback = img.dataset.fallback;
        if (fallback && fallback !== img.getAttribute('src')) {
          img.dataset.fallback = '';
          img.src = fallback;
        } else {
          img.classList.add('loaded');
        }
      }, { once: true });
      img.src = src;
    }
  }, { rootMargin: '200px 0px' });

  const sentinelObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !done) loadNext();
  }, { rootMargin: '800px 0px' });

  function skeleton(count = 8) {
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'skel-item skeleton';
      el.dataset.kind = 'skel';
      el.dataset.aspect = '1.3333';
      el.setAttribute('aria-hidden', 'true');
      gallery.appendChild(el);
    }
    layoutNow();
  }

  function badgeIcon(type) {
    if (type === 'live') return Icon.icon('film', 'sm');
    if (type === 'hdr') return Icon.icon('imageHdr', 'sm');
    if (type === 'uhd') return Icon.icon('fileImage', 'sm');
    return '';
  }

  function dateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function dateLabel(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function render(records) {
    records.forEach((item, i) => {
      const absIndex = items.length + i;
      const key = dateKey(item.createdAt);
      if (key !== lastDateKey) {
        lastDateKey = key;
        const head = document.createElement('div');
        head.className = 'date-group-head';
        head.dataset.kind = 'head';
        head.setAttribute('role', 'heading');
        head.setAttribute('aria-level', '2');
        head.textContent = dateLabel(item.createdAt);
        gallery.appendChild(head);
      }
      const aspect = item.width && item.height ? (item.width / item.height) : (4 / 3);

      const link = document.createElement('a');
      link.className = 'card-link';
      link.dataset.kind = 'card';
      link.dataset.aspect = String(aspect);
      link.style.animationDelay = Math.min(i * 40, 400) + 'ms';
      link.href = item.thumbUrl || item.url;
      link.setAttribute('role', 'listitem');
      link.setAttribute('aria-label', `查看图片 ${absIndex + 1}`);
      link.setAttribute('data-index', absIndex);

      const img = document.createElement('img');
      img.className = 'card-media lazy';
      img.alt = '图片 ' + (absIndex + 1);
      img.loading = 'lazy';
      img.decoding = 'async';
      img.style.aspectRatio = aspect;
      img.dataset.src = item.thumbUrl || item.url;
      img.dataset.fallback = item.url;
      const badges = document.createElement('div');
      badges.className = 'card-badges';
      let b = '';
      if (item.type === 'live') b += `<span class="badge badge-live">${Icon.icon('film', 'sm')}实况</span>`;
      if (item.hdr) b += `<span class="badge badge-hdr">${Icon.icon('imageHdr', 'sm')}HDR</span>`;
      if (item.ultraHd) b += `<span class="badge badge-uhd">${Icon.icon('fileImage', 'sm')}超高清</span>`;
      badges.innerHTML = b;

      const footer = document.createElement('div');
      footer.className = 'card-footer';
      if (item.category) {
        const cat = Object.assign(document.createElement('span'), { className: 'card-cat', textContent: item.category });
        footer.append(cat);
      }
      const sizeEl = Object.assign(document.createElement('span'), { className: 'card-size', textContent: API.fmtSize(item.size) });
      footer.append(sizeEl);
      if (authed) {
        const copyBtn = document.createElement('button');
        copyBtn.className = 'icon-btn btn-sm';
        copyBtn.setAttribute('aria-label', '复制链接');
        copyBtn.title = '复制链接';
        copyBtn.innerHTML = Icon.icon('copy', 'sm');
        copyBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          copyLink(item.url, copyBtn);
        });
        footer.append(copyBtn);
      }

      link.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        Lightbox.open(items, absIndex);
      });

      link.append(img, badges, footer);
      gallery.appendChild(link);
      imgObserver.observe(img);
    });
    layoutNow();
  }

  function copyLink(path, btn) {
    const url = new URL(path, location.origin).href;
    const was = btn.innerHTML;
    const finish = () => {
      btn.innerHTML = Icon.icon('check', 'sm');
      Toast.show('链接已复制');
      setTimeout(() => { btn.innerHTML = was; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(finish).catch(() => fallbackCopy(url, finish));
    } else {
      fallbackCopy(url, finish);
    }
  }

  function fallbackCopy(text, onDone) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); onDone(); }
    catch { Toast.error('复制失败，请手动复制'); }
    ta.remove();
  }

  function updateHeading(count) {
    const title = document.getElementById('gallery-title');
    const label = activeCategory || '全部照片';
    if (title && title.textContent !== label) {
      title.textContent = label;
      title.classList.remove('swap');
      void title.offsetWidth;
      title.classList.add('swap');
    }
    const counter = document.getElementById('gallery-count');
    if (counter && Number.isFinite(count)) {
      const text = `${count} 张`;
      if (counter.textContent !== text) {
        counter.textContent = text;
        counter.classList.remove('bump');
        void counter.offsetWidth;
        counter.classList.add('bump');
      }
    }
  }

  /* ---------- 分类栏 ----------
     分类可能越来越多：栏本身横向滚动（两端渐隐 + 滚轮横滚 + 活动项自动居中），
     溢出时在右侧亮起「全部分类」按钮，点开是完整列表面板。 */

  let gliderPlaced = false;
  let catNames = [];
  let moreBtn = null;
  let catPop = null;

  function navRail() {
    return document.querySelector('[data-slot="cats"]');
  }

  function moveGlider() {
    const rail = navRail();
    if (!rail) return;
    const active = rail.querySelector('.chip.is-active');
    let glider = rail.querySelector('.nav-glider');

    if (!glider) {
      if (!active) return;
      glider = document.createElement('span');
      glider.className = 'nav-glider';
      rail.appendChild(glider);
      glider.style.transition = 'none';
      glider.style.transform = `translateX(${active.offsetLeft}px)`;
      glider.style.width = active.offsetWidth + 'px';
      requestAnimationFrame(() => {
        glider.style.transition = '';
        glider.classList.add('is-ready');
      });
      gliderPlaced = true;
      return;
    }

    if (!active) {
      glider.classList.remove('is-ready');
      return;
    }

    glider.style.transform = `translateX(${active.offsetLeft}px)`;
    glider.style.width = active.offsetWidth + 'px';
    glider.classList.add('is-ready');
    if (!gliderPlaced) {
      /* 第一次定位直接落位，不做从 0 宽度滑开的动画 */
      glider.style.transition = 'none';
      requestAnimationFrame(() => { glider.style.transition = ''; });
      gliderPlaced = true;
    }
  }

  /* 溢出状态：两端渐隐 + 「全部分类」按钮的显隐 */
  function syncNavOverflow() {
    const rail = navRail();
    if (!rail) return;
    const max = rail.scrollWidth - rail.clientWidth;
    const scrollable = max > 2;
    rail.classList.toggle('is-scrollable', scrollable);
    rail.classList.toggle('at-start', rail.scrollLeft <= 1);
    rail.classList.toggle('at-end', rail.scrollLeft >= max - 1);
    if (moreBtn) moreBtn.hidden = !scrollable;
  }

  /* 切换分类后把活动胶囊滚到栏的正中，避免被两端裁掉 */
  function centerActive(instant) {
    const rail = navRail();
    if (!rail) return;
    const active = rail.querySelector('.chip.is-active');
    if (!active) return;
    const max = rail.scrollWidth - rail.clientWidth;
    if (max <= 0) return;
    const want = active.offsetLeft - (rail.clientWidth - active.offsetWidth) / 2;
    const left = Math.max(0, Math.min(want, max));
    if (Math.abs(rail.scrollLeft - left) < 1) return;
    rail.scrollTo({ left, behavior: instant ? 'auto' : 'smooth' });
  }

  function onRailWheel(e) {
    const rail = navRail();
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    rail.scrollLeft += e.deltaY;
  }

  function ensureMoreBtn() {
    if (moreBtn) return moreBtn;
    const actions = document.querySelector('.header-actions');
    if (!actions) return null;
    moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'icon-btn cat-more';
    moreBtn.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.setAttribute('aria-label', '全部分类');
    moreBtn.title = '全部分类';
    moreBtn.innerHTML = Icon.icon('layers');
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCatPop();
    });
    actions.insertBefore(moreBtn, actions.firstChild);
    return moreBtn;
  }

  function ensureCatPop() {
    if (catPop && catPop.isConnected) return catPop;
    const header = document.querySelector('.site-header');
    if (!header) return null;
    catPop = document.createElement('div');
    catPop.className = 'cat-pop';
    catPop.id = 'cat-pop';
    catPop.hidden = true;
    catPop.setAttribute('data-glass', '');
    catPop.setAttribute('data-glass-bevel', '28');
    catPop.setAttribute('data-glass-scale', '26');
    catPop.setAttribute('data-glass-aberration', '11');
    catPop.setAttribute('data-glass-tint', '0.62');
    catPop.setAttribute('data-glass-frost', '3');
    header.appendChild(catPop);
    return catPop;
  }

  function renderCatPop() {
    const pop = ensureCatPop();
    if (!pop) return;
    pop.textContent = '';

    const head = document.createElement('div');
    head.className = 'cat-pop-head';
    const title = document.createElement('h2');
    title.textContent = `全部分类 · ${catNames.length}`;
    head.appendChild(title);
    if (authed) {
      const manage = document.createElement('a');
      manage.className = 'cat-pop-manage';
      manage.href = '/manage.html';
      manage.innerHTML = `${Icon.icon('folder', 'sm')}管理分类`;
      head.appendChild(manage);
    }

    const grid = document.createElement('div');
    grid.className = 'cat-pop-grid';
    const add = (name, label) => {
      const a = document.createElement('a');
      a.className = 'chip' + (activeCategory === name ? ' is-active' : '');
      a.href = name ? '/?cat=' + encodeURIComponent(name) : '/';
      a.textContent = label;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        toggleCatPop(false);
        setCategory(name);
      });
      grid.appendChild(a);
    };
    add('', '全部');
    catNames.forEach((name) => add(name, name));

    pop.append(head, grid);
  }

  function toggleCatPop(force) {
    const pop = ensureCatPop();
    if (!pop) return;
    const open = typeof force === 'boolean' ? force : pop.hidden;
    if (open) {
      renderCatPop();
      pop.hidden = false;
      if (window.Glass) Glass.enhance(pop);
    } else {
      pop.hidden = true;
    }
    if (moreBtn) moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function renderCategories(instant) {
    const rail = navRail();
    if (!rail) return;
    API.request('/api/categories').then((data) => {
      const cats = Array.isArray(data.categories) ? data.categories : [];
      catNames = cats;
      rail.querySelectorAll('.chip').forEach((el) => el.remove());
      const build = (name, label) => {
        const a = document.createElement('a');
        a.className = 'chip' + (activeCategory === name ? ' is-active' : '');
        a.href = name ? '/?cat=' + encodeURIComponent(name) : '/';
        a.dataset.cat = name;
        a.setAttribute('role', 'tab');
        a.setAttribute('aria-selected', activeCategory === name ? 'true' : 'false');
        a.textContent = label;
        a.addEventListener('click', (e) => { e.preventDefault(); setCategory(name); });
        rail.appendChild(a);
      };
      build('', '全部');
      cats.forEach((name) => build(name, name));
      ensureMoreBtn();
      moveGlider();
      syncNavOverflow();
      centerActive(instant !== false);
      if (catPop && !catPop.hidden) renderCatPop();
    }).catch(() => {});
  }

  function syncSortButtons() {
    document.querySelectorAll('[data-slot="sort"] [data-sort]').forEach((b) => {
      const on = b.dataset.sort === sort;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    moveSortThumb();
  }

  /* 排序分段的活动滑块 */
  function moveSortThumb() {
    const box = document.querySelector('[data-slot="sort"]');
    if (!box) return;
    const active = box.querySelector('button.active');
    if (!active) return;
    let thumb = box.querySelector('.sort-thumb');
    if (!thumb) {
      thumb = document.createElement('span');
      thumb.className = 'sort-thumb';
      box.insertBefore(thumb, box.firstChild);
      thumb.style.transition = 'none';
      thumb.style.transform = `translateX(${active.offsetLeft}px)`;
      thumb.style.width = active.offsetWidth + 'px';
      requestAnimationFrame(() => { thumb.style.transition = ''; });
      return;
    }
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    thumb.style.width = active.offsetWidth + 'px';
  }

  function setSort(v) {
    if (sort === v) return;
    sort = v;
    gen++;
    items = [];
    cursor = null;
    done = false;
    loading = false;
    lastDateKey = null;
    gallery.innerHTML = '';
    sentinel.innerHTML = '';
    syncSortButtons();
    updateHeading();
    skeleton(8);
    loadNext();
  }

  function setCategory(name) {
    if (activeCategory === name) return;
    activeCategory = name;
    gen++;
    items = [];
    cursor = null;
    done = false;
    loading = false;
    lastDateKey = null;
    gallery.innerHTML = '';
    sentinel.innerHTML = '';
    /* 地址栏跟着分类走，刷新后还在当前分类 */
    const url = new URL(location.href);
    if (name) url.searchParams.set('cat', name);
    else url.searchParams.delete('cat');
    history.replaceState(null, '', url.pathname + (url.search || ''));
    renderCategories(false);
    updateHeading();
    skeleton(8);
    loadNext();
  }

  function removeSkels() {
    gallery.querySelectorAll('.skel-item').forEach((el) => el.remove());
    layoutNow();
  }

  async function loadPage() {
    const myGen = gen;
    loading = true;
    try {
      const catQ = activeCategory ? `&category=${encodeURIComponent(activeCategory)}` : '';
      const sortQ = sort === 'oldest' ? '&sort=oldest' : '';
      const data = await API.request(`/api/images?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${catQ}${sortQ}`);
      if (myGen !== gen) return;
      render(data.items);
      items = items.concat(data.items);
      updateHeading(data.total);
      cursor = data.nextCursor;
      done = !data.nextCursor;
      removeSkels();
      if (done) {
        sentinel.innerHTML = items.length === 0
          ? (activeCategory
            ? `<div class="empty-state">${Icon.icon('image')}<p>该分类下还没有图片</p></div>`
            : `<div class="empty-state">${Icon.icon('image')}<p>画廊还是空的<br>登录后即可上传第一张照片</p></div>`)
          : `<p class="end-note">已经到底了 · 共 ${items.length} 张</p>`;
      }
    } catch (err) {
      if (myGen !== gen) return;
      Toast.error(err.message);
      sentinel.innerHTML = `<button class="btn btn-ghost" id="retry">重试加载</button>`;
      document.getElementById('retry')?.addEventListener('click', loadNext);
    } finally {
      if (myGen === gen) loading = false;
    }
  }

  function loadNext() {
    if (loading || done) return;
    loading = true;
    authReady.then(loadPage);
  }

  function init() {
    const params = new URLSearchParams(location.search);
    const urlCat = params.get('cat');
    const urlSort = params.get('sort');
    if (urlCat && typeof urlCat === 'string') activeCategory = urlCat;
    if (urlSort === 'oldest') sort = 'oldest';
    lastDateKey = null;
    Header.render('home');
    const rail = navRail();
    if (rail) {
      rail.addEventListener('scroll', syncNavOverflow, { passive: true });
      rail.addEventListener('wheel', onRailWheel, { passive: false });
    }
    document.addEventListener('click', (e) => {
      if (!catPop || catPop.hidden) return;
      if (catPop.contains(e.target)) return;
      if (moreBtn && moreBtn.contains(e.target)) return;
      toggleCatPop(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && catPop && !catPop.hidden) toggleCatPop(false);
    });
    document.querySelectorAll('[data-slot="sort"] [data-sort]').forEach((b) => {
      b.addEventListener('click', () => setSort(b.dataset.sort));
    });
    syncSortButtons();
    skeleton(8);
    renderCategories();
    sentinelObserver.observe(sentinel);
    window.addEventListener('resize', onViewportResize);
    window.addEventListener('resize', () => {
      moveGlider();
      moveSortThumb();
      syncNavOverflow();
      centerActive(true);
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { moveGlider(); syncNavOverflow(); centerActive(true); });
    }
    authReady.then(() => {
      if (catPop && !catPop.hidden) renderCatPop();
    });
    authReady.finally(loadNext);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
