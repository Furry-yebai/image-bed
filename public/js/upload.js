(function () {
  const MAX_MB = 30;
  const ALLOWED = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.bmp', '.mp4', '.mov', '.m4v']);
  const STILL_RE = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
  const VIDEO_RE = /\.(mp4|mov|m4v)$/i;

  const dz = document.getElementById('dropzone');
  const input = document.getElementById('file-input');
  const queue = document.getElementById('queue');
  const categorySelect = document.getElementById('upload-category');

  function extOf(name) {
    const m = name.match(/\.[^.]+$/);
    return m ? m[0].toLowerCase() : '';
  }

  function baseOf(name) {
    return name.replace(/\.[^.]+$/, '').toLowerCase();
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function addQueueItem(file) {
    const ext = extOf(file.name);
    const item = document.createElement('div');
    item.className = 'queue-item';
    item.innerHTML = `
      <div class="queue-main">
        <span class="file-icon">${Icon.icon(VIDEO_RE.test(ext) ? 'film' : 'fileImage')}</span>
        <span class="queue-name">${escapeHtml(file.name)}<small>${API.fmtSize(file.size)}</small></span>
        <span class="queue-status">等待上传</span>
      </div>
      <div class="progress-track"><div class="progress-bar"></div></div>
      <div class="queue-actions"></div>
    `;
    queue.appendChild(item);
    return item;
  }

  function markDone(el, rec) {
    el.classList.add('done');
    el.querySelector('.queue-status').textContent = '已完成';
    el.querySelector('.progress-bar').style.width = '100%';
    const actions = el.querySelector('.queue-actions');
    actions.innerHTML = '';
    const b = document.createElement('button');
    b.className = 'btn btn-ghost btn-sm';
    b.innerHTML = Icon.icon('copy', 'sm') + ' 复制链接';
    b.addEventListener('click', () => copy(rec.url));
    actions.appendChild(b);
  }

  function markError(el) {
    el.classList.add('error');
    el.querySelector('.queue-status').textContent = '上传失败';
    el.querySelector('.progress-bar').style.width = '100%';
  }

  const CHUNK = 20;

  function uploadFiles(fileList) {
    const files = [...fileList];
    const invalid = files.filter((f) => !ALLOWED.has(extOf(f.name)));
    if (invalid.length) Toast.error(`不支持的类型：${invalid.map((f) => f.name).slice(0, 3).join(', ')}`);
    const tooBig = files.filter((f) => ALLOWED.has(extOf(f.name)) && f.size > MAX_MB * 1024 * 1024);
    if (tooBig.length) Toast.error(`${tooBig.map((f) => f.name).join(', ')} 超过 ${MAX_MB}MB 上限`);

    const valid = files.filter((f) => ALLOWED.has(extOf(f.name)) && f.size <= MAX_MB * 1024 * 1024);
    if (!valid.length) return;

    const items = valid.map((f) => ({ file: f, el: addQueueItem(f) }));
    const itemMap = new Map(items.map((it) => [it.file.name, it]));
    const doneItems = new Set();
    const doneRecs = [];

    const byBase = new Map();
    valid.forEach((f) => {
      const base = baseOf(f.name);
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(f);
    });

    const chunks = [];
    let cur = [];
    for (const g of byBase.values()) {
      if (cur.length && cur.length + g.length > CHUNK) {
        chunks.push(cur);
        cur = [];
      }
      cur.push(...g);
    }
    if (cur.length) chunks.push(cur);

    let ci = 0;
    function uploadNext() {
      if (ci >= chunks.length) {
        items.forEach((it) => { if (!doneItems.has(it)) markError(it.el); });
        if (doneRecs.length) {
          Toast.show(`上传完成，共 ${doneRecs.length} 个文件`);
          document.dispatchEvent(new CustomEvent('uploaddone'));
        }
        return;
      }

      const chunkFiles = chunks[ci++];
      const form = new FormData();
      chunkFiles.forEach((f) => form.append('files', f));
      if (categorySelect.value) form.append('category', categorySelect.value);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload');
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch {}
        const created = (data && Array.isArray(data.created)) ? data.created : [];
        const errors = (data && Array.isArray(data.errors)) ? data.errors : [];

        if (xhr.status >= 400) {
          const msg = (data && data.error) || `上传失败 (${xhr.status})`;
          Toast.error(msg);
          chunkFiles.forEach((f) => {
            const it = itemMap.get(f.name);
            if (it) markError(it.el);
          });
          uploadNext();
          return;
        }

        for (const c of created) {
          const fns = Array.isArray(c.fileNames) ? c.fileNames : [];
          if (!fns.length) continue;
          const rec = { ...c, name: fns.find((f) => STILL_RE.test(f)) || fns[0] };
          for (const fn of fns) {
            const it = itemMap.get(fn);
            if (it) { markDone(it.el, rec); doneItems.add(it); }
          }
          doneRecs.push(rec);
        }

        if (errors.length) {
          Toast.error(`部分文件上传失败：${errors.slice(0, 2).map((e) => e.name).join('、')}`);
        }
        uploadNext();
      };
      xhr.onerror = () => {
        chunkFiles.forEach((f) => {
          const it = itemMap.get(f.name);
          if (it) markError(it.el);
        });
        Toast.error('网络错误，上传失败');
        uploadNext();
      };
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const pct = Math.round((e.loaded / e.total) * 100);
        chunkFiles.forEach((f) => {
          const it = itemMap.get(f.name);
          if (it) {
            it.el.querySelector('.progress-bar').style.width = pct + '%';
            it.el.querySelector('.queue-status').textContent = `上传中 ${pct}%`;
          }
        });
      };
      xhr.send(form);
    }
    uploadNext();
  }

  function copyText(text) {
    const done = () => Toast.show('链接已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallback(text, done));
    } else {
      fallback(text, done);
    }
  }
  function copy(path) {
    copyText(new URL(path, location.origin).href);
  }
  function fallback(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch {}
    ta.remove();
  }

  function init() {
    Header.render('upload');
    API.request('/api/auth/me').then((me) => {
      if (!me.authed) {
        Toast.error('请先登录');
        location.href = '/login.html';
      }
    }).catch(() => { location.href = '/login.html'; });

    API.request('/api/categories').then((d) => {
      const cats = Array.isArray(d.categories) ? d.categories : [];
      cats.forEach((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        categorySelect.appendChild(opt);
      });
    }).catch(() => {});

    input.addEventListener('change', () => {
      if (input.files.length) uploadFiles(input.files);
      input.value = '';
    });

    dz.addEventListener('click', () => input.click());
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });

    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
    }));
    dz.addEventListener('drop', (e) => {
      if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
