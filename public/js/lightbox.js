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

  /* 实况照片：静态图与视频共用同一个变换，播放时照样能缩放与拖动 */
  let liveActive = false;
  let liveVideo = null;
  let stillImg = null;
  let liveBar = null;
  let liveFill = null;
  let livePauseBtn = null;
  let liveMuteBtn = null;
  let oriBtn = null;

  /* 灯箱里所有浮在照片之上的小部件都用深色液态玻璃。
     徽标与左右切换按钮用同一组参数（bevel 30 / scale 34 / aberration 12 / tint 0.24） */
  const GLASS_BADGE = 'data-glass data-glass-tone="dark" data-glass-bevel="30" data-glass-scale="34" data-glass-aberration="12" data-glass-tint="0.24" data-glass-frost="0"';

  let overlay, stage, metaEl, nameEl, counterEl, btnClose, btnPrev, btnNext, btnZoomIn, btnZoomOut, btnCopy, btnDownload, btnHdr, btnLive;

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
    teardownLive();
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
      <button class="lb-btn lb-close" id="lb-close" aria-label="关闭" data-glass data-glass-tone="dark" data-glass-bevel="28" data-glass-scale="34" data-glass-aberration="12" data-glass-tint="0.24" data-glass-frost="0">${Icon.icon('x')}</button>
      <button class="lb-btn lb-nav lb-prev" id="lb-prev" aria-label="上一张" data-glass data-glass-tone="dark" data-glass-bevel="30" data-glass-scale="34" data-glass-aberration="12" data-glass-tint="0.24" data-glass-frost="0">${Icon.icon('chevronLeft')}</button>
      <button class="lb-btn lb-nav lb-next" id="lb-next" aria-label="下一张" data-glass data-glass-tone="dark" data-glass-bevel="30" data-glass-scale="34" data-glass-aberration="12" data-glass-tint="0.24" data-glass-frost="0">${Icon.icon('chevronRight')}</button>
      <span class="lb-badges" id="lb-badges"></span>
      <span class="lb-name" id="lb-name" data-glass data-glass-tone="dark" data-glass-bevel="28" data-glass-scale="40" data-glass-aberration="12" data-glass-tint="0.26" data-glass-frost="0"></span>
      <div class="lb-toolbar" id="lb-toolbar" data-glass data-glass-tone="dark" data-glass-bevel="22" data-glass-scale="24" data-glass-aberration="10" data-glass-tint="0.24" data-glass-frost="0">
        <button class="lb-btn lb-tool lb-live" id="lb-live" aria-label="播放实况照片" title="播放实况照片" aria-pressed="false" style="display:none">${Icon.icon('film', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-hdr" aria-label="HDR 原图" title="HDR 原图" style="display:none">${Icon.icon('imageHdr', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-zoom-in" aria-label="放大" title="放大">${Icon.icon('zoomIn', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-zoom-out" aria-label="缩小" title="缩小">${Icon.icon('zoomOut', 'sm')}</button>
        <button class="lb-btn lb-tool" id="lb-copy" aria-label="复制链接" title="复制链接">${Icon.icon('copy', 'sm')}</button>
        <a class="lb-btn lb-tool" id="lb-download" aria-label="下载原图" title="下载原图" download>${Icon.icon('download', 'sm')}</a>
        <span class="lb-counter" id="lb-counter"></span>
      </div>
      <div class="lb-stage" id="lb-stage"></div>
      <div class="lb-loader" id="lb-loader">
        <div class="spinner"></div>
        <p class="lb-loader-note" hidden>图片较大，加载可能较久…</p>
      </div>
    `;
    document.body.appendChild(overlay);

    stage = overlay.querySelector('#lb-stage');
    metaEl = overlay.querySelector('#lb-badges');
    nameEl = overlay.querySelector('#lb-name');
    counterEl = overlay.querySelector('#lb-counter');
    btnClose = overlay.querySelector('#lb-close');
    btnPrev = overlay.querySelector('#lb-prev');
    btnNext = overlay.querySelector('#lb-next');
    btnZoomIn = overlay.querySelector('#lb-zoom-in');
    btnZoomOut = overlay.querySelector('#lb-zoom-out');
    btnCopy = overlay.querySelector('#lb-copy');
    btnDownload = overlay.querySelector('#lb-download');
    btnHdr = overlay.querySelector('#lb-hdr');
    btnLive = overlay.querySelector('#lb-live');

    btnClose.addEventListener('click', close);
    btnPrev.addEventListener('click', (e) => { e.stopPropagation(); nav(-1); });
    btnNext.addEventListener('click', (e) => { e.stopPropagation(); nav(1); });
    btnZoomIn.addEventListener('click', (e) => { e.stopPropagation(); setScale(scale * 1.5); });
    btnZoomOut.addEventListener('click', (e) => { e.stopPropagation(); setScale(scale / 1.5); });
    btnCopy.addEventListener('click', (e) => {
      e.stopPropagation();
      copyText(new URL(current().url, location.origin).href);
    });
    btnHdr.addEventListener('click', (e) => { e.stopPropagation(); showHdrOriginal(); });
    btnLive.addEventListener('click', (e) => { e.stopPropagation(); toggleLive(); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    stage.addEventListener('dblclick', (e) => {
      setScale(scale > 1 ? 1 : 2.5, scale > 1 ? null : { x: e.clientX, y: e.clientY });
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

  /* 公开 ID 是去掉扩展名的文件名，展示时把后缀补回去（老记录可能没有 ext） */
  function displayName(item) {
    const base = item.id || '';
    const ext = item.ext || '';
    if (!ext || base.toLowerCase().endsWith(ext.toLowerCase())) return base;
    return base + ext;
  }

  function copyText(text) {
    const done = () => Toast.show('链接已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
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

  /* 放大上限按图片真实像素算：1:1 需要的倍数 ≈ 原图宽 / 当前排版宽。
     超高清大图（8K 那种）能被放大到看得清细节，小图也不会被放到毫无意义。 */
  const MAX_SCALE = 32;

  function maxScale() {
    const media = mediaEl();
    if (!media) return 8;
    const natural = media.naturalWidth || media.videoWidth || 0;
    const shown = media.clientWidth || 0;
    if (!natural || !shown) return 8;
    /* 允许到原图 1:1 再多留 50%，下限 8 倍，上限 32 倍 */
    return Math.min(MAX_SCALE, Math.max(8, (natural / shown) * 1.5));
  }

  /* 缩放时让光标（或双指中点）下那一点保持不动，8K 图能直接怼到想看的角落 */
  function setScale(s, origin) {
    const next = Math.min(maxScale(), Math.max(1, s));
    const media = mediaEl();
    if (origin && media && next !== scale) {
      /* 变换原点在图片中心：缩放不移动中心，平移是纯加法，
         所以布局中心 = 当前 rect 中心 - 平移量 */
      const rect = media.getBoundingClientRect();
      const cx = rect.left + rect.width / 2 - translateX;
      const cy = rect.top + rect.height / 2 - translateY;
      const k = next / scale;
      translateX = origin.x - cx - (origin.x - cx - translateX) * k;
      translateY = origin.y - cy - (origin.y - cy - translateY) * k;
    }
    scale = next;
    /* 缩回 1 倍时归位，否则图片会停在偏心的位置 */
    if (scale === 1) { translateX = 0; translateY = 0; }
    applyTransform();
  }

  function resetZoom() {
    scale = 1;
    translateX = 0;
    translateY = 0;
    applyTransform();
  }

  function mediaEl() {
    if (!stage) return null;
    if (liveActive && liveVideo && liveVideo.isConnected) return liveVideo;
    return stage.querySelector('.lb-media');
  }

  function applyTransform() {
    if (!stage) return;
    const media = mediaEl();
    if (!media) return;
    media.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
    stage.classList.toggle('can-pan', scale > 1);
  }

  /* ---------- 实况照片：静态 / 动态两种查看方式 ---------- */

  function isLiveItem(item) {
    return !!item && item.type === 'live' && !!item.motionUrl;
  }

  function syncLiveUi() {
    if (btnLive) {
      btnLive.classList.toggle('is-on', liveActive);
      btnLive.setAttribute('aria-pressed', liveActive ? 'true' : 'false');
      btnLive.title = liveActive ? '退出实况，查看静态照片' : '播放实况照片';
      btnLive.setAttribute('aria-label', btnLive.title);
    }
    if (oriBtn) oriBtn.hidden = liveActive;
    if (stage) stage.classList.toggle('is-live', liveActive);
  }

  function buildLiveBar() {
    if (liveBar && liveBar.isConnected) return liveBar;
    liveBar = document.createElement('div');
    liveBar.className = 'lb-live-bar';
    liveBar.setAttribute('data-glass', '');
    liveBar.setAttribute('data-glass-tone', 'dark');
    liveBar.setAttribute('data-glass-bevel', '22');
    liveBar.setAttribute('data-glass-scale', '26');
    liveBar.setAttribute('data-glass-aberration', '10');
    liveBar.setAttribute('data-glass-tint', '0.24');
    liveBar.setAttribute('data-glass-frost', '0');
    liveBar.innerHTML = `
      <button class="lb-live-btn" id="lb-live-pause" type="button" aria-label="暂停">${Icon.icon('pause', 'sm')}</button>
      <div class="lb-live-track" id="lb-live-track" role="slider" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="lb-live-fill" id="lb-live-fill"></div></div>
      <button class="lb-live-btn" id="lb-live-mute" type="button" aria-label="静音">${Icon.icon('volume', 'sm')}</button>
      <button class="lb-live-exit" id="lb-live-exit" type="button" aria-label="退出实况，查看静态照片">${Icon.icon('imageSquare', 'sm')}看静态图</button>
    `;
    overlay.appendChild(liveBar);
    liveFill = liveBar.querySelector('#lb-live-fill');
    livePauseBtn = liveBar.querySelector('#lb-live-pause');
    liveMuteBtn = liveBar.querySelector('#lb-live-mute');
    livePauseBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePause(); });
    liveMuteBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMute(); });
    liveBar.querySelector('#lb-live-exit').addEventListener('click', (e) => {
      e.stopPropagation();
      exitLive();
    });
    liveBar.querySelector('#lb-live-track').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!liveVideo || !liveVideo.duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      liveVideo.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * liveVideo.duration;
    });
    return liveBar;
  }

  function updateLiveProgress() {
    if (!liveVideo || !liveFill) return;
    const dur = liveVideo.duration || 0;
    const pct = dur ? Math.min(100, (liveVideo.currentTime / dur) * 100) : 0;
    liveFill.style.width = pct.toFixed(1) + '%';
    const track = liveFill.parentElement;
    if (track) track.setAttribute('aria-valuenow', String(Math.round(pct)));
  }

  function togglePause() {
    if (!liveVideo) return;
    if (liveVideo.paused) liveVideo.play().catch(() => {});
    else liveVideo.pause();
    if (livePauseBtn) {
      livePauseBtn.innerHTML = Icon.icon(liveVideo.paused ? 'play' : 'pause', 'sm');
      livePauseBtn.setAttribute('aria-label', liveVideo.paused ? '继续播放' : '暂停');
    }
  }

  function syncMuteUi() {
    if (!liveMuteBtn || !liveVideo) return;
    const muted = liveVideo.muted || liveVideo.volume === 0;
    liveMuteBtn.innerHTML = Icon.icon(muted ? 'volumeMute' : 'volume', 'sm');
    liveMuteBtn.setAttribute('aria-label', muted ? '打开声音' : '静音');
    liveMuteBtn.classList.toggle('is-off', muted);
  }

  function toggleMute() {
    if (!liveVideo) return;
    liveVideo.muted = !liveVideo.muted;
    if (!liveVideo.muted) liveVideo.volume = 1;
    syncMuteUi();
  }

  /** 进入动态查看：视频走同一个 .lb-media，不用浏览器自带控件，缩放与拖动照常可用 */
  function enterLive() {
    const item = current();
    if (!isLiveItem(item) || liveActive) return;
    const wrap = stage.querySelector('.lb-media-wrap');
    if (!wrap) return;
    stillImg = wrap.querySelector('img.lb-media');

    const video = document.createElement('video');
    video.className = 'lb-media lb-video';
    video.src = item.motionUrl;
    video.autoplay = true;
    video.loop = true;
    /* 进入动态模式本身就是一次点击手势，可以直接带声音播放 */
    video.muted = false;
    video.volume = 1;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('disablepictureinpicture', '');
    video.addEventListener('timeupdate', updateLiveProgress);
    video.addEventListener('loadedmetadata', updateLiveProgress);
    video.addEventListener('volumechange', syncMuteUi);
    video.addEventListener('error', () => {
      Toast.error('当前浏览器无法播放该实况视频');
      exitLive();
    }, { once: true });

    if (stillImg) stillImg.style.display = 'none';
    wrap.appendChild(video);
    liveVideo = video;
    liveActive = true;
    buildLiveBar();
    syncMuteUi();
    syncLiveUi();
    applyTransform();
    hideLoader();
    video.play().catch(() => {
      /* 浏览器拦了带声自动播放：退回静音，再让用户点喇叭 */
      video.muted = true;
      video.play().catch(() => {});
      syncMuteUi();
    });
  }

  /** 退出动态查看：回到静态高清图，缩放位置保持不变 */
  function exitLive() {
    if (!liveActive) return;
    liveActive = false;
    if (liveVideo) {
      try { liveVideo.pause(); } catch {}
      liveVideo.remove();
    }
    liveVideo = null;
    if (stillImg && stillImg.isConnected) stillImg.style.display = '';
    stillImg = null;
    if (liveBar) {
      liveBar.remove();
      liveBar = null;
      liveFill = null;
      livePauseBtn = null;
      liveMuteBtn = null;
    }
    syncLiveUi();
    applyTransform();
  }

  /** 舞台内容被整体替换（换图 / HDR 原图 / 关闭）时只清状态 */
  function teardownLive() {
    liveActive = false;
    if (liveVideo) {
      try { liveVideo.pause(); } catch {}
      liveVideo = null;
    }
    stillImg = null;
    oriBtn = null;
    if (liveBar) {
      liveBar.remove();
      liveBar = null;
      liveFill = null;
      livePauseBtn = null;
      liveMuteBtn = null;
    }
    if (btnLive) {
      btnLive.classList.remove('is-on');
      btnLive.setAttribute('aria-pressed', 'false');
    }
    if (stage) stage.classList.remove('is-live');
  }

  function toggleLive() {
    if (liveActive) exitLive();
    else enterLive();
  }

  function showHdrOriginal() {
    const item = current();
    teardownLive();
    stage.innerHTML = '';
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
    stage.appendChild(wrap);
    applyTransform();
  }

  function render(dir) {
    const item = current();
    const stageEl = stage;
    teardownLive();
    stageEl.innerHTML = '';
    drag = null;
    resetZoom();
    showLoader();

    let inX = 0, inY = 0;
    if (dir === 1) inX = 64;
    else if (dir === -1) inX = -64;
    else inY = 30;

    counterEl.textContent = `${index + 1} / ${records.length}`;

    /* 顶部显示图片名：ID 就是去扩展名的文件名，这里补回后缀 */
    const name = displayName(item);
    nameEl.textContent = name;
    nameEl.title = name;

    let badges = '';
    if (item.type === 'live') badges += `<span class="badge badge-live" ${GLASS_BADGE}>${Icon.icon('film', 'sm')}实况照片</span>`;
    if (item.hdr) badges += `<span class="badge badge-hdr" ${GLASS_BADGE}>${Icon.icon('imageHdr', 'sm')}HDR</span>`;
    if (item.ultraHd) badges += `<span class="badge badge-uhd" ${GLASS_BADGE}>${Icon.icon('fileImage', 'sm')}超高清</span>`;
    badges += `<span class="badge badge-uhd" ${GLASS_BADGE}>${Icon.icon('hardDrive', 'sm')}${API.fmtSize(item.size)}</span>`;
    if (item.width && item.height) badges += `<span class="badge badge-uhd" ${GLASS_BADGE}>${Icon.icon('grid', 'sm')}${item.width}×${item.height}</span>`;
    if (item.createdAt) badges += `<span class="badge badge-uhd" ${GLASS_BADGE}>${Icon.icon('calendar', 'sm')}${API.fmtDate(item.createdAt)}</span>`;
    metaEl.innerHTML = badges;

    btnHdr.style.display = item.hdr ? '' : 'none';
    btnLive.style.display = isLiveItem(item) ? '' : 'none';
    btnDownload.href = item.url;

    /* 静态查看用原图：实况照片的静态帧本身就是原图，放大看才不糊；
       超高清大图仍先用预览图，需要时点「查看原图」 */
    const src = item.type === 'live' ? item.url : (item.previewUrl || item.url);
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

    if (item.ultraHd && item.previewUrl) {
      oriBtn = document.createElement('button');
      oriBtn.className = 'btn btn-ghost lb-ori';
      oriBtn.type = 'button';
      oriBtn.textContent = '查看原图（大文件）';
      oriBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        teardownLive();
        stageEl.innerHTML = '';
        const w = document.createElement('div');
        w.className = 'lb-media-wrap';
        w.style.setProperty('--lb-in-x', '0px');
        w.style.setProperty('--lb-in-y', '30px');
        const ori = document.createElement('img');
        ori.className = 'lb-media lb-progressive';
        ori.alt = '原图';
        ori.src = item.url;
        w.appendChild(ori);
        stageEl.appendChild(w);
        resetZoom();
        ori.addEventListener('load', hideLoader, { once: true });
        showLoader();
      });
      stageEl.appendChild(oriBtn);
    }

    stageEl.appendChild(wrap);
    syncLiveUi();
    applyTransform();
  }

  let slowTimer = null;

  function showLoader() {
    const l = overlay.querySelector('#lb-loader');
    if (!l) return;
    const note = l.querySelector('.lb-loader-note');
    if (note) note.hidden = true;
    l.style.display = 'flex';

    /* 5 秒还没加载完就说明一句，超过再久用户也知道不是卡死 */
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      if (!overlay || !l.isConnected || l.style.display === 'none') return;
      if (note) note.hidden = false;
    }, 5000);
  }

  function hideLoader() {
    clearTimeout(slowTimer);
    const l = overlay.querySelector('#lb-loader');
    if (!l) return;
    const note = l.querySelector('.lb-loader-note');
    if (note) note.hidden = true;
    l.style.display = 'none';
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
      case 'l': case 'L': toggleLive(); break;
      case ' ': if (liveActive) { e.preventDefault(); togglePause(); } break;
    }
  }

  function onWheel(e) {
    if (!overlay) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale(scale * delta, { x: e.clientX, y: e.clientY });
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
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const d = dist(t0, t1);
      /* 用相邻两次的距离比：若一直除初始距离，连乘会让双指缩放快得离谱 */
      const factor = d / touchStart.pin;
      touchStart.pin = d;
      setScale(scale * factor, { x: (t0.clientX + t1.clientX) / 2, y: (t0.clientY + t1.clientY) / 2 });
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
