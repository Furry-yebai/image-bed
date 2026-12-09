/* ============================================================
   上传队列（后台共用）
   - 拖入 / 选择后只入队，必须点「开始上传」才发请求
   - 同时上传的组数可配（1~4，后台设置）
   - 同名一组一起上传，保证 JPG + MP4 能合并成实况照片
   - 成功的项只留「复制链接」，失败才出「重试」
   ============================================================ */

(function () {
  const MAX_MB = 50;
  const ALLOWED = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.heic', '.heif', '.bmp', '.mp4', '.mov', '.m4v']);
  const STILL_RE = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;
  const VIDEO_RE = /\.(mp4|mov|m4v)$/i;
  const CHUNK = 20;

  function extOf(name) {
    const m = String(name).match(/\.[^.]+$/);
    return m ? m[0].toLowerCase() : '';
  }

  function baseOf(name) {
    return String(name).replace(/\.[^.]+$/, '').toLowerCase();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function copyText(text, okMsg) {
    const done = () => Toast.show(okMsg || '链接已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallback(text, done));
    } else {
      fallback(text, done);
    }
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

  /**
   * @param {object} opts
   * @param {HTMLElement} opts.dropzone
   * @param {HTMLInputElement} opts.input
   * @param {HTMLElement} opts.queue
   * @param {HTMLSelectElement} [opts.categorySelect]
   * @param {() => number} [opts.getConcurrency] 同时上传的组数
   * @param {(records: object[]) => void} [opts.onDone]
   */
  function mount(opts) {
    const { dropzone, input, queue, categorySelect, getConcurrency, onDone } = opts;
    const items = [];
    const reported = new Set();
    let active = 0;
    let started = false;

    /* 工具条：入队后出现，开始按钮是唯一的发送入口 */
    const tools = document.createElement('div');
    tools.className = 'queue-tools';
    tools.hidden = true;
    tools.innerHTML = `
      <span class="queue-tools-text"></span>
      <button class="btn btn-primary btn-sm" data-act="start" type="button">开始上传</button>
      <button class="btn btn-ghost btn-sm" data-act="retry" type="button">${Icon.icon('refresh', 'sm')} 重试失败项</button>
      <button class="btn btn-ghost btn-sm" data-act="clear" type="button">清空已完成</button>
    `;
    if (queue.parentNode) queue.parentNode.insertBefore(tools, queue);
    tools.querySelector('[data-act="start"]').addEventListener('click', () => start());
    tools.querySelector('[data-act="retry"]').addEventListener('click', retryFailed);
    tools.querySelector('[data-act="clear"]').addEventListener('click', clearDone);

    const countOf = (state) => items.filter((it) => it.state === state).length;

    function syncTools() {
      const pending = countOf('pending');
      const uploading = countOf('uploading');
      const failed = countOf('error');
      const done = countOf('done');

      tools.hidden = !items.length;
      if (!items.length) return;

      const bits = [];
      if (uploading) bits.push(`上传中 ${uploading}`);
      if (pending) bits.push(`待上传 ${pending}`);
      if (done) bits.push(`已完成 ${done}`);
      if (failed) bits.push(`失败 ${failed}`);
      tools.querySelector('.queue-tools-text').textContent = bits.join(' · ');

      const startBtn = tools.querySelector('[data-act="start"]');
      startBtn.hidden = pending === 0;
      startBtn.disabled = pending === 0;
      startBtn.textContent = pending ? `开始上传（${pending}）` : '开始上传';
      tools.querySelector('[data-act="retry"]').hidden = !failed;
      tools.querySelector('[data-act="clear"]').hidden = !done;
    }

    function addItem(file) {
      const ext = extOf(file.name);
      const el = document.createElement('div');
      el.className = 'queue-item';
      el.innerHTML = `
        <div class="queue-main">
          <span class="file-icon">${Icon.icon(VIDEO_RE.test(ext) ? 'film' : 'fileImage')}</span>
          <span class="queue-name">${escapeHtml(file.name)}<small>${API.fmtSize(file.size)}</small></span>
          <span class="queue-status">等待上传</span>
        </div>
        <div class="progress-track"><div class="progress-bar"></div></div>
        <div class="queue-actions"></div>
      `;
      queue.appendChild(el);
      const it = { file, el, state: 'pending', rec: null };
      items.push(it);
      return it;
    }

    function setStatus(it, text) {
      it.el.querySelector('.queue-status').textContent = text;
    }

    function markUploading(it) {
      it.state = 'uploading';
      it.el.classList.remove('done', 'error');
      it.el.querySelector('.queue-actions').textContent = '';
      setStatus(it, '上传中 0%');
    }

    function markDone(it, rec) {
      it.state = 'done';
      it.rec = rec;
      it.el.classList.remove('error');
      it.el.classList.add('done');
      it.el.querySelector('.progress-bar').style.width = '100%';
      setStatus(it, '已完成');
      const actions = it.el.querySelector('.queue-actions');
      actions.textContent = '';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn btn-ghost btn-sm';
      copy.innerHTML = Icon.icon('copy', 'sm') + ' 复制链接';
      copy.addEventListener('click', () => copyText(new URL(rec.url, location.origin).href));
      actions.appendChild(copy);
      syncTools();
    }

    function markError(it, message) {
      it.state = 'error';
      it.el.classList.remove('done');
      it.el.classList.add('error');
      it.el.querySelector('.progress-bar').style.width = '100%';
      setStatus(it, message || '上传失败');
      const actions = it.el.querySelector('.queue-actions');
      actions.textContent = '';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-ghost btn-sm';
      retry.innerHTML = Icon.icon('refresh', 'sm') + ' 重试';
      retry.addEventListener('click', () => retryOne(it));
      actions.appendChild(retry);
      syncTools();
    }

    function toPending(it) {
      it.state = 'pending';
      it.el.classList.remove('error');
      it.el.querySelector('.progress-bar').style.width = '0%';
      it.el.querySelector('.queue-actions').textContent = '';
      setStatus(it, '等待上传');
    }

    function retryOne(it) {
      if (it.state !== 'error') return;
      toPending(it);
      syncTools();
      start();
    }

    function retryFailed() {
      const failed = items.filter((it) => it.state === 'error');
      if (!failed.length) return;
      failed.forEach(toPending);
      syncTools();
      start();
    }

    function clearDone() {
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].state !== 'done') continue;
        items[i].el.remove();
        items.splice(i, 1);
      }
      syncTools();
    }

    /** 按"同名一组"把待上传项分组，组不拆开，避免实况照片被拆到两个请求里 */
    function pendingGroups() {
      const pending = items.filter((it) => it.state === 'pending');
      const byBase = new Map();
      pending.forEach((it) => {
        const base = baseOf(it.file.name);
        if (!byBase.has(base)) byBase.set(base, []);
        byBase.get(base).push(it);
      });

      const groups = [];
      for (const group of byBase.values()) {
        for (let i = 0; i < group.length; i += CHUNK) groups.push(group.slice(i, i + CHUNK));
      }
      return groups;
    }

    function limit() {
      const n = Number(typeof getConcurrency === 'function' ? getConcurrency() : 2);
      return Number.isFinite(n) && n >= 1 ? Math.min(4, Math.round(n)) : 2;
    }

    function runGroup(group) {
      group.forEach(markUploading);
      return new Promise((resolve) => {
        const form = new FormData();
        group.forEach((it) => form.append('files', it.file));
        if (categorySelect && categorySelect.value) form.append('category', categorySelect.value);

        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/upload');

        xhr.onload = () => {
          let data = null;
          try { data = JSON.parse(xhr.responseText); } catch {}

          if (xhr.status >= 400) {
            const msg = (data && data.error) || `上传失败 (${xhr.status})`;
            group.forEach((it) => markError(it, msg));
            resolve();
            return;
          }

          const recs = (data && Array.isArray(data.created)) ? data.created : [];
          const errs = (data && Array.isArray(data.errors)) ? data.errors : [];
          const handled = new Set();
          const createdNow = [];

          recs.forEach((c) => {
            const names = Array.isArray(c.fileNames) ? c.fileNames : [];
            const rec = { ...c, name: names.find((n) => STILL_RE.test(n)) || names[0] || '' };
            createdNow.push(rec);
            names.forEach((fn) => {
              const it = group.find((x) => x.file.name === fn && !handled.has(x));
              if (it) { handled.add(it); markDone(it, rec); }
            });
          });

          errs.forEach((e) => {
            const it = group.find((x) => x.file.name === e.name && !handled.has(x));
            if (it) { handled.add(it); markError(it, e.error || '处理失败'); }
          });

          /* 服务端没点名的：只要能对上已创建的记录就按顺序补配，
             不要因为名字编码差异把上传成功的项误判成失败 */
          const rest = group.filter((it) => !handled.has(it));
          if (rest.length && createdNow.length) {
            rest.forEach((it, i) => markDone(it, createdNow[Math.min(i, createdNow.length - 1)]));
          } else {
            rest.forEach((it) => markError(it, '未返回结果'));
          }

          if (errs.length) Toast.error(`部分文件上传失败：${errs.slice(0, 2).map((e) => e.name).join('、')}`);
          resolve();
        };

        xhr.onerror = () => {
          group.forEach((it) => markError(it, '网络错误'));
          resolve();
        };

        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const pct = Math.round((e.loaded / e.total) * 100);
          group.forEach((it) => {
            if (it.state !== 'uploading') return;
            it.el.querySelector('.progress-bar').style.width = pct + '%';
            setStatus(it, `上传中 ${pct}%`);
          });
        };

        xhr.send(form);
      });
    }

    function finishBatch() {
      if (!started) return;
      started = false;
      syncTools();

      const fresh = items
        .filter((it) => it.state === 'done' && it.rec && !reported.has(it.rec.id))
        .map((it) => it.rec);
      const unique = [];
      const seen = new Set();
      fresh.forEach((r) => {
        if (seen.has(r.id)) return;
        seen.add(r.id);
        reported.add(r.id);
        unique.push(r);
      });

      if (unique.length && onDone) onDone(unique);
    }

    /** 并发调度：空闲槽就取下一组，直到没有待上传项 */
    function pump() {
      if (!started) return;
      while (active < limit()) {
        const group = pendingGroups()[0];
        if (!group) break;
        active += 1;
        runGroup(group).finally(() => {
          active -= 1;
          pump();
        });
      }
      if (active === 0 && !items.some((it) => it.state === 'pending')) finishBatch();
    }

    function start() {
      if (!items.some((it) => it.state === 'pending')) return;
      started = true;
      pump();
    }

    function addFiles(fileList) {
      const files = [...fileList];
      const invalid = files.filter((f) => !ALLOWED.has(extOf(f.name)));
      if (invalid.length) Toast.error(`不支持的类型：${invalid.map((f) => f.name).slice(0, 3).join(', ')}`);
      const tooBig = files.filter((f) => ALLOWED.has(extOf(f.name)) && f.size > MAX_MB * 1024 * 1024);
      if (tooBig.length) Toast.error(`${tooBig.map((f) => f.name).join(', ')} 超过 ${MAX_MB}MB 上限`);

      const valid = files.filter((f) => ALLOWED.has(extOf(f.name)) && f.size <= MAX_MB * 1024 * 1024);
      if (!valid.length) return;
      valid.forEach(addItem);
      syncTools();
      /* 不自动上传：等用户点「开始上传」 */
    }

    input.addEventListener('change', () => {
      if (input.files.length) addFiles(input.files);
      input.value = '';
    });

    if (dropzone) {
      dropzone.addEventListener('click', () => input.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
      });
      ['dragenter', 'dragover'].forEach((ev) => dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      }));
      ['dragleave', 'drop'].forEach((ev) => dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
      }));
      dropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      });
    }

    return { addFiles, start, retryFailed, clearDone, items, syncTools };
  }

  window.Uploader = { mount, MAX_MB, ALLOWED };
})();
