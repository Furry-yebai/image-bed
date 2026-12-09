'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'image',
  category TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  hdr INTEGER NOT NULL DEFAULT 0,
  ultra_hd INTEGER NOT NULL DEFAULT 0,
  files TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS categories (
  name TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX IF NOT EXISTS idx_images_desc ON images(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_images_asc ON images(created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_images_category ON images(category, created_at DESC, id DESC);
`;

const DEFAULTS = ['风景', '人物', '生活', '其他'];

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(SCHEMA);
  return db;
}

function readMeta(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

function writeMeta(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function backupFile(filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = `${filePath}.migrated-${stamp}`;
  try {
    fs.renameSync(filePath, target);
    return target;
  } catch {
    return null;
  }
}

function importRecords(db, jsonPath) {
  if (!fs.existsSync(jsonPath)) return { count: 0, ok: true, found: false };
  let records = [];
  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (Array.isArray(data.records)) records = data.records;
  } catch (e) {
    console.error(`[db] ${path.basename(jsonPath)} 解析失败，保留原文件不迁移: ${e.message}`);
    return { count: 0, ok: false, found: true };
  }

  const insert = db.prepare(
    `INSERT OR REPLACE INTO images (id, type, category, created_at, size, width, height, hdr, ultra_hd, files)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let n = 0;
  const tx = db.transaction((rows) => {
    for (const r of rows) {
      if (!r || typeof r.id !== 'string') continue;
      insert.run(
        r.id,
        r.type === 'live' ? 'live' : 'image',
        typeof r.category === 'string' ? r.category : '',
        typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
        Number.isFinite(r.size) ? r.size : 0,
        Number.isFinite(r.width) ? r.width : null,
        Number.isFinite(r.height) ? r.height : null,
        r.hdr ? 1 : 0,
        r.ultraHd ? 1 : 0,
        JSON.stringify(Array.isArray(r.files) ? r.files : [])
      );
      n += 1;
    }
  });
  tx(records);
  return { count: n, ok: true, found: true };
}

function importCategories(db, jsonPath) {
  if (!fs.existsSync(jsonPath)) return { count: 0, ok: true, found: false };
  let names = [];
  try {
    const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (Array.isArray(data.categories)) names = data.categories;
  } catch (e) {
    console.error(`[db] ${path.basename(jsonPath)} 解析失败，保留原文件不迁移: ${e.message}`);
    return { count: 0, ok: false, found: true };
  }
  const insert = db.prepare('INSERT OR IGNORE INTO categories (name, position) VALUES (?, ?)');
  let n = 0;
  const tx = db.transaction((rows) => {
    rows.forEach((name, i) => {
      if (typeof name === 'string' && name.trim()) {
        insert.run(name.trim(), i);
        n += 1;
      }
    });
  });
  tx(names);
  return { count: n, ok: true, found: true };
}

function seedCategories(db) {
  if (readMeta(db, 'categories_seeded') === '1') return;
  const insert = db.prepare('INSERT OR IGNORE INTO categories (name, position) VALUES (?, ?)');
  const tx = db.transaction(() => {
    DEFAULTS.forEach((name, i) => insert.run(name, i));
    writeMeta(db, 'categories_seeded', 1);
  });
  tx();
}

function migrateFromJson(db, dataDir) {
  const recordFile = path.join(dataDir, 'index.json');
  const categoryFile = path.join(dataDir, 'categories.json');

  if (readMeta(db, 'json_imported') === '1') {
    seedCategories(db);
    return { records: 0, categories: 0, skipped: true };
  }

  let records = { count: 0, ok: true, found: false };
  let categories = { count: 0, ok: true, found: false };

  const tx = db.transaction(() => {
    records = importRecords(db, recordFile);
    categories = importCategories(db, categoryFile);

    const hasCategories = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c > 0;
    if (!hasCategories) seedCategories(db);
    else writeMeta(db, 'categories_seeded', 1);

    if (records.ok && categories.ok) writeMeta(db, 'json_imported', 1);
  });
  tx();

  const movedRecord = records.ok && records.found ? backupFile(recordFile) : null;
  const movedCategory = categories.ok && categories.found ? backupFile(categoryFile) : null;

  if (records.ok && categories.ok && (records.count || categories.count)) {
    console.log(`[db] 已从 JSON 迁移 ${records.count} 条图片记录、${categories.count} 个分类`);
    if (movedRecord) console.log(`[db] 原文件已备份为 ${path.basename(movedRecord)}`);
    if (movedCategory) console.log(`[db] 分类文件已备份为 ${path.basename(movedCategory)}`);
  }

  return { records: records.count, categories: categories.count, ok: records.ok && categories.ok };
}

module.exports = { openDatabase, migrateFromJson, SCHEMA, DEFAULTS };
