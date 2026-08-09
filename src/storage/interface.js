'use strict';

const LOCAL = 'local';
const S3 = 's3';

function createStorage(config) {
  const type = (config && config.type) || LOCAL;
  switch (type) {
    case LOCAL:
      return require('./local')(config.options || {});
    case S3:
      return require('./s3')(config.options || {});
    default:
      throw new Error(`Unknown storage type: ${type}`);
  }
}

module.exports = { createStorage, LOCAL, S3 };
