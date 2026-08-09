'use strict';

const VIDEO_BRANDS = new Set(['mp42', 'mp41', 'isom', 'iso2', 'iso4', 'iso5', 'iso6', 'M4V ', 'qt  ', 'avc1', 'hvc1']);

function findEmbeddedVideo(buf) {
  if (!buf || buf.length < 64) return null;
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) return null;

  let idx = 0;
  while ((idx = buf.indexOf(Buffer.from('ftyp'), idx)) !== -1) {
    if (idx >= 8) {
      const start = idx - 4;
      const size = buf.readUInt32BE(start);
      if (size >= 8 && start + size <= buf.length) {
        const brand = buf.slice(idx + 4, idx + 8).toString('latin1');
        if (VIDEO_BRANDS.has(brand) && buf.indexOf(Buffer.from('moov'), idx) !== -1) {
          return start;
        }
      }
    }
    idx += 4;
  }
  return null;
}

function extractEmbeddedVideo(buf) {
  const start = findEmbeddedVideo(buf);
  if (start === null) return null;
  return {
    still: buf.subarray(0, start),
    video: buf.subarray(start)
  };
}

module.exports = { findEmbeddedVideo, extractEmbeddedVideo };
