/* ============================================================
   后台：左侧分级菜单 + 四个视图（概览 / 图片管理 / 分类管理 / 上传）
   - 视图用 hash 切换：#/overview #/photos #/categories #/upload
   - 图片管理支持网格与列表两种视图，点一行/一张打开右侧详情侧栏
   ============================================================ */

(function () {
  const PAGE = 48;
  const VIEWS = ['overview', 'photos', 'categories', 'upload', 'security'];

  const state = { category: '', type: '', q: '', sort: 'latest', mode: 'grid' };
  let overview = {
    total: 0, bytes: 0, live: 0, hdr: 0, uhd: 0, uncategorized: 0,
    categories: [], recent: [], timeline: []
  };
  let cats = [];
  let items = [];
  const selected = new Set();
  const fresh = new Set();
  let cursor = null;
  let done = false;
  let loading = false;
  let gen = 0;
  let view = '';
  let drawerId = null;

  const $ = (id) => document.getElementById(id);
  const listEl = $('admin-list');
  const tabsEl = $('admin-tabs');
  const typesEl = $('admin-types');
  const qInput = $('admin-q');
  const sortBox = $('admin-sort');
  const modeBox = $('admin-mode');
  const sentinel = $('admin-sentinel');
  const subEl = $('admin-sub');
  const selbar = $('selbar');
  const selN = $('sel-n');
  const selCat = $('sel-cat');
  const selAll = $('sel-all');
  const selMove = $('sel-move');
  const selDel = $('sel-del');
  const selClear = $('sel-clear');
  const drOverlay = $('dr-overlay');
  const drBody = $('dr-body');

  /* ---------- 工具 ---------- */

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function absUrl(path) {
    return new URL(path, location.origin).href;
  }

  function copyText(text, okMsg) {
    const done2 = () => Toast.show(okMsg || '链接已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done2).catch(() => fallbackCopy(text, done2));
    } else {
      fallbackCopy(text, done2);
    }
  }

  function fallbackCopy(text, onDone) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); onDone(); } catch { Toast.error('复制失败，请手动复制'); }
    ta.remove();
  }

  function copyLink(path) {
    copyText(absUrl(path));
  }

  function tagsHtml(item) {
    let b = '';
    if (item.type === 'live') b += `<span class="badge badge-live">${Icon.icon('film', 'sm')}实况</span>`;
    if (item.hdr) b += `<span class="badge badge-hdr">${Icon.icon('imageHdr', 'sm')}HDR</span>`;
    if (item.ultraHd) b += `<span class="badge badge-uhd">${Icon.icon('fileImage', 'sm')}超高清</span>`;
    return b;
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
        const fb = img.dataset.fallback;
        if (fb && img.getAttribute('src') !== fb) {
          img.dataset.fallback = '';
          img.src = fb;
        } else {
          img.classList.add('loaded');
        }
      }, { once: true });
      img.src = src;
    }
  }, { rootMargin: '160px 0px' });

  const sentinelObserver = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !done && view === 'photos') loadNext();
  }, { rootMargin: '500px 0px' });

  /* ---------- 概览数据 ---------- */

  async function loadOverview() {
    try {
      const data = await API.request('/api/admin/overview');
      overview = {
        total: data.total || 0,
        bytes: data.bytes || 0,
        live: data.live || 0,
        hdr: data.hdr || 0,
        uhd: data.uhd || 0,
        uncategorized: data.uncategorized || 0,
        categories: Array.isArray(data.categories) ? data.categories : [],
        recent: Array.isArray(data.recent) ? data.recent : [],
        timeline: Array.isArray(data.timeline) ? data.timeline : []
      };
      cats = overview.categories.map((c) => c.name);
    } catch (err) {
      Toast.error(err.message);
    }
    syncNavCounts();
  }

  function syncNavCounts() {
    $('nav-photos').textContent = overview.total ? String(overview.total) : '';
    $('nav-cats').textContent = overview.categories.length ? String(overview.categories.length) : '';
  }

  /* 活动项的底板：首次落位不做动画，之后切换时滑过去 */
  function placeIndicator(box, itemSel, cls) {
    if (!box) return;
    const active = box.querySelector(itemSel);
    let ind = box.querySelector('.' + cls);
    if (!active) {
      if (ind) ind.classList.remove('is-ready');
      return;
    }
    const apply = () => {
      ind.style.transform = `translateX(${active.offsetLeft}px)`;
      ind.style.width = active.offsetWidth + 'px';
    };
    if (!ind) {
      ind = document.createElement('span');
      ind.className = cls;
      box.insertBefore(ind, box.firstChild);
      ind.style.transition = 'none';
      apply();
      requestAnimationFrame(() => {
        ind.style.transition = '';
        ind.classList.add('is-ready');
      });
      return;
    }
    apply();
    ind.classList.add('is-ready');
  }

  /* ---------- 概览视图 ---------- */

  function renderOverview() {
    const o = overview;
    const avg = o.total ? o.bytes / o.total : 0;
    const pct = (n) => (o.total ? Math.round((n / o.total) * 100) : 0) + '%';
    $('ov-sub').textContent = `共 ${o.total} 张 · ${API.fmtSize(o.bytes)} · 平均每张 ${API.fmtSize(avg)}`;

    const stats = [
      { icon: 'image', label: '照片总数', value: String(o.total), note: `未分类 ${o.uncategorized} 张`, type: '' },
      { icon: 'hardDrive', label: '占用空间', value: API.fmtSize(o.bytes), note: `平均每张 ${API.fmtSize(avg)}`, type: '' },
      { icon: 'film', label: '实况照片', value: String(o.live), note: `占 ${pct(o.live)}`, type: 'live' },
      { icon: 'imageHdr', label: 'HDR', value: String(o.hdr), note: `占 ${pct(o.hdr)}`, type: 'hdr' },
      { icon: 'fileImage', label: '超高清', value: String(o.uhd), note: `占 ${pct(o.uhd)}`, type: 'uhd' }
    ];
    $('ov-stats').innerHTML = stats.map((s, i) => `
      <button class="ov-stat" type="button" data-type="${s.type}" style="animation-delay:${i * 40}ms">
        <span class="ov-stat-label">${Icon.icon(s.icon, 'sm')}${s.label}</span>
        <span class="ov-stat-value">${s.value}</span>
        <span class="ov-stat-note">${s.note}</span>
      </button>
    `).join('');

    /* 分类分布 */
    const rows = overview.categories.map((c) => ({
      name: c.name, count: c.count, bytes: c.bytes || 0, cat: c.name, type: ''
    }));
    if (o.uncategorized) rows.push({ name: '未分类', count: o.uncategorized, bytes: 0, cat: '', type: 'uncat' });
    rows.sort((a, b) => b.count - a.count);
    const maxCount = Math.max(1, ...rows.map((r) => r.count));
    $('ov-cats').innerHTML = rows.length
      ? rows.map((r) => `
        <button class="ov-bar-row" type="button" data-cat="${escapeHtml(r.cat)}" data-type="${r.type}">
          <span class="ov-bar-name">${escapeHtml(r.name)}</span>
          <span class="ov-bar-track"><span class="ov-bar-fill" data-w="${Math.round((r.count / maxCount) * 100)}"></span></span>
          <span class="ov-bar-meta">${r.count} 张${r.bytes ? ' · ' + API.fmtSize(r.bytes) : ''}</span>
        </button>
      `).join('')
      : '<p class="ov-empty">还没有照片</p>';

    /* 最近 6 个月 */
    const tl = overview.timeline;
    const maxMonth = Math.max(1, ...tl.map((m) => m.count));
    $('ov-months').innerHTML = tl.length
      ? tl.map((m) => `
        <div class="ov-month" title="${m.month}：${m.count} 张 · ${API.fmtSize(m.bytes || 0)}">
          <span class="ov-month-count">${m.count}</span>
          <span class="ov-month-bar" data-h="${4 + Math.round((m.count / maxMonth) * 68)}"></span>
          <span class="ov-month-label">${escapeHtml(m.month.slice(5))} 月</span>
        </div>
      `).join('')
      : '<p class="ov-empty">还没有照片</p>';

    /* 最近上传 */
    $('ov-recent').innerHTML = overview.recent.length
      ? overview.recent.map((it, i) => `
        <button class="ov-thumb" type="button" data-i="${i}" style="animation-delay:${i * 30}ms" aria-label="查看图片 ${escapeHtml(it.id)}">
          <img loading="lazy" src="${it.thumbUrl || it.url}" alt="">
        </button>
      `).join('')
      : '<p class="ov-empty">还没有上传任何照片</p>';

    requestAnimationFrame(() => {
      document.querySelectorAll('#ov-cats .ov-bar-fill').forEach((el) => { el.style.width = el.dataset.w + '%'; });
      document.querySelectorAll('#ov-months .ov-month-bar').forEach((el) => { el.style.height = el.dataset.h + '%'; });
    });
  }

  /* ---------- 图片管理：筛选 ---------- */

  function renderTabs() {
    tabsEl.querySelectorAll('.a-tab').forEach((el) => el.remove());
    const add = (name, label, count) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'a-tab' + (state.category === name ? ' is-active' : '');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', state.category === name ? 'true' : 'false');
      b.dataset.cat = name;
      b.innerHTML = `<span>${escapeHtml(label)}</span><span class="n">${count}</span>`;
      b.addEventListener('click', () => {
        if (state.category === name) return;
        state.category = name;
        reset();
      });
      tabsEl.appendChild(b);
    };
    add('', '全部', overview.total);
    overview.categories.forEach((c) => add(c.name, c.name, c.count));

    placeIndicator(tabsEl, '.a-tab.is-active', 'a-tab-glider');
    syncTabsOverflow();
    scrollActiveTabIntoView();
  }

  function scrollActiveTabIntoView() {
    const active = tabsEl.querySelector('.a-tab.is-active');
    if (!active) return;
    const max = tabsEl.scrollWidth - tabsEl.clientWidth;
    if (max <= 0) return;
    const want = active.offsetLeft - (tabsEl.clientWidth - active.offsetWidth) / 2;
    tabsEl.scrollTo({ left: Math.max(0, Math.min(want, max)), behavior: 'smooth' });
  }

  function renderTypes() {
    typesEl.querySelectorAll('.a-type').forEach((el) => el.remove());
    const defs = [
      ['', '全部', null],
      ['uncat', '未分类', overview.uncategorized],
      ['live', '实况', overview.live],
      ['hdr', 'HDR', overview.hdr],
      ['uhd', '超高清', overview.uhd]
    ];
    defs.forEach(([value, label, count]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'a-type' + (state.type === value ? ' is-active' : '');
      b.setAttribute('aria-pressed', state.type === value ? 'true' : 'false');
      b.textContent = count === null ? label : `${label} ${count}`;
      b.addEventListener('click', () => {
        if (state.type === value) return;
        state.type = value;
        reset();
      });
      typesEl.appendChild(b);
    });
    placeIndicator(typesEl, '.a-type.is-active', 'admin-type-thumb');
  }

  function syncTabsOverflow() {
    const max = tabsEl.scrollWidth - tabsEl.clientWidth;
    tabsEl.classList.toggle('is-scrollable', max > 2);
    tabsEl.classList.toggle('at-start', tabsEl.scrollLeft <= 1);
    tabsEl.classList.toggle('at-end', tabsEl.scrollLeft >= max - 1);
  }

  function updateSub(total) {
    const filtered = state.category || state.type || state.q;
    const parts = [];
    if (filtered) {
      parts.push(`当前筛选 ${Number.isFinite(total) ? total : items.length} 张`);
      parts.push(`库内共 ${overview.total} 张`);
    } else {
      parts.push(`共 ${overview.total} 张`);
      parts.push(API.fmtSize(overview.bytes));
    }
    if (overview.live) parts.push(`实况 ${overview.live}`);
    if (overview.hdr) parts.push(`HDR ${overview.hdr}`);
    if (overview.uhd) parts.push(`超高清 ${overview.uhd}`);
    subEl.textContent = parts.join(' · ');
  }

  function catOptions(sel, value) {
    if (!sel) return;
    sel.textContent = '';
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '未分类';
    sel.appendChild(blank);
    cats.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
    if (value && !cats.includes(value)) {
      const orphan = document.createElement('option');
      orphan.value = value;
      orphan.textContent = value + '（未登记）';
      sel.appendChild(orphan);
    }
    sel.value = value || '';
  }

  /* ---------- 图片管理：列表 ---------- */

  function query() {
    const p = new URLSearchParams();
    p.set('limit', String(PAGE));
    if (cursor) p.set('cursor', cursor);
    if (state.category) p.set('category', state.category);
    if (state.type) p.set('type', state.type);
    if (state.q) p.set('q', state.q);
    if (state.sort === 'oldest') p.set('sort', 'oldest');
    return '/api/images?' + p.toString();
  }

  function ensureContainer() {
    if (state.mode === 'grid') {
      listEl.classList.remove('is-table');
      listEl.textContent = '';
      return;
    }
    listEl.classList.add('is-table');
    listEl.innerHTML = `
      <div class="a-table">
        <div class="a-thead">
          <span></span><span>缩略图</span><span>ID</span><span>分类</span>
          <span>类型</span><span>尺寸</span><span>体积</span><span>上传时间</span><span></span>
        </div>
        <div class="a-tbody"></div>
      </div>
    `;
  }

  function container() {
    return state.mode === 'grid' ? listEl : listEl.querySelector('.a-tbody');
  }

  function makeCheck(item, el) {
    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'a-check';
    check.setAttribute('aria-label', '选择这张照片');
    check.setAttribute('aria-pressed', selected.has(item.id) ? 'true' : 'false');
    check.innerHTML = Icon.icon(selected.has(item.id) ? 'checkSquare' : 'square', 'sm');
    check.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSelect(item.id, el);
    });
    return check;
  }

  function makeAct(name, label, onClick, danger) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'a-act' + (danger ? ' is-danger' : '');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = Icon.icon(name, 'sm');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function buildCard(item, index) {
    const el = document.createElement('article');
    el.className = 'a-item'
      + (selected.has(item.id) ? ' is-selected' : '')
      + (fresh.has(item.id) ? ' is-fresh' : '');
    el.dataset.id = item.id;
    el.style.animationDelay = Math.min(index * 24, 360) + 'ms';

    const thumb = document.createElement('div');
    thumb.className = 'a-thumb';
    const img = document.createElement('img');
    img.className = 'a-media lazy';
    img.decoding = 'async';
    img.alt = `图片 ${item.id}`;
    img.dataset.src = item.thumbUrl || item.url;
    img.dataset.fallback = item.url;
    thumb.appendChild(img);
    thumb.addEventListener('click', () => openDrawer(item.id));

    const badges = document.createElement('div');
    badges.className = 'a-badges';
    badges.innerHTML = tagsHtml(item);

    const actions = document.createElement('div');
    actions.className = 'a-actions';
    actions.append(
      makeAct('copy', '复制链接', () => copyLink(item.url)),
      makeAct('zoomIn', '查看大图', () => window.Lightbox && Lightbox.open(items, items.indexOf(item))),
      makeAct('trash', '删除这张照片', () => removeOne(item), true)
    );

    const info = document.createElement('div');
    info.className = 'a-info';
    const meta = document.createElement('div');
    meta.className = 'a-meta';
    const id = document.createElement('span');
    id.className = 'a-id';
    id.textContent = item.id;
    const size = document.createElement('span');
    size.className = 'a-size';
    size.textContent = API.fmtSize(item.size);
    meta.append(id, size);
    const sel = document.createElement('select');
    sel.className = 'a-cat';
    sel.setAttribute('aria-label', '修改分类');
    catOptions(sel, item.category || '');
    sel.addEventListener('change', () => saveCategory(item, el, sel.value));
    sel.addEventListener('click', (e) => e.stopPropagation());
    info.append(meta, sel);

    el.append(thumb, badges, makeCheck(item, el), actions, info);
    return { el, img };
  }

  function buildRow(item) {
    const el = document.createElement('div');
    el.className = 'a-row'
      + (selected.has(item.id) ? ' is-selected' : '')
      + (fresh.has(item.id) ? ' is-fresh' : '');
    el.dataset.id = item.id;
    el.addEventListener('click', (e) => {
      if (e.target.closest('button, select, a')) return;
      openDrawer(item.id);
    });

    const thumb = document.createElement('div');
    thumb.className = 'a-row-thumb';
    const img = document.createElement('img');
    img.className = 'a-media lazy';
    img.decoding = 'async';
    img.alt = `图片 ${item.id}`;
    img.dataset.src = item.thumbUrl || item.url;
    img.dataset.fallback = item.url;
    thumb.appendChild(img);

    const id = document.createElement('span');
    id.className = 'a-row-id';
    id.textContent = item.id;

    const sel = document.createElement('select');
    sel.className = 'a-cat';
    sel.setAttribute('aria-label', '修改分类');
    catOptions(sel, item.category || '');
    sel.addEventListener('change', () => saveCategory(item, el, sel.value));

    const tags = document.createElement('span');
    tags.className = 'a-row-tags';
    tags.innerHTML = tagsHtml(item);

    const dim = document.createElement('span');
    dim.className = 'a-row-dim';
    dim.textContent = item.width && item.height ? `${item.width}×${item.height}` : '—';

    const size = document.createElement('span');
    size.className = 'a-row-size';
    size.textContent = API.fmtSize(item.size);

    const date = document.createElement('span');
    date.className = 'a-row-date';
    date.textContent = API.fmtDate(item.createdAt);

    const actions = document.createElement('div');
    actions.className = 'a-row-actions';
    actions.append(
      makeAct('copy', '复制链接', () => copyLink(item.url)),
      makeAct('zoomIn', '查看大图', () => window.Lightbox && Lightbox.open(items, items.indexOf(item))),
      makeAct('trash', '删除这张照片', () => removeOne(item), true)
    );

    el.append(makeCheck(item, el), thumb, id, sel, tags, dim, size, date, actions);
    return { el, img };
  }

  function render(list) {
    const box = container();
    if (!box) return;
    list.forEach((item, i) => {
      const index = items.length + i;
      const built = state.mode === 'grid' ? buildCard(item, index) : buildRow(item);
      box.appendChild(built.el);
      imgObserver.observe(built.img);
    });
  }

  async function loadPage() {
    const myGen = gen;
    loading = true;
    try {
      const data = await API.request(query());
      if (myGen !== gen) return;
      render(data.items);
      items = items.concat(data.items);
      cursor = data.nextCursor;
      done = !data.nextCursor;
      updateSub(data.total);
      syncSelbar();
      if (done && items.length === 0) {
        listEl.classList.remove('is-table');
        listEl.innerHTML = `<div class="admin-empty">${Icon.icon('image')}<p>${state.category || state.type || state.q ? '这个筛选条件下没有照片' : '还没有上传任何照片'}</p></div>`;
      }
      if (done && items.length) {
        sentinel.innerHTML = `<p class="end-note">已加载全部 ${items.length} 张</p>`;
      }
    } catch (err) {
      if (myGen !== gen) return;
      Toast.error(err.message);
    } finally {
      if (myGen === gen) loading = false;
    }
  }

  function loadNext() {
    if (loading || done) return;
    loading = true;
    loadPage();
  }

  function reset() {
    gen++;
    items = [];
    cursor = null;
    done = false;
    loading = false;
    sentinel.textContent = '';
    ensureContainer();
    renderTabs();
    renderTypes();
    loadNext();
  }

  /* ---------- 单张操作 ---------- */

  async function saveCategory(item, el, name) {
    const prev = item.category || '';
    try {
      await API.request(`/api/images/${item.id}`, { method: 'PATCH', body: JSON.stringify({ category: name }) });
      item.category = name;
      Toast.show(name ? `已归入「${name}」` : '已移出分类');
      await loadOverview();
      renderTabs();
      renderTypes();
      renderCatList();
      refreshSelects();
      if (state.category && !cats.includes(state.category)) {
        state.category = '';
        reset();
        return;
      }
      if (state.category && name !== state.category) {
        reset();
        return;
      }
      if (state.type === 'uncat' && name) {
        reset();
        return;
      }
      updateSub();
      if (drawerId === item.id) renderDrawer(item);
    } catch (err) {
      item.category = prev;
      const sel = el && el.querySelector('.a-cat');
      if (sel) sel.value = prev;
      Toast.error(err.message);
    }
  }

  async function removeOne(item) {
    const ok = await Modal.confirm({
      title: '删除这张照片？',
      message: `将同时删除原图${item.type === 'live' ? '、实况视频' : ''}${item.ultraHd ? '、预览图' : ''}及缩略图，且无法恢复。\n大小：${API.fmtSize(item.size)}`,
      okLabel: '删除'
    });
    if (!ok) return;
    try {
      await API.request(`/api/images/${item.id}`, { method: 'DELETE' });
      dropItems([item.id]);
      Toast.show('已删除');
      if (drawerId === item.id) closeDrawer();
      await loadOverview();
      renderTabs();
      renderTypes();
      renderCatList();
      updateSub();
    } catch (err) {
      Toast.error(err.message);
    }
  }

  function dropItems(ids) {
    const set = new Set(ids);
    items = items.filter((it) => !set.has(it.id));
    ids.forEach((id) => {
      selected.delete(id);
      fresh.delete(id);
      const el = listEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (el) el.remove();
    });
    syncSelbar();
  }

  function refreshSelects() {
    const keep = selCat.value;
    catOptions(selCat, keep);
    listEl.querySelectorAll('.a-cat').forEach((sel) => {
      const it = items.find((x) => x.id === sel.closest('[data-id]').dataset.id);
      if (it) catOptions(sel, it.category || '');
    });
    const drSel = drBody.querySelector('#dr-cat');
    if (drSel && drawerId) {
      const it = items.find((x) => x.id === drawerId);
      if (it) catOptions(drSel, it.category || '');
    }
    fillUploadCats();
  }

  /* ---------- 批量 ---------- */

  function toggleSelect(id, el) {
    const on = !selected.has(id);
    if (on) selected.add(id);
    else selected.delete(id);
    if (el) {
      el.classList.toggle('is-selected', on);
      const check = el.querySelector('.a-check');
      if (check) {
        check.setAttribute('aria-pressed', on ? 'true' : 'false');
        check.innerHTML = Icon.icon(on ? 'checkSquare' : 'square', 'sm');
      }
    }
    syncSelbar();
  }

  function syncSelbar() {
    const n = selected.size;
    selN.textContent = String(n);
    selbar.hidden = n === 0 || view !== 'photos';
    selAll.textContent = n && n === items.length ? '取消全选' : '全选已加载';
    catOptions(selCat, selCat.value);
  }

  function setAllSelected(on) {
    if (on) items.forEach((it) => selected.add(it.id));
    else selected.clear();
    listEl.querySelectorAll('[data-id]').forEach((el) => {
      const id = el.dataset.id;
      const isOn = selected.has(id);
      el.classList.toggle('is-selected', isOn);
      const check = el.querySelector('.a-check');
      if (check) {
        check.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        check.innerHTML = Icon.icon(isOn ? 'checkSquare' : 'square', 'sm');
      }
    });
    syncSelbar();
  }

  async function batch(action, category) {
    const ids = [...selected];
    if (!ids.length) return;
    if (action === 'delete') {
      const ok = await Modal.confirm({
        title: `删除选中的 ${ids.length} 张照片？`,
        message: '原图、缩略图与实况视频会一并删除，且无法恢复。',
        okLabel: '全部删除'
      });
      if (!ok) return;
    }
    selMove.disabled = true;
    selDel.disabled = true;
    try {
      const res = await API.request('/api/images/batch', {
        method: 'POST',
        body: JSON.stringify(action === 'delete' ? { ids, action } : { ids, action, category })
      });
      if (action === 'delete') {
        dropItems(ids);
        Toast.show(`已删除 ${res.affected} 张`);
      } else {
        ids.forEach((id) => {
          const it = items.find((x) => x.id === id);
          if (it) it.category = category;
        });
        setAllSelected(false);
        Toast.show(category ? `已把 ${res.affected} 张移入「${category}」` : `已把 ${res.affected} 张移出分类`);
      }
      await loadOverview();
      renderTabs();
      renderTypes();
      renderCatList();
      refreshSelects();
      updateSub();
      if (action === 'category' && state.category && category !== state.category) reset();
      if (action === 'category' && state.type === 'uncat' && category) reset();
    } catch (err) {
      Toast.error(err.message);
    } finally {
      selMove.disabled = false;
      selDel.disabled = false;
    }
  }

  /* ---------- 详情侧栏 ---------- */

  function itemById(id) {
    return items.find((x) => x.id === id) || overview.recent.find((x) => x.id === id) || null;
  }

  function renderDrawer(item) {
    const links = [['原图', item.url]];
    if (item.thumbUrl) links.push(['缩略图', item.thumbUrl]);
    if (item.motionUrl) links.push(['视频', item.motionUrl]);

    drBody.innerHTML = `
      <div class="dr-preview" data-act="zoom" title="查看大图">
        <img src="${item.thumbUrl || item.url}" alt="图片 ${escapeHtml(item.id)}">
      </div>
      <div class="dr-tags">${tagsHtml(item) || `<span class="badge badge-uhd">${Icon.icon('image', 'sm')}静态照片</span>`}</div>

      <dl class="dr-fields">
        <div class="dr-field">
          <dt>文件名</dt>
          <dd class="dr-id-dd">
            <code>${escapeHtml(item.id)}</code>
            <span class="dr-id-actions">
              <button class="icon-btn" type="button" data-copy="${escapeHtml(item.id)}" aria-label="复制文件名" title="复制文件名">${Icon.icon('copy', 'sm')}</button>
              <button class="icon-btn" type="button" data-act="rename" aria-label="重命名" title="重命名">${Icon.icon('pencil', 'sm')}</button>
            </span>
          </dd>
        </div>
        <div class="dr-field">
          <dt>类型</dt>
          <dd>${item.type === 'live' ? '实况照片' : '静态照片'}${item.hdr ? ' · HDR' : ''}${item.ultraHd ? ' · 超高清' : ''}</dd>
        </div>
        <div class="dr-field">
          <dt>尺寸</dt>
          <dd>${item.width && item.height ? `${item.width} × ${item.height}` : '—'}</dd>
        </div>
        <div class="dr-field">
          <dt>体积</dt>
          <dd>${API.fmtSize(item.size)}</dd>
        </div>
        <div class="dr-field">
          <dt>上传时间</dt>
          <dd>${API.fmtDate(item.createdAt)}</dd>
        </div>
        <div class="dr-field">
          <dt>分类</dt>
          <dd>${item.category ? escapeHtml(item.category) : '<span class="dr-muted">未分类</span>'}</dd>
        </div>
        <div class="dr-field">
          <dt>扩展名</dt>
          <dd><code>${escapeHtml(item.ext || '—')}</code></dd>
        </div>
      </dl>

      <div class="dr-links">
        <p class="dr-links-title">直链（带扩展名，CDN 可按图片缓存）</p>
        ${links.map(([label, path]) => `
          <div class="dr-link">
            <span class="dr-link-label">${label}</span>
            <code class="dr-link-url" title="${escapeHtml(absUrl(path))}">${escapeHtml(absUrl(path))}</code>
            <button class="icon-btn" type="button" data-copy="${escapeHtml(absUrl(path))}" aria-label="复制${label}链接" title="复制${label}链接">${Icon.icon('copy', 'sm')}</button>
          </div>
        `).join('')}
        <div class="dr-link-btns">
          <button class="btn btn-ghost btn-sm" type="button" data-act="md">${Icon.icon('code', 'sm')} 复制 Markdown</button>
          <button class="btn btn-ghost btn-sm" type="button" data-act="html">${Icon.icon('code', 'sm')} 复制 HTML</button>
        </div>
      </div>

      <div class="dr-actions">
        <a class="btn btn-ghost btn-sm" href="${item.url}" target="_blank" rel="noopener">${Icon.icon('external', 'sm')} 打开原图</a>
        <a class="btn btn-ghost btn-sm" href="${item.url}" download>${Icon.icon('download', 'sm')} 下载</a>
        <button class="btn btn-danger btn-sm" type="button" data-act="del">${Icon.icon('trash', 'sm')} 删除</button>
      </div>
    `;
  }

  /** 详情侧栏里的重命名：只改公开文件名，磁盘文件不动 */
  function startRenameInDrawer(item) {
    const dd = drBody.querySelector('.dr-id-dd');
    if (!dd || dd.querySelector('input')) return;
    const original = item.id;
    dd.innerHTML = `
      <input class="input dr-rename" type="text" maxlength="60" value="${escapeHtml(original)}" aria-label="新的文件名">
      <button class="btn btn-primary btn-sm" type="button" data-act="rename-save">保存</button>
      <button class="btn btn-ghost btn-sm" type="button" data-act="rename-cancel">取消</button>
    `;
    const input = dd.querySelector('input');
    input.focus();
    input.select();
  }

  async function saveRename(item, nextName) {
    const original = item.id;
    try {
      const res = await API.request(`/api/images/${encodeURIComponent(original)}/rename`, {
        method: 'POST',
        body: JSON.stringify({ name: nextName })
      });
      const next = res.item;
      if (selected.has(original)) { selected.delete(original); selected.add(next.id); }
      if (fresh.has(original)) { fresh.delete(original); fresh.add(next.id); }
      item.id = next.id;
      item.url = next.url;
      item.thumbUrl = next.thumbUrl;
      item.motionUrl = next.motionUrl;
      item.ext = next.ext;
      const el = listEl.querySelector(`[data-id="${CSS.escape(original)}"]`);
      if (el) {
        el.dataset.id = next.id;
        const idEl = el.querySelector('.a-id, .a-row-id');
        if (idEl) idEl.textContent = next.id;
        const img = el.querySelector('img');
        if (img && next.thumbUrl) {
          img.dataset.src = next.thumbUrl;
          img.dataset.fallback = next.url;
          img.src = next.thumbUrl;
        }
      }
      const recent = overview.recent.find((x) => x.id === original);
      if (recent) Object.assign(recent, fresh);
      drawerId = next.id;
      renderDrawer(item);
      Toast.show(`已重命名为「${next.id}」`);
    } catch (err) {
      Toast.error(err.message);
      renderDrawer(item);
    }
  }

  function openDrawer(id) {
    const item = itemById(id);
    if (!item) return;
    drawerId = id;
    renderDrawer(item);
    drOverlay.hidden = false;
    drOverlay.classList.remove('closing');
    if (window.Glass) Glass.enhance(drOverlay);
  }

  function closeDrawer() {
    if (drOverlay.hidden) return;
    drawerId = null;
    drOverlay.classList.add('closing');
    setTimeout(() => {
      drOverlay.hidden = true;
      drOverlay.classList.remove('closing');
    }, 200);
  }

  drBody.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy, '已复制');
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const item = itemById(drawerId);
    if (!item) return;
    const kind = act.dataset.act;
    if (kind === 'rename') {
      startRenameInDrawer(item);
      return;
    }
    if (kind === 'rename-cancel') {
      renderDrawer(item);
      return;
    }
    if (kind === 'rename-save') {
      const input = drBody.querySelector('.dr-rename');
      const value = input ? input.value.trim() : '';
      if (!value) return;
      saveRename(item, value);
      return;
    }
    if (kind === 'zoom') {
      const list = items.length ? items : overview.recent;
      const i = list.findIndex((x) => x.id === item.id);
      if (window.Lightbox && i >= 0) Lightbox.open(list, i);
    } else if (kind === 'md') {
      copyText(`![${item.id}](${absUrl(item.url)})`, 'Markdown 已复制');
    } else if (kind === 'html') {
      copyText(`<img src="${absUrl(item.url)}" alt="${item.id}">`, 'HTML 已复制');
    } else if (kind === 'del') {
      removeOne(item);
    }
  });

  /* ---------- 分类管理视图 ---------- */

  function renderCatList() {
    const list = $('cat-list');
    const rows = [...overview.categories].sort((a, b) => b.count - a.count);
    $('cat-sub').textContent = `${rows.length} 个分类 · 库内共 ${overview.total} 张 · ${API.fmtSize(overview.bytes)}`;
    list.textContent = '';
    if (!rows.length) {
      list.innerHTML = '<li class="cat-empty">还没有分类，先添加一个吧</li>';
      return;
    }
    const maxBytes = Math.max(1, ...rows.map((r) => r.bytes || 0));
    rows.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = 'cat-item';
      li.style.animationDelay = Math.min(i * 30, 240) + 'ms';
      li.innerHTML = `
        <span class="cat-item-name">${escapeHtml(c.name)}${c.orphan ? '<small>未登记</small>' : ''}</span>
        <span class="cat-item-bar"><span data-w="${Math.round(((c.bytes || 0) / maxBytes) * 100)}"></span></span>
        <span class="cat-item-meta">${c.count} 张 · ${API.fmtSize(c.bytes || 0)}</span>
        <span class="cat-item-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-act="view">查看</button>
          <button class="btn btn-ghost btn-sm" type="button" data-act="rename">重命名</button>
          <button class="btn btn-ghost btn-sm" type="button" data-act="del">删除</button>
        </span>
      `;
      li.querySelector('[data-act="view"]').addEventListener('click', () => gotoPhotos({ category: c.name }));
      li.querySelector('[data-act="rename"]').addEventListener('click', () => startRename(li, c.name));
      li.querySelector('[data-act="del"]').addEventListener('click', () => removeCategory(c.name));
      list.appendChild(li);
    });
    requestAnimationFrame(() => {
      list.querySelectorAll('.cat-item-bar span').forEach((el) => { el.style.width = el.dataset.w + '%'; });
    });
  }

  function startRename(li, name) {
    const nameEl = li.querySelector('.cat-item-name');
    const input = document.createElement('input');
    input.className = 'input cat-rename-input';
    input.value = name;
    input.maxLength = 20;
    const actions = li.querySelector('.cat-item-actions');
    const save = () => {
      const val = input.value.trim();
      if (!val || val === name) { renderCatList(); return; }
      renameCategory(name, val);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') save();
      if (e.key === 'Escape') renderCatList();
    });
    nameEl.replaceWith(input);
    actions.innerHTML = `
      <button class="btn btn-primary btn-sm" type="button" data-act="save">保存</button>
      <button class="btn btn-ghost btn-sm" type="button" data-act="cancel">取消</button>
    `;
    actions.querySelector('[data-act="save"]').addEventListener('click', save);
    actions.querySelector('[data-act="cancel"]').addEventListener('click', renderCatList);
    input.focus();
    input.select();
  }

  async function afterCategoryChange() {
    await loadOverview();
    renderTabs();
    renderTypes();
    renderCatList();
    refreshSelects();
    if (state.category && !cats.includes(state.category)) {
      state.category = '';
      reset();
    }
  }

  async function addCategory() {
    const input = $('cat-name');
    const name = input.value.trim();
    if (!name) return;
    try {
      await API.request('/api/categories', { method: 'POST', body: JSON.stringify({ name }) });
      input.value = '';
      Toast.show(`已添加「${name}」`);
      await afterCategoryChange();
    } catch (err) {
      Toast.error(err.message);
    }
  }

  async function renameCategory(oldName, newName) {
    try {
      await API.request(`/api/categories/${encodeURIComponent(oldName)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: newName })
      });
      if (state.category === oldName) state.category = newName;
      Toast.show('已重命名');
      await afterCategoryChange();
    } catch (err) {
      Toast.error(err.message);
      renderCatList();
    }
  }

  async function removeCategory(name) {
    const ok = await Modal.confirm({
      title: '删除分类？',
      message: `「${name}」下的照片将变为未分类，照片本身不会被删除。`,
      okLabel: '删除'
    });
    if (!ok) return;
    try {
      await API.request(`/api/categories/${encodeURIComponent(name)}`, { method: 'DELETE' });
      Toast.show('已删除分类');
      await afterCategoryChange();
    } catch (err) {
      Toast.error(err.message);
    }
  }

  /* ---------- 上传视图 ---------- */

  function fillUploadCats() {
    const sel = $('adm-category');
    if (!sel) return;
    const keep = sel.value;
    sel.textContent = '';
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '未分类';
    sel.appendChild(blank);
    cats.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
    sel.value = cats.includes(keep) ? keep : '';
  }

  /* 同时上传的组数；后台设置里改，这里只做缓存 */
  let uploadConcurrency = 2;

  function initUpload() {
    fillUploadCats();

    const doneBox = $('adm-upload-done');
    if (doneBox) doneBox.hidden = true;

    Uploader.mount({
      dropzone: $('adm-dropzone'),
      input: $('adm-file-input'),
      queue: $('adm-queue'),
      categorySelect: $('adm-category'),
      getConcurrency: () => uploadConcurrency,
      onDone: (records) => {
        records.forEach((r) => fresh.add(r.id));
        Toast.show(`已上传 ${records.length} 张，新照片已在图片管理里标出`);
        if (doneBox) {
          doneBox.hidden = false;
          doneBox.querySelector('.upload-done-text').textContent =
            `已上传 ${records.length} 张 · 可以直接复制链接，或去图片管理继续整理`;
        }
      }
    });

    const gotoBtn = $('adm-upload-goto');
    if (gotoBtn) {
      gotoBtn.addEventListener('click', () => {
        state.category = '';
        state.type = '';
        state.q = '';
        if (qInput) qInput.value = '';
        gotoPhotos({});
      });
    }

    /* 上传页可能先于安全页打开，这里先取一次并发设置 */
    API.request('/api/admin/security')
      .then((info) => { uploadConcurrency = Number(info.upload.concurrency) || 2; })
      .catch(() => {});
  }

  function renderUploadConfig(upload) {
    const sel = $('up-concurrency');
    if (!sel || !upload) return;
    uploadConcurrency = Number(upload.concurrency) || 2;
    const opts = upload.concurrencyOptions || [1, 2, 3, 4];
    sel.innerHTML = opts.map((n) => `<option value="${n}">${n} 组</option>`).join('');
    sel.value = String(uploadConcurrency);
  }

  /* ---------- 排序 / 视图切换 ---------- */

  function syncSort() {
    if (!sortBox) return;
    let thumb = sortBox.querySelector('.sort-thumb');
    const active = sortBox.querySelector('button.active');
    if (!active) return;
    if (!thumb) {
      thumb = document.createElement('span');
      thumb.className = 'sort-thumb';
      sortBox.insertBefore(thumb, sortBox.firstChild);
      thumb.style.transition = 'none';
      thumb.style.transform = `translateX(${active.offsetLeft}px)`;
      thumb.style.width = active.offsetWidth + 'px';
      requestAnimationFrame(() => { thumb.style.transition = ''; });
      return;
    }
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    thumb.style.width = active.offsetWidth + 'px';
  }

  function syncMode() {
    if (!modeBox) return;
    let thumb = modeBox.querySelector('.mode-thumb');
    const active = modeBox.querySelector('button.active');
    if (!active) return;
    if (!thumb) {
      thumb = document.createElement('span');
      thumb.className = 'mode-thumb';
      modeBox.insertBefore(thumb, modeBox.firstChild);
      thumb.style.transition = 'none';
      thumb.style.transform = `translateX(${active.offsetLeft}px)`;
      thumb.style.width = active.offsetWidth + 'px';
      requestAnimationFrame(() => { thumb.style.transition = ''; });
      return;
    }
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    thumb.style.width = active.offsetWidth + 'px';
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    modeBox.querySelectorAll('[data-mode]').forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    syncMode();
    /* 两种视图的 DOM 结构不同，按当前已加载的数据重画一次；
       游标与加载状态保持不变，避免重复请求 */
    const snapshot = items.slice();
    ensureContainer();
    render(snapshot);
    if (done && items.length) {
      sentinel.innerHTML = `<p class="end-note">已加载全部 ${items.length} 张</p>`;
    }
    syncSelbar();
  }

  /* ---------- 安全管理 ---------- */

  let capState = { enabled: false, type: 'image', siteKey: '', hasSecret: false, ready: true };
  let daysOptions = [];

  function secList(el, rows) {
    el.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  }

  function timeText(ts) {
    return ts ? API.fmtDate(ts) : '从未';
  }

  function clockText(ts) {
    const d = new Date(ts);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  }

  function renderSession(info) {
    secList($('sec-session'), [
      ['用户名', escapeHtml(info.username)],
      ['当前有效期', `${info.session.maxAgeDays} 天`],
      ['Cookie Secure', info.session.cookieSecure ? '已开启' : '关闭（HTTP 环境）'],
      ['上次更换密钥', timeText(info.session.rotatedAt)],
      ['密码更新时间', timeText(info.passwordUpdatedAt)],
      ['设置持久化', info.persisted ? '已启用（会写回配置文件）' : '未启用（配置文件不可写）']
    ]);

    const sel = $('sec-days');
    daysOptions = info.session.options || [7];
    sel.innerHTML = daysOptions
      .map((d) => `<option value="${d}"${d === info.session.maxAgeDays ? ' selected' : ''}>${d} 天</option>`)
      .join('');
  }

  function renderCaptcha(info) {
    capState = { ...capState, ...info.captcha };
    $('cap-enabled').checked = !!info.captcha.enabled;

    $('cap-types').querySelectorAll('[data-cap-type]').forEach((b) => {
      const on = b.dataset.capType === info.captcha.type;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    $('cap-turnstile').hidden = info.captcha.type !== 'turnstile';
    $('cap-site-key').value = info.captcha.siteKey || '';
    $('cap-secret').value = '';
    $('cap-secret').placeholder = info.captcha.hasSecret ? '已保存，留空则不修改' : '填写 Secret Key';

    const hint = $('cap-hint');
    if (!info.captcha.enabled) hint.textContent = '未开启：登录只校验用户名与密码';
    else if (info.captcha.type === 'image') hint.textContent = '已开启 · 图形验证码（服务端生成，离线可用）';
    else if (info.captcha.ready) hint.textContent = '已开启 · Cloudflare Turnstile';
    else hint.textContent = 'Turnstile 密钥不完整，验证暂未生效';

    hint.classList.toggle('is-warn', info.captcha.enabled && !info.captcha.ready);
  }

  function fmtSpan(ms) {
    if (!ms) return '永久';
    const sec = Math.round(ms / 1000);
    if (sec < 60) return `${sec} 秒`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min} 分钟`;
    const hour = Math.round(min / 60);
    if (hour < 24) return `${hour} 小时`;
    return `${Math.round(hour / 24)} 天`;
  }

  function fillSelect(el, values, current, label) {
    el.innerHTML = values
      .map((v) => `<option value="${v}"${Number(v) === Number(current) ? ' selected' : ''}>${label(v)}</option>`)
      .join('');
  }

  /** 保存结果提示：写不进配置文件时必须说清楚，否则重启就回滚了 */
  function saveHint(res, okText) {
    if (res.persisted) return Toast.show(okText);
    Toast.error(`${okText}，但没能写回配置文件（${res.persistError || '未知原因'}），重启后会恢复原设置`);
  }

  function renderGuard(rl) {
    const options = rl.options || { windows: [rl.windowMs], maxes: [rl.max], bans: [rl.banMs] };
    fillSelect($('rl-window'), options.windows, rl.windowMs, (v) => fmtSpan(v));
    fillSelect($('rl-max'), options.maxes, rl.max, (v) => `${v} 次`);
    fillSelect($('rl-ban'), options.bans, rl.banMs, (v) => (Number(v) === 0 ? '永久封禁' : fmtSpan(v)));

    $('rl-note').textContent = (rl.banMs === 0
      ? `${fmtSpan(rl.windowMs)}内失败 ${rl.max} 次后，该 IP 会被永久封禁，需要在下方手动解除。`
      : `${fmtSpan(rl.windowMs)}内失败 ${rl.max} 次后，该 IP 会被封禁 ${fmtSpan(rl.banMs)}，到期自动解除。`)
      + '登录页会在每次失败时提示还剩几次，触发封禁后直接显示解锁倒计时。';

    renderBans(rl.bans || []);

    const blocked = rl.blocked || [];
    $('sec-blocked').innerHTML = blocked.length
      ? blocked.map((b) => `
        <div class="sec-blocked-row">
          <code>${escapeHtml(b.ip)}</code>
          <span>失败 ${b.count} 次</span>
          <span>${fmtSpan(Math.max(0, b.resetInSec) * 1000)}后窗口重置</span>
        </div>
      `).join('')
      : '<p class="sec-empty">当前窗口内没有失败记录</p>';
  }

  function renderBans(list) {
    const box = $('ban-list');
    $('ban-count').textContent = String(list.length);
    $('ban-clear').disabled = !list.length;

    if (!list.length) {
      box.innerHTML = '<p class="sec-empty">当前没有被封禁的 IP</p>';
      return;
    }

    box.innerHTML = `
      <div class="ban-head">
        <span>IP</span><span>状态</span><span>失败</span><span>封禁时间</span><span>期间尝试</span><span></span>
      </div>
      ${list.map((b) => {
        const forever = !b.until;
        const left = forever ? 0 : Math.max(0, b.until - Date.now());
        return `
        <div class="ban-row">
          <div class="ban-ip-cell">
            <code class="ban-ip">${escapeHtml(b.ip)}</code>
            ${b.region ? `<small class="ban-region">${escapeHtml(b.region)}</small>` : ''}
          </div>
          <span class="ban-state ${forever ? 'is-perm' : ''}">${forever ? '永久' : `剩 ${fmtSpan(left)}`}</span>
          <span class="ban-num ban-fails">${b.failures} 次</span>
          <span class="ban-time">${clockText(b.bannedAt)}</span>
          <span class="ban-num ban-hits">${b.hits || 0} 次</span>
          <button class="btn btn-ghost btn-xs" type="button" data-unban="${escapeHtml(b.ip)}">解除</button>
        </div>`;
      }).join('')}
    `;
  }

  async function saveRateLimit() {
    const btn = $('rl-save');
    btn.disabled = true;
    try {
      const res = await API.request('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({
          loginRateLimit: {
            windowMs: Number($('rl-window').value),
            max: Number($('rl-max').value),
            banMs: Number($('rl-ban').value)
          }
        })
      });
      saveHint(res, '登录防护规则已保存');
      await loadSecurity();
    } catch (err) {
      Toast.error(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function unbanIp(ip) {
    try {
      await API.request('/api/admin/bans/unban', { method: 'POST', body: JSON.stringify({ ip }) });
      Toast.show(`已解除 ${ip} 的封禁`);
      await loadSecurity();
    } catch (err) {
      Toast.error(err.message);
    }
  }

  async function clearBans() {
    const ok = await Modal.confirm({
      title: '解除全部封禁？',
      message: '所有 IP 立刻恢复登录尝试；已经被拦下的攻击可能马上重试。',
      okLabel: '全部解除'
    });
    if (!ok) return;
    try {
      const res = await API.request('/api/admin/bans/clear', { method: 'POST' });
      Toast.show(`已解除 ${res.removed} 条封禁`);
      await loadSecurity();
    } catch (err) {
      Toast.error(err.message);
    }
  }

  function renderLogs(rows) {
    const el = $('sec-logs');
    if (!rows || !rows.length) {
      el.innerHTML = '<p class="sec-empty">还没有登录记录</p>';
      return;
    }
    el.innerHTML = `
      <div class="sec-log-head">
        <span>时间</span><span>结果</span><span>IP</span><span>地区</span><span>设备</span><span>说明</span>
      </div>
      ${rows.map((l) => `
        <div class="sec-log-row">
          <span class="sec-log-time">${clockText(l.at)}</span>
          <span class="sec-log-ok ${l.ok ? 'is-ok' : 'is-fail'}">${l.ok ? '成功' : '失败'}</span>
          <code class="sec-log-ip">${escapeHtml(l.ip)}</code>
          <span class="sec-log-region">${escapeHtml(l.region || '—')}</span>
          <span class="sec-log-dev">${escapeHtml(l.device || '—')}</span>
          <span class="sec-log-why">${escapeHtml(l.reason || '—')}</span>
        </div>
      `).join('')}
    `;
  }

  /** 反代到应用这一段到底看到了什么：IP 不对时直接在这里给线索 */
  function renderNet(net) {
    const el = $('sec-net');
    if (!el) return;
    if (!net) {
      el.textContent = '';
      el.className = 'sec-net';
      return;
    }
    const fwd = String(net.forwardedFor || '').trim();
    const ip = escapeHtml(net.ip || '未知');

    if (!fwd) {
      el.className = 'sec-net is-warn';
      el.innerHTML = `应用收到的来源是 <code>${ip}</code>，但请求里没有 <code>X-Forwarded-For</code>：反向代理没把真实 IP 传过来，登录日志和 IP 封禁都会按这个地址算。检查网站配置里是否有 <code>proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;</code>，改完记得重启应用（配置只在启动时读取）。`;
      return;
    }
    if (!net.trustProxy) {
      el.className = 'sec-net is-warn';
      el.innerHTML = `反向代理已经传了 <code>X-Forwarded-For: ${escapeHtml(fwd)}</code>，但应用没信任它（<code>security.trustProxy</code> 未开启），所以仍按 <code>${ip}</code> 记录。把它设成 <code>1</code> 并重启。`;
      return;
    }
    el.className = 'sec-net';
    el.innerHTML = `当前连接识别为 <code>${ip}</code>${net.realIp ? ` · X-Real-IP <code>${escapeHtml(net.realIp)}</code>` : ''}${net.forwardedProto ? ` · 协议 <code>${escapeHtml(net.forwardedProto)}</code>` : ''}`;
  }

  function renderGeo(geo) {
    const box = $('geo-enabled');
    if (box && geo) box.checked = !!geo.enabled;
  }

  /* 地区是异步查的：这次没拿到就过一会儿再拉一次，最多 4 次 */
  let geoRetryTimer = null;
  let geoRetryCount = 0;
  function scheduleGeoRefresh(geo) {
    if (!geo) return;
    if (!geo.pending) {
      geoRetryCount = 0;
      return;
    }
    if (geoRetryCount >= 4) return;
    geoRetryCount += 1;
    clearTimeout(geoRetryTimer);
    geoRetryTimer = setTimeout(loadSecurity, 1200);
  }

  async function loadSecurity() {
    try {
      const info = await API.request('/api/admin/security');
      const mins = Math.round(info.rateLimit.windowMs / 60000);
      $('sec-sub').textContent = `账号 ${info.username} · 会话 ${info.session.maxAgeDays} 天 · 登录失败 ${info.rateLimit.max} 次/${mins} 分钟后锁定`;

      renderSession(info);
      renderCaptcha(info);
      renderUploadConfig(info.upload);

      renderGuard(info.rateLimit);
      renderNet(info.network);
      renderGeo(info.geo);
      scheduleGeoRefresh(info.geo);
      renderLogs(info.rateLimit.logs);

      const exts = info.upload.allowedExtensions.map((e) => `<code class="sec-chip">${escapeHtml(e)}</code>`).join('');
      secList($('sec-upload'), [
        ['单文件上限', `${info.upload.maxFileSizeMB} MB`],
        ['单次文件数', `${info.upload.maxFiles} 个`],
        ['存储方式', escapeHtml(info.storage.type)],
        ['允许的类型', exts]
      ]);
    } catch (err) {
      Toast.error(err.message);
    }
  }

  async function saveDays() {
    const btn = $('sec-days-save');
    const days = Number($('sec-days').value);
    btn.disabled = true;
    try {
      const res = await API.request('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ sessionMaxAgeDays: days })
      });
      saveHint(res, `有效期已设为 ${days} 天`);
      await loadSecurity();
    } catch (err) {
      Toast.error(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function saveCaptcha() {
    const btn = $('cap-save');
    const payload = {
      enabled: $('cap-enabled').checked,
      type: capState.type,
      turnstileSiteKey: $('cap-site-key').value.trim()
    };
    const secret = $('cap-secret').value.trim();
    if (secret) payload.turnstileSecret = secret;

    if (payload.enabled && payload.type === 'turnstile' && !payload.turnstileSiteKey) {
      Toast.error('请先填写 Turnstile 的 Site Key');
      return;
    }
    if (payload.enabled && payload.type === 'turnstile' && !secret && !capState.hasSecret) {
      Toast.error('请先填写 Turnstile 的 Secret Key');
      return;
    }

    btn.disabled = true;
    try {
      const res = await API.request('/api/admin/settings', {
        method: 'POST',
        body: JSON.stringify({ captcha: payload })
      });
      const label = payload.type === 'turnstile' ? 'Cloudflare Turnstile' : '图形验证码';
      saveHint(res, payload.enabled ? `已开启人机验证：${label}` : '已关闭人机验证');
      await loadSecurity();
    } catch (err) {
      Toast.error(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function submitPassword() {
    const btn = $('sec-pw-btn');
    const current = $('sec-current').value;
    const next = $('sec-next').value;
    const confirm = $('sec-confirm').value;
    if (!current || !next) { Toast.error('请填写当前密码与新密码'); return; }
    if (next.length < 8) { Toast.error('新密码至少 8 位'); return; }
    if (next !== confirm) { Toast.error('两次输入的新密码不一致'); return; }

    const ok = await Modal.confirm({
      title: '保存新密码？',
      message: '保存后所有设备（包括当前这台）都会退出，需要用新密码重新登录。',
      okLabel: '保存并退出'
    });
    if (!ok) return;

    btn.disabled = true;
    try {
      await API.request('/api/admin/password', {
        method: 'POST',
        body: JSON.stringify({ current, next })
      });
      Toast.show('密码已更新，正在退出所有设备…');
      setTimeout(() => { location.href = '/login.html'; }, 900);
    } catch (err) {
      Toast.error(err.message);
      btn.disabled = false;
    }
  }

  async function revokeSessions() {
    const ok = await Modal.confirm({
      title: '让所有设备退出登录？',
      message: '会立刻更换会话密钥，包括当前这台设备在内的所有登录都会失效，需要用密码重新登录。',
      okLabel: '全部退出'
    });
    if (!ok) return;
    try {
      await API.request('/api/admin/session/revoke', { method: 'POST' });
      Toast.show('已退出所有设备，正在跳转到登录页…');
      setTimeout(() => { location.href = '/login.html'; }, 900);
    } catch (err) {
      Toast.error(err.message);
    }
  }

  /* ---------- 路由 ---------- */

  function gotoPhotos(opts) {
    if (opts && typeof opts.category === 'string') state.category = opts.category;
    if (opts && typeof opts.type === 'string') state.type = opts.type;
    state.q = '';
    if (qInput) qInput.value = '';
    if (location.hash !== '#/photos') location.hash = '#/photos';
    else applyHash();
    reset();
  }

  function setView(name) {
    view = name;
    document.querySelectorAll('.adm-view').forEach((el) => { el.hidden = el.dataset.view !== name; });
    document.querySelectorAll('.adm-link[data-view]').forEach((a) => {
      a.classList.toggle('is-active', a.dataset.view === name);
      if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    syncSelbar();
    if (name !== 'photos') closeDrawer();
    if (name === 'overview') renderOverview();
    if (name === 'categories') renderCatList();
    if (name === 'security') loadSecurity();
    if (name === 'photos') {
      requestAnimationFrame(() => {
        placeIndicator(tabsEl, '.a-tab.is-active', 'a-tab-glider');
        placeIndicator(typesEl, '.a-type.is-active', 'admin-type-thumb');
        syncTabsOverflow();
        syncSort();
        syncMode();
      });
      if (!items.length && !loading && !done) loadNext();
    }
  }

  function applyHash() {
    const raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    setView(VIEWS.includes(raw) ? raw : 'overview');
  }

  /* ---------- 启动 ---------- */

  async function init() {
    Header.render('manage');
    const me = await API.request('/api/auth/me').catch(() => ({ authed: false }));
    if (!me.authed) {
      Toast.error('请先登录');
      location.href = '/login.html';
      return;
    }

    /* 菜单与按钮图标 */
    document.querySelectorAll('.adm-link[data-icon]').forEach((a) => {
      a.insertAdjacentHTML('afterbegin', Icon.icon(a.dataset.icon, 'sm'));
    });
    $('admin-search-icon').innerHTML = Icon.icon('search', 'sm');
    selClear.innerHTML = Icon.icon('x', 'sm');
    $('dr-close').innerHTML = Icon.icon('x', 'sm');
    modeBox.querySelectorAll('[data-mode]').forEach((b) => {
      b.innerHTML = Icon.icon(b.dataset.mode === 'grid' ? 'grid' : 'list', 'sm');
    });

    await loadOverview();
    renderTabs();
    renderTypes();
    updateSub();
    initUpload();

    /* 概览：统计卡 / 分类条 / 最近上传 */
    $('ov-stats').addEventListener('click', (e) => {
      const card = e.target.closest('.ov-stat');
      if (card) gotoPhotos({ category: '', type: card.dataset.type });
    });
    $('ov-cats').addEventListener('click', (e) => {
      const row = e.target.closest('.ov-bar-row');
      if (row) gotoPhotos({ category: row.dataset.cat, type: row.dataset.type });
    });
    $('ov-recent').addEventListener('click', (e) => {
      const t = e.target.closest('.ov-thumb');
      if (t && window.Lightbox) Lightbox.open(overview.recent, Number(t.dataset.i));
    });

    /* 图片管理 */
    sortBox.querySelectorAll('[data-sort]').forEach((b) => {
      b.addEventListener('click', () => {
        if (state.sort === b.dataset.sort) return;
        state.sort = b.dataset.sort;
        sortBox.querySelectorAll('[data-sort]').forEach((x) => {
          const on = x.dataset.sort === state.sort;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        syncSort();
        reset();
      });
    });
    syncSort();

    modeBox.querySelectorAll('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => setMode(b.dataset.mode));
    });
    syncMode();

    let timer = 0;
    qInput.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const v = qInput.value.trim();
        if (v === state.q) return;
        state.q = v;
        reset();
      }, 320);
    });

    tabsEl.addEventListener('scroll', syncTabsOverflow, { passive: true });
    window.addEventListener('resize', () => {
      syncTabsOverflow();
      syncSort();
      syncMode();
      placeIndicator(tabsEl, '.a-tab.is-active', 'a-tab-glider');
      placeIndicator(typesEl, '.a-type.is-active', 'admin-type-thumb');
    });

    selAll.addEventListener('click', () => setAllSelected(selected.size === items.length));
    selMove.addEventListener('click', () => batch('category', selCat.value));
    selDel.addEventListener('click', () => batch('delete'));
    selClear.addEventListener('click', () => setAllSelected(false));

    /* 详情侧栏 */
    $('dr-close').addEventListener('click', closeDrawer);
    drOverlay.addEventListener('click', (e) => { if (e.target === drOverlay) closeDrawer(); });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !drOverlay.hidden) closeDrawer();
    });

    /* 安全管理 */
    $('sec-pw-form').addEventListener('submit', (e) => { e.preventDefault(); submitPassword(); });
    $('sec-revoke').addEventListener('click', revokeSessions);
    $('sec-refresh').addEventListener('click', loadSecurity);
    $('sec-days-save').addEventListener('click', saveDays);
    $('rl-save').addEventListener('click', saveRateLimit);
    $('ban-clear').addEventListener('click', clearBans);
    $('ban-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-unban]');
      if (btn) unbanIp(btn.dataset.unban);
    });
    $('geo-enabled').addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      e.target.disabled = true;
      try {
        const res = await API.request('/api/admin/settings', {
          method: 'POST',
          body: JSON.stringify({ geoLookup: { enabled } })
        });
        saveHint(res, enabled ? '已开启登录地区识别' : '已关闭登录地区识别');
        await loadSecurity();
      } catch (err) {
        e.target.checked = !enabled;
        Toast.error(err.message);
      } finally {
        e.target.disabled = false;
      }
    });
    $('up-save').addEventListener('click', async () => {
      const n = Number($('up-concurrency').value);
      const btn = $('up-save');
      btn.disabled = true;
      try {
        const res = await API.request('/api/admin/settings', {
          method: 'POST',
          body: JSON.stringify({ uploadConcurrency: n })
        });
        uploadConcurrency = n;
        saveHint(res, `同时上传已设为 ${n} 组`);
        await loadSecurity();
      } catch (err) {
        Toast.error(err.message);
      } finally {
        btn.disabled = false;
      }
    });
    $('cap-save').addEventListener('click', saveCaptcha);
    $('cap-types').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cap-type]');
      if (!btn) return;
      capState.type = btn.dataset.capType;
      $('cap-types').querySelectorAll('[data-cap-type]').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      $('cap-turnstile').hidden = capState.type !== 'turnstile';
    });

    /* 分类管理 */
    $('cat-add').addEventListener('click', addCategory);
    $('cat-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') addCategory(); });

    window.addEventListener('hashchange', applyHash);
    sentinelObserver.observe(sentinel);
    applyHash();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
