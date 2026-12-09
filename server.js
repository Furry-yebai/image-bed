'use strict';

const fs = require('fs');
const path = require('path');
const { createApp } = require('./src/app');

const configPath = process.env.IB_CONFIG || path.join(process.cwd(), 'config', 'config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
config.session.secret = process.env.IB_SESSION_SECRET || config.session.secret;

const app = createApp(config, {
  /* 改密码 / 换会话密钥后写回同一个配置文件（去掉运行时注入的字段） */
  persistConfig(c) {
    const out = JSON.parse(JSON.stringify(c));
    fs.writeFileSync(configPath, JSON.stringify(out, null, 2) + '\n');
  }
});
const port = process.env.PORT || config.port || 3000;

app.listen(port, () => {
  const image = config.image || {};
  const minPixels = Number.isFinite(image.ultraHdMinPixels) ? image.ultraHdMinPixels : 33177600;
  console.log(`[image-bed] 已启动: http://localhost:${port}`);
  console.log(`[image-bed] 存储类型: ${config.storage.type} | 存储目录: ${config.storage.options.rootDir}`);
  console.log(`[image-bed] 数据目录: ${app.context.dataDir}（SQLite）`);
  console.log(`[image-bed] 上传上限: ${config.upload.maxFileSizeMB}MB | 超高清阈值: ${Math.round(minPixels / 1e6)}MP（${minPixels} 像素）`);
});
