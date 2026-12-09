/* ============================================================
   上传队列（上传页与后台共用）
   - 按"同名一组"分块上传，保证 JPG + MP4 能被合并成实况照片
   - 每个文件独立显示进度；失败的可以单独重试，也可以整批重试
   - 完成后回调 onDone(records)，后台据此高亮新图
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
   * @param {(records: object[]) => void} [opts.onDone]
   */
  function mount(opts) {
    const { dropzone, input, queue, categorySelect, onDone } = opts;
    const items = [];
    let running = false;

    /* 队列上方的工具条：有失败项时才出现 */
    const tools = document.createElement('div');
    tools.className = 'queue-tools';
    tools.hidden = true;
    tools.innerHTML = `
      <span class="queue-tools-text"></span>
      <button class="btn btn-ghost btn-sm" data-act="retry" type="button">${Icon.icon('refresh', 'sm')} 重试失败项</button>
      <button class="btn btn-ghost btn-sm" data-act="clear" type="button">清空已完成</button>
    `;
    if (queue.parentNode) queue.parentNode.insertBefore(tools, queue);
    tools.querySelector('[data-act="retry"]').addEventListener('click', retryFailed);
    tools.querySelector('[data-act="clear"]').addEventListener('click', clearDone);

    function syncTools() {
      const failed = items.filter((it) => it.state === 'error').length;
      const finished = items.filter((it) => it.state === 'done').length;
      tools.hidden = !items.length || (!failed && !finished);
      tools.querySelector('.queue-tools-text').textContent = failed
        ? `${failed} 个文件上传失败`
        : `已完成 ${finished} 个文件`;
      tools.querySelector('[data-act="retry"]').hidden = !failed;
      tools.querySelector('[data-act="clear"]').hidden = !finished;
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
      retry.addEventListener('click', () => { retryOne(it); });
      actions.appendChild(retry);
      syncTools();
    }

    function retryOne(it) {
      if (it.state !== 'error') return;
      it.state = 'pending';
      it.el.classList.remove('error');
      it.el.querySelector('.progress-bar').style.width = '0%';
      setStatus(it, '等待上传');
      syncTools();
      start();
    }

    function retryFailed() {
      let any = false;
      items.forEach((it) => {
        if (it.state !== 'error') return;
        it.state = 'pending';
        it.el.classList.remove('error');
        it.el.querySelector('.progress-bar').style.width = '0%';
        setStatus(it, '等待上传');
        any = true;
      });
      syncTools();
      if (any) start();
    }

    function clearDone() {
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].state !== 'done') continue;
        items[i].el.remove();
        items.splice(i, 1);
      }
      syncTools();
    }

    /* 把待上传的条目按"同名一组"分块 */
    function buildChunks() {
      const pending = items.filter((it) => it.state === 'pending');
      const byBase = new Map();
      pending.forEach((it) => {
        const base = baseOf(it.file.name);
        if (!byBase.has(base)) byBase.set(base, []);
        byBase.get(base).push(it);
      });

      const chunks = [];
      let cur = [];
      for (const group of byBase.values()) {
        if (cur.length && cur.length + group.length > CHUNK) {
          chunks.push(cur);
          cur = [];
        }
        cur.push(...group);
      }
      if (cur.length) chunks.push(cur);
      return chunks;
    }

    function start() {
      if (running) return;
      const chunks = buildChunks();
      if (!chunks.length) return;
      running = true;

      const created = [];
      let ci = 0;

      const finish = () => {
        running = false;
        syncTools();
        if (created.length) {
          Toast.show(`上传完成，共 ${created.length} 组文件`);
          if (onDone) onDone(created);
        }
      };

      const next = () => {
        if (ci >= chunks.length) { finish(); return; }
        const chunk = chunks[ci++];
        chunk.forEach(markUploading);

        const form = new FormData();
        chunk.forEach((it) => form.append('files', it.file));
        if (categorySelect && categorySelect.value) form.append('category', categorySelect.value);

        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/upload');
        xhr.onload = () => {
          let data = null;
          try { data = JSON.parse(xhr.responseText); } catch {}

          if (xhr.status >= 400) {
            const msg = (data && data.error) || `上传失败 (${xhr.status})`;
            chunk.forEach((it) => markError(it, msg));
            Toast.error(msg);
            next();
            return;
          }

          const recs = (data && Array.isArray(data.created)) ? data.created : [];
          const errs = (data && Array.isArray(data.errors)) ? data.errors : [];
          const handled = new Set();

          recs.forEach((c) => {
            const names = Array.isArray(c.fileNames) ? c.fileNames : [];
            const rec = { ...c, name: names.find((n) => STILL_RE.test(n)) || names[0] || '' };
            created.push(rec);
            names.forEach((fn) => {
              const it = chunk.find((x) => x.file.name === fn && !handled.has(x));
              if (it) { handled.add(it); markDone(it, rec); }
            });
          });

          errs.forEach((e) => {
            const it = chunk.find((x) => x.file.name === e.name && !handled.has(x));
            if (it) { handled.add(it); markError(it, e.error || '处理失败'); }
          });

          chunk.forEach((it) => { if (!handled.has(it)) markError(it, '未返回结果'); });
          if (errs.length) Toast.error(`部分文件上传失败：${errs.slice(0, 2).map((e) => e.name).join('、')}`);
          next();
        };
        xhr.onerror = () => {
          chunk.forEach((it) => markError(it, '网络错误'));
          Toast.error('网络错误，上传失败');
          next();
        };
        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const pct = Math.round((e.loaded / e.total) * 100);
          chunk.forEach((it) => {
            if (it.state !== 'uploading') return;
            it.el.querySelector('.progress-bar').style.width = pct + '%';
            setStatus(it, `上传中 ${pct}%`);
          });
        };
        xhr.send(form);
      };

      next();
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
      start();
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

    return { addFiles, retryFailed, clearDone, items };
  }

  window.Uploader = { mount, MAX_MB, ALLOWED };
})();
