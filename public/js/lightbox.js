(function () {
  let records = [];
  let index = 0;
  let scale = 1;
  let translateX = 0;
  let translateY = 0;
  let touchStart = null;
  let drag = null;
  let lastFocus = null;
  let navigating = false;
  let navTimer = null;

  let overlay, stage, metaEl, counterEl, btnClose, btnPrev, btnNext, btnZoomIn, btnZoomOut, btnCopy, btnDownload, btnHdr;

  function open(list, start) {
    records = list;
    index = start;
    lastFocus = document.activeElement;
    build();
    render();
    document.body.style.overflow = 'hidden';
    btnClose.focus();
  }

  function close() {
    if (!overlay) return;
    overlay.classList.add('closing');
    document.body.style.overflow = '';
    clearTimeout(navTimer);
    navigating = false;
    setTimeout(() => {
      if (!overlay) return;
      overlay.remove();
      overlay = null;
      if (lastFocus) lastFocus.focus();
    }, 210);
  }

  function build() {
    overlay = document.createElement('div');
    overlay.className = 'lb-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '图片查看器');
    overlay.innerHTML = `
      <button class="lb-btn lb-close" id="lb-close" aria-label="关闭">${Icon.icon('x')}</button>
      <button class="lb-btn lb-nav lb-prev" id="lb-prev" aria-label="上一张">${Icon.icon('chevronLeft')}</button>
      <button class="lb-btn lb-nav lb-next" id="lb-next" aria-label="下一张">${Icon.icon('chevronRight')}</button>
      <span class="lb-badges" id="lb-badges"></span>
      <div class="lb-toolbar" id="lb-toolbar">
        <button class="lb-btn lb-tool" id="lb-hdr" aria-label="HDR 原图" title="HDR 原图" style="display:none">${Icon.icon('imageHdr', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-zoom-in" aria-label="放大" title="放大">${Icon.icon('zoomIn', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-zoom-out" aria-label="缩小" title="缩小">${Icon.icon('zoomOut', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-copy" aria-label="复制链接" title="复制链接">${Icon.icon('copy', 'sm')}</button>
        <a class="lb-btn lb-tool" id="lb-download" aria-label="下载原图" title="下载原图" download>${Icon.icon('download', 'sm')}</a>
        <span class="lb-counter" id="lb-counter"></span>
      </div>
      <div class="lb-stage" id="lb-stage"></div>
      <div class="lb-loader" id="lb-loader">${'<div class="spinner"></div>'}</div>
    `;
    document.body.appendChild(overlay);

    stage = overlay.querySelector('#lb-stage');
    metaEl = overlay.querySelector('#lb-badges');
    counterEl = overlay.querySelector('#lb-counter');
    btnClose = overlay.querySelector('#lb-close');
    btnPrev = overlay.querySelector('#lb-prev');
    btnNext = overlay.querySelector('#lb-next');
    btnZoomIn = overlay.querySelector('#lb-zoom-in');
    btnZoomOut = overlay.querySelector('#lb-zoom-out');
    btnCopy = overlay.querySelector('#lb-copy');
    btnDownload = overlay.querySelector('#lb-download');
    btnHdr = overlay.querySelector('#lb-hdr');

    btnClose.addEventListener('click', close);
    btnPrev.addEventListener('click', (e) => { e.stopPropagation(); nav(-1); });
    btnNext.addEventListener('click', (e) => { e.stopPropagation(); nav(1); });
    btnZoomIn.addEventListener('click', (e) => { e.stopPropagation(); setScale(scale * 1.5); });
    btnZoomOut.addEventListener('click', (e) => { e.stopPropagation(); setScale(scale / 1.5); });
    btnCopy.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = new URL(current().url, location.origin).href;
      navigator.clipboard.writeText(url).then(() => Toast.show('链接已复制'));
    });
    btnHdr.addEventListener('click', (e) => { e.stopPropagation(); showHdrOriginal(); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    stage.addEventListener('dblclick', () => setScale(scale > 1 ? 1 : 2.5));

    AuthState.check().then((s) => {
      if (!s.authed) {
        btnCopy.setAttribute('hidden', '');
        btnDownload.setAttribute('hidden', '');
      }
    });

    window.addEventListener('keydown', onKey);
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('touchstart', onTouchStart, { passive: true });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    overlay.addEventListener('touchmove', (e) => { if (scale > 1) e.preventDefault(); }, { passive: false });
    stage.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function current() {
    return records[index];
  }

  function nav(dir) {
    const n = records.length;
    if (n < 2 || navigating) return;
    const next = (index + dir + n) % n;
    const wrap = stage.querySelector('.lb-media-wrap');
    if (wrap) {
      navigating = true;
      wrap.classList.add('lb-exit');
      wrap.style.setProperty('--lb-out-x', (dir === 1 ? -1 : 1) * 72 + 'px');
      clearTimeout(navTimer);
      navTimer = setTimeout(() => {
        if (!overlay) { navigating = false; return; }
        index = next;
        render(dir);
        navigating = false;
      }, 165);
    } else {
      index = next;
      render(dir);
    }
  }

  function setScale(s) {
    scale = Math.min(6, Math.max(1, s));
    applyTransform();
  }

  function resetZoom() {
    scale = 1;
    translateX = 0;
    translateY = 0;
    applyTransform();
  }

  function applyTransform() {
    if (!stage) return;
    const media = stage.querySelector('.lb-media');
    if (!media) return;
    media.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
    stage.classList.toggle('can-pan', scale > 1);
  }

  function showHdrOriginal() {
    const item = current();
    const stageEl = stage;
    stageEl.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'lb-media-wrap';
    wrap.style.setProperty('--lb-in-x', '0px');
    wrap.style.setProperty('--lb-in-y', '30px');
    const img = document.createElement('img');
    img.className = 'lb-media lb-progressive';
    img.alt = 'HDR 原图';
    img.src = item.url;
    img.addEventListener('load', () => { img.classList.add('loaded'); hideLoader(); });
    wrap.appendChild(img);
    stageEl.appendChild(wrap);
  }

  function render(dir) {
    const item = current();
    const stageEl = stage;
    stageEl.innerHTML = '';
    drag = null;
    resetZoom();
    showLoader();

    let inX = 0, inY = 0;
    if (dir === 1) inX = 64;
    else if (dir === -1) inX = -64;
    else inY = 30;

    counterEl.textContent = `${index + 1} / ${records.length}`;

    let badges = '';
    if (item.type === 'live') badges += `<span class="badge badge-live">${Icon.icon('film', 'sm')}实况照片</span>`;
    if (item.hdr) badges += `<span class="badge badge-hdr">${Icon.icon('imageHdr', 'sm')}HDR</span>`;
    if (item.ultraHd) badges += `<span class="badge badge-uhd">${Icon.icon('fileImage', 'sm')}超高清 ${API.fmtSize(item.size)}</span>`;
    else badges += `<span class="badge badge-uhd">${API.fmtSize(item.size)}</span>`;
    if (item.createdAt) badges += `<span class="badge badge-uhd">${Icon.icon('imageSquare', 'sm')}${API.fmtDate(item.createdAt)}</span>`;
    metaEl.innerHTML = badges;

    btnHdr.style.display = item.hdr ? '' : 'none';
    btnDownload.href = item.url;

    const src = item.previewUrl || item.url;
    const img = document.createElement('img');
    img.className = 'lb-media lb-progressive';
    img.alt = `图片 ${index + 1}`;
    img.draggable = false;
    if (item.thumbUrl) {
      img.src = item.thumbUrl;
      img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
      const hi = new Image();
      hi.src = src;
      hi.onload = () => { if (img.isConnected) { img.src = hi.src; img.classList.add('loaded'); hideLoader(); } };
      img.addEventListener('error', () => { img.src = src; img.classList.add('loaded'); hideLoader(); }, { once: true });
    } else {
      img.src = src;
      img.addEventListener('load', () => { img.classList.add('loaded'); hideLoader(); }, { once: true });
      img.addEventListener('error', hideLoader, { once: true });
    }

    const wrap = document.createElement('div');
    wrap.className = 'lb-media-wrap' + (dir ? ' lb-nav-in' : '');
    wrap.style.setProperty('--lb-in-x', inX + 'px');
    wrap.style.setProperty('--lb-in-y', inY + 'px');
    wrap.appendChild(img);

    if (item.type === 'live' && item.motionUrl) {
      const playBtn = document.createElement('button');
      playBtn.className = 'lb-play';
      playBtn.innerHTML = Icon.icon('play');
      playBtn.setAttribute('aria-label', '播放实况视频');
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        playLive(item.motionUrl, wrap, playBtn);
      });
      wrap.appendChild(playBtn);
    }

    if (item.ultraHd && item.previewUrl) {
      const oriBtn = document.createElement('button');
      oriBtn.className = 'btn btn-ghost lb-ori';
      oriBtn.textContent = '查看原图（大文件）';
      oriBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        stageEl.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'lb-media-wrap';
        wrap.style.setProperty('--lb-in-x', '0px');
        wrap.style.setProperty('--lb-in-y', '30px');
        const ori = document.createElement('img');
        ori.className = 'lb-media lb-progressive';
        ori.alt = '原图';
        ori.src = item.url;
        wrap.appendChild(ori);
        stageEl.appendChild(wrap);
        resetZoom();
        ori.addEventListener('load', hideLoader, { once: true });
        showLoader();
      });
      stageEl.appendChild(oriBtn);
    }

    stageEl.appendChild(wrap);
    applyTransform();
  }

  function playLive(motionUrl, wrap, playBtn) {
    const existing = wrap.querySelector('video.lb-media');
    if (existing) {
      if (existing.paused) existing.play();
      else existing.pause();
      return;
    }
    const img = wrap.querySelector('img');
    playBtn.remove();
    const video = document.createElement('video');
    video.className = 'lb-media';
    video.controls = true;
    video.autoplay = true;
    video.loop = true;
    video.playsInline = true;
    video.src = motionUrl;
    video.addEventListener('error', () => {
      Toast.error('当前浏览器无法播放该实况视频');
      video.remove();
      if (img) img.style.display = '';
      wrap.appendChild(playBtn);
    }, { once: true });
    if (img) img.style.display = 'none';
    wrap.appendChild(video);
    video.play().catch(() => {});
    hideLoader();
  }

  function showLoader() {
    const l = overlay.querySelector('#lb-loader');
    if (l) l.style.display = 'flex';
  }
  function hideLoader() {
    const l = overlay.querySelector('#lb-loader');
    if (l) l.style.display = 'none';
  }

  function onKey(e) {
    if (!overlay) return;
    switch (e.key) {
      case 'Escape': close(); break;
      case 'ArrowLeft': nav(-1); break;
      case 'ArrowRight': nav(1); break;
      case '+': case '=': setScale(scale * 1.25); break;
      case '-': case '_': setScale(scale / 1.25); break;
      case '0': resetZoom(); break;
    }
  }

  function onWheel(e) {
    if (!overlay) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale(scale * delta);
  }

  function onMouseDown(e) {
    if (!overlay || e.button !== 0 || scale <= 1) return;
    e.preventDefault();
    drag = { x: e.clientX, y: e.clientY };
    stage.classList.add('panning');
  }

  function onMouseMove(e) {
    if (!overlay || !drag) return;
    if (scale <= 1) { drag = null; return; }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    translateX += dx;
    translateY += dy;
    applyTransform();
  }

  function onMouseUp() {
    drag = null;
    if (stage) stage.classList.remove('panning');
  }

  function onTouchStart(e) {
    if (e.touches.length === 1) {
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), pin: null };
    } else if (e.touches.length === 2) {
      touchStart = {
        pin: dist(e.touches[0], e.touches[1]),
        x: 0, y: 0, t: Date.now()
      };
    }
  }

  function onTouchMove(e) {
    if (!touchStart) return;
    if (touchStart.pin != null && e.touches.length === 2) {
      const d = dist(e.touches[0], e.touches[1]);
      const factor = d / touchStart.pin;
      setScale(Math.min(6, Math.max(1, scale * factor)));
      e.preventDefault();
      return;
    }
    if (e.touches.length === 1 && scale === 1) {
      const dx = e.touches[0].clientX - touchStart.x;
      const dy = e.touches[0].clientY - touchStart.y;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) && Date.now() - touchStart.t < 500) {
        nav(dx < 0 ? 1 : -1);
        touchStart = null;
      }
    } else if (e.touches.length === 1 && scale > 1) {
      const dx = e.touches[0].clientX - touchStart.x;
      const dy = e.touches[0].clientY - touchStart.y;
      translateX += dx;
      translateY += dy;
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), pin: null };
      applyTransform();
    }
  }

  function onTouchEnd() {
    touchStart = null;
  }

  function dist(a, b) {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  window.Lightbox = { open };
})();
