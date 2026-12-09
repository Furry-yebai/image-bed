'use strict';

const COLUMNS = {
  id: 'id',
  type: 'type',
  category: 'category',
  createdAt: 'created_at',
  size: 'size',
  width: 'width',
  height: 'height',
  hdr: 'hdr',
  ultraHd: 'ultra_hd',
  files: 'files'
};

function toRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    category: row.category || '',
    createdAt: row.created_at,
    size: row.size,
    width: row.width,
    height: row.height,
    hdr: !!row.hdr,
    ultraHd: !!row.ultra_hd,
    files: JSON.parse(row.files)
  };
}

function encodeCursor(record) {
  if (!record) return null;
  return `${record.createdAt}.${record.id}`;
}

function decodeCursor(cursor) {
  if (typeof cursor !== 'string' || !cursor) return null;
  const dot = cursor.indexOf('.');
  if (dot === -1) return { ts: null, id: cursor };
  const ts = Number(cursor.slice(0, dot));
  return { ts: Number.isFinite(ts) ? ts : null, id: cursor.slice(dot + 1) };
}

/** 后台筛选条件 → SQL 片段。type: live | hdr | uhd | uncat；q 匹配 id 与分类名 */
function buildWhere(filters = {}) {
  const where = [];
  const args = [];
  const category = typeof filters.category === 'string' ? filters.category.trim() : '';
  if (category) {
    where.push('category = ?');
    args.push(category);
  }
  if (filters.type === 'live') where.push("type = 'live'");
  else if (filters.type === 'hdr') where.push('hdr = 1');
  else if (filters.type === 'uhd') where.push('ultra_hd = 1');
  else if (filters.type === 'uncat') where.push("category = ''");
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  if (q) {
    where.push('(id LIKE ? OR category LIKE ?)');
    args.push(`%${q}%`, `%${q}%`);
  }
  return { where, args };
}

class Gallery {
  constructor(db) {
    this.db = db;
  }

  add(record) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO images (id, type, category, created_at, size, width, height, hdr, ultra_hd, files)
         VALUES (@id, @type, @category, @createdAt, @size, @width, @height, @hdr, @ultraHd, @files)`
      )
      .run({
        id: record.id,
        type: record.type === 'live' ? 'live' : 'image',
        category: record.category || '',
        createdAt: Number.isFinite(record.createdAt) ? record.createdAt : Date.now(),
        size: Number.isFinite(record.size) ? record.size : 0,
        width: Number.isFinite(record.width) ? record.width : null,
        height: Number.isFinite(record.height) ? record.height : null,
        hdr: record.hdr ? 1 : 0,
        ultraHd: record.ultraHd ? 1 : 0,
        files: JSON.stringify(record.files || [])
      });
    return this.get(record.id);
  }

  get(id) {
    return toRecord(this.db.prepare('SELECT * FROM images WHERE id = ?').get(id));
  }

  update(id, patch) {
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(patch || {})) {
      const column = COLUMNS[key];
      if (!column || column === 'id') continue;
      if (key === 'files') {
        sets.push(`${column} = ?`);
        values.push(JSON.stringify(value || []));
      } else if (key === 'hdr' || key === 'ultraHd') {
        sets.push(`${column} = ?`);
        values.push(value ? 1 : 0);
      } else if (column === 'type') {
        sets.push(`${column} = ?`);
        values.push(value === 'live' ? 'live' : 'image');
      } else {
        sets.push(`${column} = ?`);
        values.push(value === undefined ? null : value);
      }
    }
    if (!sets.length) return this.get(id);
    values.push(id);
    const info = this.db.prepare(`UPDATE images SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    if (!info.changes) return null;
    return this.get(id);
  }

  remove(id) {
    const info = this.db.prepare('DELETE FROM images WHERE id = ?').run(id);
    return info.changes > 0;
  }

  /** 改公开 ID（文件名）。磁盘上的文件不动，只换对外地址。 */
  rename(oldId, newId) {
    if (!oldId || !newId || oldId === newId) return this.get(newId || oldId);
    const info = this.db.prepare('UPDATE images SET id = ? WHERE id = ?').run(newId, oldId);
    if (!info.changes) return null;
    return this.get(newId);
  }

  all(order = 'desc') {
    const dir = order === 'asc' ? 'ASC' : 'DESC';
    return this.db
      .prepare(`SELECT * FROM images ORDER BY created_at ${dir}, id ${dir}`)
      .all()
      .map(toRecord);
  }

  *each() {
    for (const row of this.db.prepare('SELECT * FROM images').all()) {
      yield toRecord(row);
    }
  }

  count() {
    return this.db.prepare('SELECT COUNT(*) AS c FROM images').get().c;
  }

  stats() {
    const row = this.db
      .prepare("SELECT COUNT(*) AS total, SUM(type = 'live') AS live FROM images")
      .get();
    const total = row.total || 0;
    const live = row.live || 0;
    return { total, images: total - live, live };
  }

  setCategory(from, to) {
    return this.db.prepare('UPDATE images SET category = ? WHERE category = ?').run(to, from).changes;
  }

  countByCategory(name) {
    return this.db.prepare('SELECT COUNT(*) AS c FROM images WHERE category = ?').get(name).c;
  }

  /** 与 /api/images 的查询参数一一对应，便于算准确的总数 */
  countFiltered(filters = {}) {
    const { where, args } = buildWhere(filters);
    const sql = `SELECT COUNT(*) AS c FROM images${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
    return this.db.prepare(sql).get(...args).c;
  }

  /** 后台概览：总量、体积、类型分布与每个分类的张数 */
  overview() {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(size), 0) AS bytes,
                COALESCE(SUM(type = 'live'), 0) AS live,
                COALESCE(SUM(hdr = 1), 0) AS hdr,
                COALESCE(SUM(ultra_hd = 1), 0) AS uhd,
                COALESCE(SUM(category = ''), 0) AS uncategorized
         FROM images`
      )
      .get();
    const byCategory = this.db
      .prepare(
        `SELECT category AS name, COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes
         FROM images WHERE category <> '' GROUP BY category`
      )
      .all();
    return { ...row, byCategory };
  }

  /** 最近上传的若干张（概览页用） */
  recent(limit = 8) {
    return this.listAfter(null, Math.max(1, Math.min(limit, 24)), 'desc').items;
  }

  /** 按月统计张数与体积，最近的若干个月（概览页用） */
  timeline(limit = 6) {
    return this.db
      .prepare(
        `SELECT strftime('%Y-%m', created_at / 1000, 'unixepoch', 'localtime') AS month,
                COUNT(*) AS count,
                COALESCE(SUM(size), 0) AS bytes
         FROM images
         GROUP BY month
         ORDER BY month DESC
         LIMIT ?`
      )
      .all(Math.max(1, Math.min(limit, 24)))
      .reverse();
  }

  encodeCursor(record) {
    return encodeCursor(record);
  }

  listAfter(cursor, limit, order = 'desc') {
    const dir = order === 'asc' ? 'ASC' : 'DESC';
    const cmp = order === 'asc' ? '>' : '<';
    const size = Math.max(1, limit) + 1;

    const decoded = decodeCursor(cursor);
    let ts = decoded ? decoded.ts : null;
    const id = decoded ? decoded.id : null;

    if (decoded && ts === null) {
      const row = this.db.prepare('SELECT created_at FROM images WHERE id = ?').get(id);
      ts = row ? row.created_at : null;
    }

    let rows;
    if (ts === null) {
      rows = this.db
        .prepare(`SELECT * FROM images ORDER BY created_at ${dir}, id ${dir} LIMIT ?`)
        .all(size);
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM images
           WHERE (created_at, id) ${cmp} (?, ?)
           ORDER BY created_at ${dir}, id ${dir} LIMIT ?`
        )
        .all(ts, id, size);
    }

    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map(toRecord);
    const last = items.length ? items[items.length - 1] : null;
    return { items, nextCursor: last ? encodeCursor(last) : null, hasMore };
  }
}

module.exports = (db) => new Gallery(db);
module.exports.Gallery = Gallery;
module.exports.encodeCursor = encodeCursor;
module.exports.decodeCursor = decodeCursor;
module.exports.buildWhere = buildWhere;
