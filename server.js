'use strict';

const fs = require('fs');
const path = require('path');
const { createApp } = require('./src/app');
const { assertConfig } = require('./src/config-check');

const configPath = process.env.IB_CONFIG || path.join(process.cwd(), 'config', 'config.json');

let config;
try {
  config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
} catch (e) {
  console.error(`\n[config] 读不到配置文件：${configPath}`);
  console.error(`  ${e.message}`);
  console.error('\n  先复制模板：cp config/config.example.json config/config.json');
  console.error('  容器部署时确认 docker-compose.yml 里挂载了这文件。\n');
  process.exit(1);
}

config.session = config.session || {};
config.session.secret = process.env.IB_SESSION_SECRET || config.session.secret;

/* 模板里的中文提示文字没替换就启动，等于把会话密钥公开，直接拦下 */
if (!assertConfig(config)) process.exit(1);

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
