'use strict';

const fs = require('fs');
const path = require('path');
const { createApp } = require('./src/app');

const configPath = process.env.IB_CONFIG || path.join(process.cwd(), 'config', 'config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
config.session.secret = process.env.IB_SESSION_SECRET || config.session.secret;

const app = createApp(config);
const port = process.env.PORT || config.port || 3000;

app.listen(port, () => {
  console.log(`[image-bed] 已启动: http://localhost:${port}`);
  console.log(`[image-bed] 存储类型: ${config.storage.type} | 存储目录: ${config.storage.options.rootDir}`);
  console.log(`[image-bed] 上传上限: ${config.upload.maxFileSizeMB}MB | 超高清阈值: ${config.image.ultraHdThresholdMB}MB`);
});
