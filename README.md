# 夜白的图床

一个单用户图床。画廊公开，任何人都能浏览；上传和管理需要登录。没有数据库，数据都存在本地 JSON 文件里。

![License](https://img.shields.io/badge/license-MIT-blue)
![Node](https://img.shields.io/badge/node-%3E%3D18-green)

## 功能

- 瀑布流画廊，滚动加载，按上传日期分组，最新/最旧可切换
- 拖拽上传，实时进度条；同名 JPG + MP4 自动合并成一张实况照片
- 分类管理：给照片归类、重命名分类、删除分类
- 大于 5MB 的图自动生成压缩预览，超高清、HDR 自动识别并打标
- 灯箱查看，支持缩放、复制链接、下载
- 明暗主题切换

## 技术栈

Node.js + Express。图像处理用 sharp，上传用 multer，密码校验用 bcryptjs。前端是原生 JS 和 CSS，没有框架。

## 快速开始

需要 Node.js 18 以上。

```bash
npm install
```

生成密码哈希：

```bash
npm run hashpass
```

把输出的哈希填进 `config/config.json` 的 `user.passwordHash`（先复制 `config/config.example.json` 为 `config/config.json`），同时改掉 `user.username` 和 `session.secret`。启动：

```bash
npm start
```

开发模式（文件变更自动重启）：

```bash
npm run dev
```

打开 http://localhost:3000 浏览画廊，/upload.html 是上传和管理页。

## 配置

配置模板在 `config/config.example.json`，复制为 `config/config.json` 后按需修改：

| 字段 | 说明 | 默认 |
|------|------|------|
| port | 监听端口 | 3000 |
| user.username | 管理员用户名 | admin |
| user.passwordHash | bcrypt 密码哈希，用 `npm run hashpass` 生成 | 空 |
| session.secret | 会话签名密钥 | 需改掉 |
| session.maxAgeDays | 登录有效期（天） | 7 |
| session.cookieSecure | 仅 HTTPS 下发送 cookie | false |
| storage.type | 存储方式，目前只有 local | local |
| storage.options.rootDir | 图片存放目录 | ./uploads |
| upload.maxFileSizeMB | 单文件大小上限 | 30 |
| upload.maxFiles | 单次最多上传的文件数 | 100 |
| upload.allowedExtensions | 允许的扩展名 | jpg/png/webp/gif/avif/heic/mp4 等 |
| image.ultraHdThresholdMB | 判定超高清的大小阈值 | 20 |
| image.previewThresholdMB | 超过该大小生成预览图 | 5 |
| image.thumb / image.preview | 缩略图与预览图参数 | 见文件 |
| security.loginRateLimit | 登录限流 | 5 次/分钟 |

## 实况照片

把文件名相同、扩展名不同的 JPG 和 MP4 一起拖进上传区，会被合并成一张实况照片。只有文件名的部分完全一致才会合并，否则各自独立上传。

## 目录结构

```
server.js              入口
config/config.example.json  配置模板（复制为 config.json 后填写）
data/                  运行时数据：index.json（图片记录）、categories.json（分类）
public/                前端页面与静态资源
src/                   服务端逻辑
uploads/               图片文件，按 年/月 分目录
scripts/hashpass.js    生成密码哈希
```

## License

MIT，见 [LICENSE](LICENSE)。
