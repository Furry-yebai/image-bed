'use strict';

class Categories {
  constructor(db) {
    this.db = db;
  }

  all() {
    return this.db
      .prepare('SELECT name FROM categories ORDER BY position ASC, name ASC')
      .all()
      .map((r) => r.name);
  }

  has(name) {
    const key = (name || '').trim();
    if (!key) return false;
    return !!this.db.prepare('SELECT 1 AS ok FROM categories WHERE name = ?').get(key);
  }

  _nextPosition() {
    const row = this.db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM categories').get();
    return (row.p || 0) + 1;
  }

  add(name) {
    const key = (name || '').trim();
    if (!key) return { error: '分类名不能为空' };
    if (this.has(key)) return { error: '分类已存在' };
    this.db
      .prepare('INSERT INTO categories (name, position) VALUES (?, ?)')
      .run(key, this._nextPosition());
    return { ok: true, categories: this.all() };
  }

  rename(oldName, newName) {
    const from = (oldName || '').trim();
    const to = (newName || '').trim();
    if (!to) return { error: '分类名不能为空' };
    if (!this.has(from)) return { error: '分类不存在' };
    if (from === to) return { ok: true, categories: this.all() };
    if (this.has(to)) return { error: '分类名已存在' };

    const row = this.db.prepare('SELECT position FROM categories WHERE name = ?').get(from);
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE categories SET name = ?, position = ? WHERE name = ?').run(to, row.position, from);
    });
    tx();
    return { ok: true, categories: this.all() };
  }

  remove(name) {
    const key = (name || '').trim();
    if (!this.has(key)) return { error: '分类不存在' };
    this.db.prepare('DELETE FROM categories WHERE name = ?').run(key);
    return { ok: true, categories: this.all() };
  }
}

module.exports = (db) => new Categories(db);
