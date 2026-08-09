'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = ['风景', '人物', '生活', '其他'];

class Categories {
  constructor(filePath) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.list = this._load();
  }

  _load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(data.categories)) {
        return data.categories.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim());
      }
    } catch {}
    return [...DEFAULTS];
  }

  _save() {
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ categories: this.list }, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  all() {
    return [...this.list];
  }

  has(name) {
    return this.list.includes((name || '').trim());
  }

  add(name) {
    name = (name || '').trim();
    if (!name) return { error: '分类名不能为空' };
    if (this.list.includes(name)) return { error: '分类已存在' };
    this.list.push(name);
    this._save();
    return { ok: true, categories: this.all() };
  }

  rename(oldName, newName) {
    oldName = (oldName || '').trim();
    newName = (newName || '').trim();
    if (!newName) return { error: '分类名不能为空' };
    if (!this.list.includes(oldName)) return { error: '分类不存在' };
    if (oldName === newName) return { ok: true, categories: this.all() };
    if (this.list.includes(newName)) return { error: '分类名已存在' };
    this.list = this.list.map((c) => (c === oldName ? newName : c));
    this._save();
    return { ok: true, categories: this.all() };
  }

  remove(name) {
    name = (name || '').trim();
    if (!this.list.includes(name)) return { error: '分类不存在' };
    this.list = this.list.filter((c) => c !== name);
    this._save();
    return { ok: true, categories: this.all() };
  }
}

module.exports = (filePath) => new Categories(filePath);
