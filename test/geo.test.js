'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { createGeo, normalize, kindOf, composeLabel } = require('../src/geo');

function makeConfig(enabled = true) {
  return { security: { geoLookup: { enabled } } };
}

/** 记录请求的假 fetch，按 url 返回预设 JSON */
function fakeFetch(payloads) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    const key = String(url).includes('ip-api.com') ? 'v4' : 'v6';
    const body = payloads[key];
    if (body === 'throw') throw new Error('network down');
    if (!body) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

test('内网地址不发请求，直接标内网', async () => {
  const fetchImpl = fakeFetch({});
  const geo = createGeo(makeConfig(), { fetchImpl });
  for (const ip of ['127.0.0.1', '::1', '::ffff:172.19.0.1', '192.168.1.3', '10.0.0.5', 'fd00::1']) {
    const r = await geo.lookup(ip);
    assert.equal(r.ok, true, ip);
    assert.equal(r.label, '内网地址', ip);
  }
  assert.equal(fetchImpl.calls.length, 0, '内网不应发起任何请求');
});

test('IPv4 用 ip-api 取中文地区，并命中缓存', async () => {
  const fetchImpl = fakeFetch({
    v4: { status: 'success', country: '中国', regionName: '浙江省', city: '杭州市', isp: '电信' }
  });
  const geo = createGeo(makeConfig(), { fetchImpl });

  const first = await geo.lookup('203.0.113.9');
  assert.equal(first.ok, true);
  assert.equal(first.label, '浙江省 杭州市');
  assert.equal(first.isp, '电信');
  assert.match(fetchImpl.calls[0], /ip-api\.com/);
  assert.match(fetchImpl.calls[0], /lang=zh-CN/);

  const second = await geo.lookup('203.0.113.9');
  assert.equal(second.cached, true);
  assert.equal(fetchImpl.calls.length, 1, '第二次应走缓存');
});

test('IPv6 走 ipwho.is，region 与 city 相同时不重复', async () => {
  const fetchImpl = fakeFetch({
    v6: { success: true, country: 'Japan', region: 'Tokyo', city: 'Tokyo', connection: { isp: 'NTT' } }
  });
  const geo = createGeo(makeConfig(), { fetchImpl });
  const r = await geo.lookup('2400:3200::1');
  assert.equal(r.ok, true);
  assert.equal(r.label, 'Tokyo');
  assert.match(fetchImpl.calls[0], /ipwho\.is/);
});

test('查询失败与网络异常都只返回空，不抛错', async () => {
  const failing = createGeo(makeConfig(), {
    fetchImpl: fakeFetch({ v4: { status: 'fail', message: 'reserved range' } })
  });
  assert.deepEqual((await failing.lookup('203.0.113.10')).ok, false);

  const down = createGeo(makeConfig(), { fetchImpl: fakeFetch({ v4: 'throw' }) });
  const r = await down.lookup('203.0.113.11');
  assert.equal(r.ok, false);
  assert.equal(r.label, '');

  const noFetch = createGeo(makeConfig(), { fetchImpl: null });
  assert.equal((await noFetch.lookup('203.0.113.12')).ok, false);
});

test('关闭后 attach 不发请求', async () => {
  const fetchImpl = fakeFetch({ v4: { status: 'success', regionName: 'A', city: 'B' } });
  const geo = createGeo(makeConfig(false), { fetchImpl });
  const entry = { ip: '203.0.113.13', region: '' };
  geo.attach(entry);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(entry.region, '');
  assert.equal(geo.enabled(), false);
});

test('attach 异步补上地区，cachedLabel 能同步读到', async () => {
  const fetchImpl = fakeFetch({
    v4: { status: 'success', regionName: '广东省', city: '深圳市' }
  });
  const geo = createGeo(makeConfig(), { fetchImpl });
  const entry = { ip: '203.0.113.14', region: '' };
  geo.attach(entry);
  assert.equal(entry.geoPending, true);

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(entry.region, '广东省 深圳市');
  assert.equal(entry.geoPending, false);
  assert.equal(geo.cachedLabel('203.0.113.14'), '广东省 深圳市');
  assert.equal(geo.cachedLabel('203.0.113.15'), '');
});

test('辅助函数：地址归一化与标签拼接', () => {
  assert.equal(normalize('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(normalize('fe80::1%eth0'), 'fe80::1');
  assert.equal(kindOf('100.64.1.1'), 'private');
  assert.equal(kindOf('8.8.8.8'), 'v4');
  assert.equal(kindOf('2400:3200::1'), 'v6');
  assert.equal(kindOf('not-an-ip'), 'invalid');
  assert.equal(composeLabel('浙江省', '杭州市', '中国'), '浙江省 杭州市');
  assert.equal(composeLabel('Tokyo', 'Tokyo', 'Japan'), 'Tokyo');
  assert.equal(composeLabel('', '', '中国'), '中国');
});
