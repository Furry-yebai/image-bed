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

  const imgObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target;
      imgObserver.unobserve(img);
      const src = img.dataset.src;
      if (!src) { img.classList.add('loaded'); continue; }
      img.src = src;
      img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
      img.addEventListener('error', () => {
        img.src = img.dataset.fallback || '';
        img.classList.add('loaded');
      }, { once: true });
    }
  }, { rootMargin: '200px 0px' });

  const sentinelObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !done) loadNext();
  }, { rootMargin: '800px 0px' });

  function skeleton(count = 8) {
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'skel-item skeleton';
      el.setAttribute('aria-hidden', 'true');
      gallery.appendChild(el);
    }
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
        head.setAttribute('role', 'heading');
        head.setAttribute('aria-level', '2');
        head.textContent = dateLabel(item.createdAt);
        gallery.appendChild(head);
      }
      const aspect = item.width && item.height ? (item.width / item.height) : (4 / 3);

      const link = document.createElement('a');
      link.className = 'card-link';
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

  function renderCategories() {
    const nav = document.querySelector('.site-header .nav');
    if (!nav) return;
    const home = nav.querySelector('.nav-link');
    if (!home) return;
    API.request('/api/categories').then((data) => {
      nav.querySelectorAll('.cat-nav-link').forEach((el) => el.remove());
      const cats = Array.isArray(data.categories) ? data.categories : [];
      const sync = () => {
        home.classList.toggle('active', activeCategory === '');
        nav.querySelectorAll('.cat-nav-link').forEach((el) => {
          el.classList.toggle('active', activeCategory === el.dataset.cat);
        });
      };
      if (home.dataset.catBound !== '1') {
        home.dataset.catBound = '1';
        home.addEventListener('click', (e) => { e.preventDefault(); setCategory(''); });
      }
      cats.forEach((name) => {
        const a = document.createElement('a');
        a.className = 'nav-link cat-nav-link';
        a.href = '/?cat=' + encodeURIComponent(name);
        a.dataset.cat = name;
        a.textContent = name;
        a.addEventListener('click', (e) => { e.preventDefault(); setCategory(name); });
        nav.appendChild(a);
      });
      sync();
    }).catch(() => {});
  }

  function syncSortButtons() {
    document.querySelectorAll('[data-slot="sort"] [data-sort]').forEach((b) => {
      const on = b.dataset.sort === sort;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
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
    renderCategories();
    skeleton(8);
    loadNext();
  }

  function removeSkels() {
    gallery.querySelectorAll('.skel-item').forEach((el) => el.remove());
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
    document.querySelectorAll('[data-slot="sort"] [data-sort]').forEach((b) => {
      b.addEventListener('click', () => setSort(b.dataset.sort));
    });
    syncSortButtons();
    skeleton(8);
    renderCategories();
    sentinelObserver.observe(sentinel);
    authReady.finally(loadNext);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
