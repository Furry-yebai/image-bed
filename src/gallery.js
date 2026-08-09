'use strict';

const fs = require('fs');
const path = require('path');

class Gallery {
  constructor(indexPath) {
    this.indexPath = indexPath;
    fs.mkdirSync(path.dirname(indexPath), { recursive: true });
    this.records = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.indexPath, 'utf8');
      const data = JSON.parse(raw);
      return Array.isArray(data.records) ? data.records : [];
    } catch {
      return [];
    }
  }

  _save() {
    const tmp = this.indexPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ records: this.records }, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexPath);
  }

  add(record) {
    this.records.push(record);
    this._save();
    return record;
  }

  get(id) {
    return this.records.find((r) => r.id === id) || null;
  }

  update(id, patch) {
    const idx = this.records.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    this.records[idx] = { ...this.records[idx], ...patch };
    this._save();
    return this.records[idx];
  }

  remove(id) {
    const idx = this.records.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    this.records.splice(idx, 1);
    this._save();
    return true;
  }

  all(order = 'desc') {
    const arr = [...this.records];
    return order === 'asc'
      ? arr.sort((a, b) => a.createdAt - b.createdAt)
      : arr.sort((a, b) => b.createdAt - a.createdAt);
  }

  count() {
    return this.records.length;
  }

  listAfter(cursor, limit, order = 'desc') {
    const sorted = this.all(order);
    const start = cursor ? sorted.findIndex((r) => r.id === cursor) + 1 : 0;
    const page = start < 0 ? [] : sorted.slice(start, start + limit);
    const next = sorted[start + limit];
    return { items: page, nextCursor: next ? next.id : null };
  }
}

module.exports = (indexPath) => new Gallery(indexPath);
