/* ============================================================
   液态玻璃折射
   参考 Aceternity Liquid Glass 的物理配方：
   1. 按圆角矩形的内部距离场求"穹顶"斜率 φ(d)
   2. 用斯涅尔定律算出边缘处的折射偏移，写成 R/G 位移贴图（128 为中性）
   3. 贴图交给 feImage → feDisplacementMap，作为 backdrop-filter 使用
   4. 色散：R/G/B 三通道用不同 scale 位移后叠加，形成边缘彩边
   Chromium 之外（Safari/Firefox）自动退回 CSS 磨砂。
   ============================================================ */

(function () {
  'use strict';

  var DPR_CAP = 1.75;
  var MAX_PIXELS = 2600000; /* 单元素贴图上限，超过则降采样 */
  var CACHE_LIMIT = 36;

  var cache = new Map(); /* 几何签名 → { id, url, key } */
  var queue = [];
  var pumping = false;
  var defs = null;
  var seq = 0;

  function supportsRefraction() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-transparency: reduce)').matches) return false;
    var ua = navigator.userAgent || '';
    if (/Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua)) return false;
    try {
      return !!(CSS.supports && (
        CSS.supports('backdrop-filter', 'url(#x)') ||
        CSS.supports('-webkit-backdrop-filter', 'url(#x)')
      ));
    } catch (e) {
      return false;
    }
  }

  var ENABLED = supportsRefraction();
  if (!ENABLED) document.documentElement.classList.add('no-lens');

  /* ---------- 几何与光学 ---------- */

  /** 圆角矩形的有符号距离，内部为负 */
  function sdRoundedBox(px, py, halfW, halfH, r) {
    var qx = Math.abs(px) - halfW + r;
    var qy = Math.abs(py) - halfH + r;
    var outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    var inside = Math.min(Math.max(qx, qy), 0);
    return inside + outside - r;
  }

  /** 穹顶斜率 → 折射角差；x=0 在边缘，1 在中心 */
  function bendFromDepth(x) {
    var u = 1 - Math.min(1, Math.max(0, x));
    var u3 = u * u * u;
    var denom = Math.pow(1 - u3 * u, 0.75);
    if (denom < 1e-6) return 0;
    var thetaI = Math.atan(Math.min(u3 / denom, 8));
    var sinT = Math.sin(thetaI) / 1.5;
    if (sinT >= 1) return Math.sin(thetaI);
    return Math.sin(thetaI - Math.asin(sinT));
  }

  /** φ(d)：沿边缘向内的累积折射量 */
  function buildPhiTable(bevelPx) {
    var n = Math.max(1, Math.ceil(bevelPx));
    var phi = new Float32Array(n + 1);
    for (var d = 1; d <= n; d++) phi[d] = phi[d - 1] + bendFromDepth(d / n);
    return phi;
  }

  function samplePhi(phi, depth) {
    var max = phi.length - 1;
    if (depth <= 0) return phi[0];
    if (depth >= max) return phi[max];
    var i = Math.floor(depth);
    var f = depth - i;
    return phi[i] * (1 - f) + phi[i + 1] * f;
  }

  function computeDisplacement(o) {
    var dpr = o.dpr;
    var gain = 1.35;
    var W = Math.max(1, Math.round(o.width * dpr));
    var H = Math.max(1, Math.round(o.height * dpr));
    var halfW = W / 2;
    var halfH = H / 2;
    var r = Math.min(o.radius * dpr, halfW, halfH);
    var bevel = Math.max(1, o.bevelDepth * dpr);
    var phi = buildPhiTable(bevel);

    var field = new Float32Array(W * H);
    var x, y, d;
    for (y = 0; y < H; y++) {
      var py = y - halfH + 0.5;
      var row = y * W;
      for (x = 0; x < W; x++) {
        d = sdRoundedBox(x - halfW + 0.5, py, halfW, halfH, r);
        field[row + x] = d > 0 ? 0 : samplePhi(phi, Math.min(bevel, -d));
      }
    }

    var data = new Uint8ClampedArray(W * H * 4);
    for (y = 0; y < H; y++) {
      var py2 = y - halfH + 0.5;
      var row2 = y * W;
      var y0 = Math.max(0, y - 1);
      var y1 = Math.min(H - 1, y + 1);
      for (x = 0; x < W; x++) {
        var i = (row2 + x) << 2;
        d = sdRoundedBox(x - halfW + 0.5, py2, halfW, halfH, r);
        if (d > 0) {
          data[i] = data[i + 1] = data[i + 2] = 128;
          data[i + 3] = 0;
          continue;
        }
        var x0 = Math.max(0, x - 1);
        var x1 = Math.min(W - 1, x + 1);
        var dx = (field[row2 + x1] - field[row2 + x0]) / (x1 - x0 || 1);
        var dy = (field[y1 * W + x] - field[y0 * W + x]) / (y1 - y0 || 1);
        /* 限幅，避免边缘像素折叠加叠 */
        dx = Math.max(-1, Math.min(1, dx * gain));
        dy = Math.max(-1, Math.min(1, dy * gain));
        data[i] = 128 + dx * 127;
        data[i + 1] = 128 + dy * 127;
        data[i + 2] = 128;
        data[i + 3] = 255;
      }
    }
    return { data: data, width: W, height: H };
  }

  function buildFilterSvg(o) {
    var pad = Math.ceil(o.scale + o.aberration + 4);
    var px = (pad / Math.max(1, o.width)) * 100;
    var py = (pad / Math.max(1, o.height)) * 100;
    var region = 'x="-' + px.toFixed(3) + '%" y="-' + py.toFixed(3) + '%" width="' +
      (100 + 2 * px).toFixed(3) + '%" height="' + (100 + 2 * py).toFixed(3) + '%"';

    var map = '<feImage href="' + o.mapUrl + '" x="0" y="0" width="' + o.width +
      '" height="' + o.height + '" preserveAspectRatio="none" result="map"/>';

    function displace(s, result) {
      return '<feDisplacementMap in="SourceGraphic" in2="map" scale="' + s +
        '" xChannelSelector="R" yChannelSelector="G" result="' + result + '"/>';
    }

    var body;
    if (o.aberration <= 0) {
      body = displace(o.scale, 'rgb');
    } else {
      body =
        displace(o.scale + o.aberration, 'dispR') +
        '<feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red"/>' +
        displace(o.scale, 'dispG') +
        '<feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green"/>' +
        displace(Math.max(0, o.scale - o.aberration), 'dispB') +
        '<feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue"/>' +
        '<feBlend in="red" in2="green" mode="screen" result="rg"/>' +
        '<feBlend in="rg" in2="blue" mode="screen" result="rgb"/>';
    }

    return '<filter id="' + o.id + '" color-interpolation-filters="sRGB" ' + region + '>' +
      map + body +
      '<feGaussianBlur in="rgb" stdDeviation="' + o.frost + '"/></filter>';
  }

  function ensureDefs() {
    if (defs && defs.isConnected) return defs;
    defs = document.createElement('div');
    defs.id = 'lg-defs';
    defs.setAttribute('aria-hidden', 'true');
    defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    defs.appendChild(svg);
    document.body.appendChild(defs);
    return defs;
  }

  /* ---------- 元素配置 ---------- */

  function num(el, name, fallback) {
    var v = el.getAttribute('data-glass-' + name);
    if (v === null || v === '') return fallback;
    var n = parseFloat(v);
    return isFinite(n) ? n : fallback;
  }

  function readGeometry(el) {
    var rect = el.getBoundingClientRect();
    var w = Math.round(rect.width);
    var h = Math.round(rect.height);
    if (w < 16 || h < 12) return null;

    var cs = getComputedStyle(el);
    var radius = parseFloat(cs.borderTopLeftRadius) || 0;
    radius = Math.min(radius, Math.min(w, h) / 2);

    /* 默认值对齐 DialKit：pill / scale 26 / aberration 16.5 / bevel 60 / frost 0 / tint 0.04 */
    var bevel = num(el, 'bevel', 60);
    bevel = Math.max(1, Math.min(bevel, Math.min(w, h) / 2));

    var scale = num(el, 'scale', 26);
    var aberration = num(el, 'aberration', 16.5);
    var frost = num(el, 'frost', 0);
    var tint = num(el, 'tint', 0.04);

    var dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    while (w * dpr * h * dpr > MAX_PIXELS && dpr > 0.6) dpr *= 0.8;

    return {
      width: w, height: h, radius: Math.round(radius * 10) / 10,
      bevelDepth: Math.round(bevel * 10) / 10,
      scale: scale, aberration: aberration, frost: frost, tint: tint,
      dpr: Math.round(dpr * 100) / 100
    };
  }

  function signature(g) {
    return g.width + 'x' + g.height + '|' + g.radius + '|' + g.bevelDepth + '|' +
      g.scale + '|' + g.aberration + '|' + g.frost + '|' + g.dpr;
  }

  function evictIfNeeded() {
    while (cache.size > CACHE_LIMIT) {
      var firstKey = cache.keys().next().value;
      var item = cache.get(firstKey);
      cache.delete(firstKey);
      if (item) {
        try { URL.revokeObjectURL(item.url); } catch (e) {}
        var node = document.getElementById(item.id);
        if (node && node.parentNode) node.parentNode.removeChild(node);
      }
    }
  }

  /* 折射链：frost 为 0 时不加 blur，保持透镜的清晰与彩边 */
  function chain(id, frost) {
    var base = 'url(#' + id + ') saturate(1.6) brightness(1.03)';
    return frost > 0 ? 'url(#' + id + ') blur(' + frost + 'px) saturate(1.6) brightness(1.03)' : base;
  }

  function paintTint(el, geo) {
    var tint = geo.tint;
    /* data-glass-tone 可显式指定底色：灯箱控件在浅色主题下也是深色玻璃 */
    var tone = el.getAttribute('data-glass-tone');
    if (!tone) {
      tone = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }
    if (tone === 'dark') {
      el.style.backgroundColor = 'rgba(18, 24, 33, ' + Math.min(0.86, 0.3 + tint) + ')';
    } else if (tone === 'light') {
      el.style.backgroundColor = 'rgba(255, 255, 255, ' + tint + ')';
    } else {
      /* 深色主题的普通面板：略亮的深灰，否则会和背景糊成一片 */
      el.style.backgroundColor = 'rgba(26, 30, 36, ' + Math.min(0.92, 0.52 + tint * 0.42) + ')';
    }
  }

  function apply(el, geo) {
    var key = signature(geo);
    var hit = cache.get(key);
    if (hit) {
      el._glassGeo = geo;
      el.style.webkitBackdropFilter = chain(hit.id, geo.frost);
      el.style.backdropFilter = el.style.webkitBackdropFilter;
      paintTint(el, geo);
      el.setAttribute('data-glass-state', 'lens');
      return;
    }

    var map = computeDisplacement(geo);
    var canvas = document.createElement('canvas');
    canvas.width = map.width;
    canvas.height = map.height;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(map.data, map.width, map.height), 0, 0);

    canvas.toBlob(function (blob) {
      if (!blob || !el.isConnected) return;
      var url = URL.createObjectURL(blob);
      var id = 'lg-' + (++seq).toString(36) + '-' + Date.now().toString(36);

      var holder = ensureDefs();
      var svg = holder.firstChild;
      var doc = new DOMParser().parseFromString(
        '<svg xmlns="http://www.w3.org/2000/svg">' +
        buildFilterSvg({
          id: id, mapUrl: url, width: geo.width, height: geo.height,
          scale: geo.scale, aberration: geo.aberration, frost: geo.frost
        }) + '</svg>', 'image/svg+xml');
      var filter = doc.documentElement.firstChild;
      if (filter) svg.appendChild(document.importNode(filter, true));

      cache.set(key, { id: id, url: url });
      evictIfNeeded();

      el._glassGeo = geo;
      el.style.webkitBackdropFilter = chain(id, geo.frost);
      el.style.backdropFilter = el.style.webkitBackdropFilter;
      paintTint(el, geo);
      el.setAttribute('data-glass-state', 'lens');
    }, 'image/png');
  }

  /* ---------- 调度 ---------- */

  function enqueue(el) {
    for (var i = 0; i < queue.length; i++) if (queue[i] === el) return;
    queue.push(el);
    pump();
  }

  function pump() {
    if (pumping || !queue.length) return;
    pumping = true;
    var run = function () {
      var el = queue.shift();
      pumping = false;
      if (el && el.isConnected && ENABLED) {
        var geo = readGeometry(el);
        if (geo) apply(el, geo);
        else el.removeAttribute('data-glass-state');
      }
      if (queue.length) pump();
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 400 });
    else setTimeout(run, 24);
  }

  var ro = null;
  var timers = new WeakMap();

  function watch(el) {
    if (!ro) {
      ro = new ResizeObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var target = entries[i].target;
          clearTimeout(timers.get(target));
          timers.set(target, setTimeout(function () { enqueue(target); }, 160));
        }
      });
    }
    ro.observe(el);
  }

  function enhance(root) {
    var scope = root || document;
    var list = scope.querySelectorAll('[data-glass]');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.getAttribute('data-glass-state')) continue;
      el.setAttribute('data-glass-state', 'pending');
      watch(el);
      enqueue(el);
    }
  }

  function refresh() {
    document.querySelectorAll('[data-glass]').forEach(function (el) {
      el.removeAttribute('data-glass-state');
    });
    enhance(document);
  }

  /* 新增节点（顶栏、提示、弹窗）就自动接管；卡片等无标记节点不参与 */
  if (ENABLED) {
    var mo = new MutationObserver(function (records) {
      var found = false;
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType !== 1) continue;
          if (node.matches && (node.matches('[data-glass]') || node.querySelector('[data-glass]'))) {
            found = true;
          }
        }
      }
      if (found) enhance(document);
    });

    var start = function () {
      if (!document.body) return;
      mo.observe(document.body, { childList: true, subtree: true });
      enhance(document);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    window.addEventListener('load', function () { enhance(document); });
  }

  /* 换主题后重新取底色，避免深色下仍是浅色玻璃 */
  document.addEventListener('themechange', function () {
    document.querySelectorAll('[data-glass][data-glass-state=lens]').forEach(function (el) {
      if (el._glassGeo) paintTint(el, el._glassGeo);
    });
  });

  window.Glass = { enhance: enhance, refresh: refresh, enabled: ENABLED };
})();
