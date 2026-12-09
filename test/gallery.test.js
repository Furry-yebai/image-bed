'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { openDatabase, migrateFromJson } = require('../src/db');
const createGallery = require('../src/gallery');

function tempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ib-gal-'));
}

function seed(gallery, count, startTs = 1700000000000) {
  for (let i = 0; i < count; i++) {
    gallery.add({
      id: `id${String(i).padStart(3, '0')}`,
      type: 'image',
      category: i % 3 === 0 ? '风景' : '',
      createdAt: startTs + i * 1000,
      size: 100,
      width: 1200,
      height: 800,
      hdr: false,
      ultraHd: false,
      files: [{ kind: 'still', path: `2026/01/id${i}.jpg`, ext: '.jpg', size: 100 }]
    });
  }
}

function walk(gallery, order, limit) {
  const seen = [];
  let cursor = null;
  for (let i = 0; i < 200; i++) {
    const page = gallery.listAfter(cursor, limit, order);
    seen.push(...page.items.map((r) => r.id));
    if (!page.hasMore) break;
    cursor = page.nextCursor;
  }
  return seen;
}

test('CRUD 与统计', () => {
  const dir = tempDataDir();
  const db = openDatabase(path.join(dir, 'index.db'));
  const gallery = createGallery(db);

  gallery.add({
    id: 'a1',
    type: 'image',
    category: '生活',
    createdAt: 1700000000000,
    size: 10,
    width: 100,
    height: 80,
    hdr: true,
    ultraHd: false,
    files: [{ kind: 'still', path: 'x.jpg', ext: '.jpg', size: 10 }]
  });

  const got = gallery.get('a1');
  assert.equal(got.category, '生活');
  assert.equal(got.hdr, true);
  assert.equal(got.files.length, 1);

  gallery.update('a1', { type: 'live', category: '' });
  assert.equal(gallery.get('a1').type, 'live');
  assert.equal(gallery.get('a1').category, '');

  gallery.add({ id: 'a2', type: 'image', createdAt: 1700000001000, files: [] });
  assert.deepEqual(gallery.stats(), { total: 2, images: 1, live: 1 });

  assert.equal(gallery.remove('a2'), true);
  assert.equal(gallery.remove('a2'), false);
  assert.equal(gallery.count(), 1);

  gallery.setCategory('', '其他');
  assert.equal(gallery.get('a1').category, '其他');
  assert.equal(gallery.countByCategory('其他'), 1);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('游标分页：desc/asc 全量遍历不缺不重', () => {
  const dir = tempDataDir();
  const db = openDatabase(path.join(dir, 'index.db'));
  const gallery = createGallery(db);
  seed(gallery, 60);

  for (const order of ['desc', 'asc']) {
    for (const limit of [1, 7, 24, 60, 100]) {
      const seen = walk(gallery, order, limit);
      assert.equal(seen.length, 60, `${order} limit=${limit} 条数`);
      assert.equal(new Set(seen).size, 60, `${order} limit=${limit} 无重复`);
      const expected = order === 'asc'
        ? Array.from({ length: 60 }, (_, i) => `id${String(i).padStart(3, '0')}`)
        : Array.from({ length: 60 }, (_, i) => `id${String(59 - i).padStart(3, '0')}`);
      assert.deepEqual(seen, expected, `${order} limit=${limit} 顺序`);
    }
  }

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('游标指向的记录被删除后仍能正确续页', () => {
  const dir = tempDataDir();
  const db = openDatabase(path.join(dir, 'index.db'));
  const gallery = createGallery(db);
  seed(gallery, 30);

  const page1 = gallery.listAfter(null, 5, 'desc');
  const cursor = page1.nextCursor;
  const page2 = gallery.listAfter(cursor, 5, 'desc');
  const page2First = page2.items[0].id;

  const victimId = cursor.split('.')[1];
  gallery.remove(victimId);

  const after = gallery.listAfter(cursor, 5, 'desc');
  assert.equal(after.items[0].id, page2First, '续页从原位置继续');
  assert.notEqual(after.items[0].id, 'id029', '不应回到第一页');

  const rest = [];
  let c = cursor;
  for (let i = 0; i < 50; i++) {
    const p = gallery.listAfter(c, 5, 'desc');
    rest.push(...p.items.map((r) => r.id));
    if (!p.hasMore) break;
    c = p.nextCursor;
  }
  assert.equal(new Set(rest).size, rest.length, '整轮无重复');
  assert.ok(!rest.includes(victimId), '已删除记录不再出现');

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('legacy 纯 id 游标兼容', () => {
  const dir = tempDataDir();
  const db = openDatabase(path.join(dir, 'index.db'));
  const gallery = createGallery(db);
  seed(gallery, 10);

  const page = gallery.listAfter('id005', 3, 'desc');
  assert.equal(page.items[0].id, 'id004');

  const gone = gallery.listAfter('not-exist', 3, 'desc');
  assert.equal(gone.items[0].id, 'id009', '未知游标退化为首页');

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('createdAt 相同的记录按 id 稳定排序', () => {
  const dir = tempDataDir();
  const db = openDatabase(path.join(dir, 'index.db'));
  const gallery = createGallery(db);
  for (const id of ['c', 'a', 'b']) {
    gallery.add({ id, createdAt: 1700000000000, files: [] });
  }
  const first = walk(gallery, 'desc', 2);
  const second = walk(gallery, 'desc', 2);
  assert.deepEqual(first, second, '分页稳定');
  assert.equal(new Set(first).size, 3);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('从旧 JSON 数据迁移并留下备份', () => {
  const dir = tempDataDir();
  fs.writeFileSync(
    path.join(dir, 'index.json'),
    JSON.stringify({
      records: [
        { id: 'old1', type: 'image', category: '人物', createdAt: 1700000000000, size: 5, width: 10, height: 10, hdr: false, files: [{ kind: 'still', path: 'a.jpg', ext: '.jpg', size: 5 }] },
        { id: 'old2', type: 'live', category: '', createdAt: 1700000001000, size: 9, files: [{ kind: 'still', path: 'b.jpg', ext: '.jpg', size: 5 }] }
      ]
    })
  );
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify({ categories: ['风景', '人物'] }));

  const db = openDatabase(path.join(dir, 'index.db'));
  const result = migrateFromJson(db, dir);

  assert.equal(result.records, 2);
  assert.equal(result.categories, 2);
  assert.equal(result.skipped, undefined);

  const gallery = createGallery(db);
  assert.equal(gallery.count(), 2);
  assert.equal(gallery.get('old1').category, '人物');
  assert.equal(gallery.get('old2').type, 'live');

  const backups = fs.readdirSync(dir).filter((n) => n.includes('.migrated-'));
  assert.equal(backups.length, 2, '两个 JSON 均已备份');
  assert.ok(!fs.existsSync(path.join(dir, 'index.json')));

  const again = migrateFromJson(db, dir);
  assert.equal(again.skipped, true, '第二次迁移被跳过');
  assert.equal(gallery.count(), 2);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('损坏的 JSON 不会被静默丢弃', () => {
  const dir = tempDataDir();
  fs.writeFileSync(path.join(dir, 'index.json'), '{ 这不是合法 JSON');

  const db = openDatabase(path.join(dir, 'index.db'));
  const result = migrateFromJson(db, dir);

  assert.equal(result.ok, false, '应报告迁移失败');
  assert.ok(fs.existsSync(path.join(dir, 'index.json')), '原文件保留');

  const retry = migrateFromJson(db, dir);
  assert.equal(retry.skipped, undefined, '未标记为已迁移，下次启动仍会重试');
  assert.equal(createGallery(db).count(), 0);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
