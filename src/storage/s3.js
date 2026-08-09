'use strict';

class S3Storage {
  constructor(options) {
    this.options = options || {};
    throw new Error(
      'S3Storage 尚未实现。请安装 aws-sdk / @aws-sdk/client-s3 后参照 ' +
      'storage/local.js 的接口契约实现 put/getStream/getBuffer/delete/exists/size/mime。'
    );
  }

  localPath() {
    return null;
  }
}

module.exports = (options) => new S3Storage(options);
