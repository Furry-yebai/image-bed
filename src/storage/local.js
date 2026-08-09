'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif',
  '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v', '.webm': 'video/webm'
};

class LocalStorage {
  constructor(options) {
    this.root = path.resolve(process.cwd(), options.rootDir || './uploads');
    fs.mkdirSync(this.root, { recursive: true });
  }

  _resolve(relPath) {
    const abs = path.resolve(this.root, relPath);
    if (!abs.startsWith(this.root + path.sep) && abs !== this.root) {
      throw new Error('Path traversal blocked');
    }
    return abs;
  }

  async put(relPath, buffer) {
    const abs = this._resolve(relPath);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, buffer);
    return relPath;
  }

  async writeStream(relPath, stream) {
    const abs = this._resolve(relPath);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(abs);
      stream.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      stream.pipe(out);
    });
    return relPath;
  }

  getStream(relPath) {
    const abs = this._resolve(relPath);
    return fs.createReadStream(abs);
  }

  readStream(relPath, { start = 0, end = Infinity } = {}) {
    const abs = this._resolve(relPath);
    return fs.createReadStream(abs, { start, end });
  }

  async size(relPath) {
    const stat = await fsp.stat(this._resolve(relPath));
    return stat.size;
  }

  async getBuffer(relPath) {
    const abs = this._resolve(relPath);
    return fsp.readFile(abs);
  }

  async exists(relPath) {
    try {
      await fsp.access(this._resolve(relPath));
      return true;
    } catch {
      return false;
    }
  }

  async size(relPath) {
    const stat = await fsp.stat(this._resolve(relPath));
    return stat.size;
  }

  async delete(relPath) {
    try {
      await fsp.unlink(this._resolve(relPath));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  mime(relPath) {
    return MIME[path.extname(relPath).toLowerCase()] || 'application/octet-stream';
  }

  localPath(relPath) {
    return this._resolve(relPath);
  }
}

module.exports = (options) => new LocalStorage(options);
