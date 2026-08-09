(function () {
  const grid = document.getElementById('manage-grid');
  const countEl = document.getElementById('manage-count');
  const sentinel = document.getElementById('manage-sentinel');
  const catBtn = document.getElementById('manage-cats');
  const PAGE = 50;

  let cursor = null;
  let done = false;
  let loading = false;
  let cats = [];

  const observer = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !done) loadNext();
  }, { rootMargin: '400px 0px' });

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
        const fb = img.dataset.fallback;
        if (fb && img.getAttribute('src') !== fb) {
          img.dataset.fallback = '';
          img.src = fb;
        } else {
          img.classList.add('loaded');
        }
      }, { once: true });
    }
  }, { rootMargin: '150px 0px' });

  function badge(type, hdr, ultraHd) {
    let b = '';
    if (type === 'live') b += `<span class="badge badge-live">${Icon.icon('film', 'sm')}实况</span>`;
    if (hdr) b += `<span class="badge badge-hdr">${Icon.icon('imageHdr', 'sm')}HDR</span>`;
    if (ultraHd) b += `<span class="badge badge-uhd">${Icon.icon('fileImage', 'sm')}超高清</span>`;
    return b;
  }

  function render(items) {
    let i = 0;
    for (const item of items) {
      const el = document.createElement('div');
      el.className = 'manage-item';
      el.style.animationDelay = Math.min(i++ * 30, 420) + 'ms';
      el.dataset.id = item.id;

      const img = document.createElement('img');
      img.className = 'manage-media lazy';
      img.decoding = 'async';
      img.alt = `图片 ${item.id}`;
      img.dataset.src = item.thumbUrl || item.url;
      img.dataset.fallback = item.url;

      const badges = document.createElement('div');
      badges.className = 'manage-badges';
      badges.innerHTML = badge(item.type, item.hdr, item.ultraHd);

      const del = document.createElement('button');
      del.className = 'manage-del';
      del.setAttribute('aria-label', '删除这张照片');
      del.title = '删除';
      del.innerHTML = Icon.icon('trash', 'sm');
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        removeItem(item, el);
      });

      const info = document.createElement('div');
      info.className = 'manage-info';

      const catSel = document.createElement('select');
      catSel.className = 'manage-cat';
      catSel.setAttribute('aria-label', '修改分类');
      fillCatSelect(catSel, item.category || '');
      catSel.addEventListener('change', () => saveCategory(item, el, catSel.value));

      const size = Object.assign(document.createElement('span'), { className: 'manage-size', textContent: API.fmtSize(item.size) });
      const open = document.createElement('a');
      open.className = 'manage-open';
      open.href = item.url;
      open.target = '_blank';
      open.rel = 'noopener';
      open.title = '打开原图';
      open.innerHTML = Icon.icon('external', 'sm') + ' 打开';
      info.append(catSel, size, open);

      el.append(img, badges, del, info);
      grid.appendChild(el);
      imgObserver.observe(img);
    }
  }

  function fillCatSelect(sel, value) {
    sel.innerHTML = '';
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
    sel.value = value;
  }

  async function saveCategory(item, el, name) {
    const prev = item.category || '';
    item.category = name;
    try {
      await API.request(`/api/images/${item.id}`, { method: 'PATCH', body: JSON.stringify({ category: name }) });
      Toast.show(name ? `已归入「${name}」` : '已移出分类');
    } catch (err) {
      item.category = prev;
      const sel = el.querySelector('.manage-cat');
      if (sel) sel.value = prev;
      Toast.error(err.message);
    }
  }

  async function loadCats() {
    try {
      const data = await API.request('/api/categories');
      cats = Array.isArray(data.categories) ? data.categories : [];
    } catch {}
  }

  function refreshCatSelects() {
    grid.querySelectorAll('.manage-cat').forEach((sel) => {
      const v = sel.value;
      fillCatSelect(sel, v);
    });
  }

  async function openCatManager() {
    await loadCats();
    const overlay = document.createElement('div');
    overlay.className = 'catmgr-overlay';
    overlay.innerHTML = `
      <div class="catmgr" role="dialog" aria-modal="true" aria-label="分类管理">
        <div class="catmgr-head">
          <h3>分类管理</h3>
          <button class="icon-btn" data-act="close" aria-label="关闭">${Icon.icon('x', 'sm')}</button>
        </div>
        <div class="catmgr-add">
          <input class="input" id="catmgr-name" placeholder="新分类名称" maxlength="20">
          <button class="btn btn-primary" id="catmgr-add" type="button">添加</button>
        </div>
        <ul class="catmgr-list" id="catmgr-list"></ul>
        <div class="catmgr-foot">
          <button class="btn btn-ghost" data-act="close" type="button">完成</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const lastFocus = document.activeElement;

    function close() {
      overlay.classList.add('closing');
      setTimeout(() => {
        overlay.remove();
        if (lastFocus) lastFocus.focus();
      }, 160);
    }

    function renderList() {
      const list = overlay.querySelector('#catmgr-list');
      list.innerHTML = '';
      if (!cats.length) {
        list.innerHTML = '<li class="catmgr-empty">还没有分类，先添加一个吧</li>';
        return;
      }
      cats.forEach((name) => {
        const li = document.createElement('li');
        li.className = 'catmgr-item';
        const span = document.createElement('span');
        span.className = 'catmgr-name';
        span.textContent = name;
        const rename = document.createElement('button');
        rename.className = 'btn btn-ghost btn-sm';
        rename.type = 'button';
        rename.textContent = '重命名';
        const del = document.createElement('button');
        del.className = 'btn btn-ghost btn-sm';
        del.type = 'button';
        del.textContent = '删除';
        rename.addEventListener('click', () => startRename(li, name));
        del.addEventListener('click', () => removeCategory(name));
        li.append(span, rename, del);
        list.appendChild(li);
      });
    }

    function startRename(li, name) {
      const span = li.querySelector('.catmgr-name');
      const input = document.createElement('input');
      input.className = 'input catmgr-rename-input';
      input.value = name;
      input.maxLength = 20;
      const save = () => {
        const val = input.value.trim();
        if (!val || val === name) { renderList(); return; }
        renameCategory(name, val);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') renderList();
      });
      span.replaceWith(input);
      li.querySelectorAll('.catmgr-item .btn').forEach((b) => { b.hidden = true; });
      const doneBtn = document.createElement('button');
      doneBtn.className = 'btn btn-primary btn-sm';
      doneBtn.type = 'button';
      doneBtn.textContent = '保存';
      doneBtn.addEventListener('click', save);
      li.appendChild(doneBtn);
      input.focus();
      input.select();
    }

    async function removeCategory(name) {
      const ok = await Modal.confirm({
        title: '删除分类？',
        message: `「${name}」下的照片将变为未分类。`,
        okLabel: '删除'
      });
      if (!ok) return;
      try {
        await API.request(`/api/categories/${encodeURIComponent(name)}`, { method: 'DELETE' });
        Toast.show('已删除分类');
        await loadCats();
        refreshCatSelects();
        renderList();
      } catch (err) {
        Toast.error(err.message);
      }
    }

    async function renameCategory(oldName, newName) {
      try {
        await API.request(`/api/categories/${encodeURIComponent(oldName)}`, { method: 'PATCH', body: JSON.stringify({ name: newName }) });
        Toast.show('已重命名');
        await loadCats();
        refreshCatSelects();
        renderList();
      } catch (err) {
        Toast.error(err.message);
        renderList();
      }
    }

    async function addCategory() {
      const input = overlay.querySelector('#catmgr-name');
      const name = input.value.trim();
      if (!name) return;
      try {
        await API.request('/api/categories', { method: 'POST', body: JSON.stringify({ name }) });
        input.value = '';
        await loadCats();
        refreshCatSelects();
        renderList();
      } catch (err) {
        Toast.error(err.message);
      }
    }

    overlay.querySelector('#catmgr-add').addEventListener('click', addCategory);
    overlay.querySelector('#catmgr-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') addCategory(); });
    overlay.querySelectorAll('[data-act="close"]').forEach((b) => b.addEventListener('click', close));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    renderList();
    overlay.querySelector('#catmgr-name').focus();
  }

  async function removeItem(item, el) {
    const ok = await Modal.confirm({
      title: '删除这张照片？',
      message: `将同时删除原图${item.type === 'live' ? '、实况视频' : ''}${item.ultraHd ? '、预览图' : ''}及缩略图，且无法恢复。\n大小：${API.fmtSize(item.size)}`,
      okLabel: '删除'
    });
    if (!ok) return;
    const btn = el.querySelector('.manage-del');
    btn.disabled = true;
    try {
      await API.request(`/api/images/${item.id}`, { method: 'DELETE' });
      el.remove();
      Toast.show('已删除');
      refreshCount();
    } catch (err) {
      Toast.error(err.message);
      btn.disabled = false;
    }
  }

  function refreshCount() {
    const n = grid.children.length;
    countEl.textContent = n ? `共 ${n} 张` : '';
  }

  async function loadPage() {
    loading = true;
    try {
      const data = await API.request(`/api/images?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      render(data.items);
      cursor = data.nextCursor;
      done = !data.nextCursor;
      refreshCount();
      if (done && grid.children.length === 0) {
        sentinel.innerHTML = `<p class="end-note">还没有上传任何照片</p>`;
      }
    } catch (err) {
      Toast.error(err.message);
    } finally {
      loading = false;
    }
  }

  async function reloadAll() {
    grid.innerHTML = '';
    sentinel.innerHTML = '';
    cursor = null;
    done = false;
    loading = true;
    let guard = 0;
    try {
      while (!done && guard++ < 1000) {
        const data = await API.request(`/api/images?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        render(data.items);
        cursor = data.nextCursor;
        done = !data.nextCursor;
      }
      refreshCount();
      if (done && grid.children.length === 0) {
        sentinel.innerHTML = `<p class="end-note">还没有上传任何照片</p>`;
      }
    } catch (err) {
      Toast.error(err.message);
    } finally {
      loading = false;
    }
  }

  function loadNext() {
    if (loading || done) return;
    loading = true;
    loadPage();
  }

  async function init() {
    await loadCats();
    observer.observe(sentinel);
    loadNext();
    if (catBtn) catBtn.addEventListener('click', openCatManager);
    document.addEventListener('uploaddone', reloadAll);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
