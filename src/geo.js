'use strict';

/* 登录地区识别：拿公网 IP 查城市。
   只有两条规则要守住：
   1. 永远不阻塞登录 —— 查不到就是空字符串；
   2. 内网 / 保留地址不发请求，直接标"内网地址"。 */

const net = require('net');

const CACHE_MAX = 800;
const DEFAULT_TTL = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT = 2500;

/** ::ffff:1.2.3.4 → 1.2.3.4；去掉 IPv6 的 scope id */
function normalize(raw) {
  let ip = typeof raw === 'string' ? raw.trim() : '';
  if (!ip) return '';
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7);
  const pct = ip.indexOf('%');
  if (pct > 0) ip = ip.slice(0, pct);
  return ip;
}

function kindOf(ip) {
  if (!ip) return 'invalid';
  if (net.isIPv4(ip)) {
    const o = ip.split('.').map(Number);
    if (o[0] === 0 || o[0] === 10 || o[0] === 127) return 'private';
    if (o[0] === 192 && o[1] === 168) return 'private';
    if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return 'private';
    if (o[0] === 169 && o[1] === 254) return 'private';
    if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return 'private';
    return 'v4';
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return 'private';
    if (/^f[cd]/.test(s)) return 'private';
    if (/^fe[89ab]/.test(s)) return 'private';
    return 'v6';
  }
  return 'invalid';
}

/** "浙江省 杭州市"；region 与 city 同名时只留一个 */
function composeLabel(region, city, country) {
  const parts = [region, city].filter(Boolean);
  const uniq = parts.filter((p, i) => parts.indexOf(p) === i);
  if (!uniq.length) return country || '';
  return uniq.join(' ');
}

function createGeo(config, options = {}) {
  /* 用 === undefined 判断：显式传 null 表示"不联网"，测试要用到 */
  const fetchImpl = options.fetchImpl === undefined ? global.fetch : options.fetchImpl;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT;
  const ttlMs = options.ttlMs || DEFAULT_TTL;
  const now = options.now || Date.now;

  const cache = new Map();
  const inflight = new Map();

  /** 后台开关；未配置时默认开启 */
  function enabled() {
    const g = config && config.security && config.security.geoLookup;
    if (!g) return true;
    return g.enabled !== false;
  }

  async function getJson(url) {
    if (typeof fetchImpl !== 'function') return null;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    if (timer && typeof timer.unref === 'function') timer.unref();
    try {
      const res = await fetchImpl(url, {
        signal: ctrl ? ctrl.signal : undefined,
        headers: { Accept: 'application/json', 'User-Agent': 'image-bed/geo' }
      });
      if (!res || !res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* 两家轮流用：ip-api 中文更好但只有 IPv4；ipwho.is 支持双栈 */
  async function viaIpApi(ip) {
    const url = `http://ip-api.com/json/${encodeURIComponent(ip)}?lang=zh-CN&fields=status,country,regionName,city,isp`;
    const data = await getJson(url);
    if (!data || data.status !== 'success') return null;
    return {
      country: data.country || '',
      region: data.regionName || '',
      city: data.city || '',
      isp: data.isp || ''
    };
  }

  async function viaIpWho(ip) {
    const data = await getJson(`https://ipwho.is/${encodeURIComponent(ip)}`);
    if (!data || data.success === false) return null;
    return {
      country: data.country || '',
      region: data.region || '',
      city: data.city || '',
      isp: (data.connection && data.connection.isp) || ''
    };
  }

  async function viaIpApiCo(ip) {
    const data = await getJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
    if (!data || data.error) return null;
    return {
      country: data.country_name || '',
      region: data.region || '',
      city: data.city || '',
      isp: data.org || ''
    };
  }

  async function queryV4(ip) {
    return (await viaIpApi(ip)) || viaIpWho(ip);
  }

  async function queryV6(ip) {
    return (await viaIpWho(ip)) || viaIpApiCo(ip);
  }

  async function lookup(rawIp) {
    const ip = normalize(rawIp);
    const kind = kindOf(ip);
    if (kind === 'private') return { ok: true, label: '内网地址', isp: '', private: true };
    if (kind === 'invalid') return { ok: false, label: '', isp: '' };

    const hit = cache.get(ip);
    if (hit && now() - hit.at < ttlMs) return { ...hit.value, cached: true };

    if (inflight.has(ip)) return inflight.get(ip);

    const task = (async () => {
      const data = kind === 'v4' ? await queryV4(ip) : await queryV6(ip);
      const value = data
        ? {
            ok: true,
            label: composeLabel(data.region, data.city, data.country),
            country: data.country,
            region: data.region,
            city: data.city,
            isp: data.isp
          }
        : { ok: false, label: '', isp: '' };

      if (value.ok) {
        cache.set(ip, { at: now(), value });
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      }
      return value;
    })();

    inflight.set(ip, task);
    try {
      return await task;
    } finally {
      inflight.delete(ip);
    }
  }

  /** 同步取缓存里的地区（用于封禁列表这类不想等网络的地方） */
  function cachedLabel(rawIp) {
    const ip = normalize(rawIp);
    if (kindOf(ip) === 'private') return '内网地址';
    const hit = cache.get(ip);
    if (!hit || now() - hit.at >= ttlMs) return '';
    return hit.value.label || '';
  }

  /** 预热缓存，失败就算了 */
  function ensure(rawIp) {
    if (!enabled()) return;
    const ip = normalize(rawIp);
    if (!ip || cachedLabel(ip)) return;
    lookup(ip).catch(() => {});
  }

  /** 给一条登录日志补地区：异步、失败留空 */
  function attach(entry) {
    if (!entry || !entry.ip || entry.region || entry.geoPending) return;
    if (!enabled()) return;
    entry.geoPending = true;
    lookup(entry.ip)
      .then((r) => {
        entry.region = r.ok ? r.label : '';
      })
      .catch(() => {
        entry.region = '';
      })
      .finally(() => {
        entry.geoPending = false;
      });
  }

  return { lookup, attach, ensure, cachedLabel, enabled, normalize, kindOf, cache };
}

module.exports = { createGeo, normalize, kindOf, composeLabel };
