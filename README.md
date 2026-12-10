# 夜白的图床

一个开箱即用的单用户图床：画廊对外公开、任何人都能浏览，上传与管理需要登录。图片存在本地文件系统，索引、分类与封禁名单存在单文件 SQLite 里，**不需要另配数据库服务**，也不需要对象存储——一台机器、一个 Node 进程就能跑起来。自带瀑布流画廊、实况照片（Live Photo）、HDR 与超高清识别、带液态玻璃质感的灯箱，以及一套带登录防护、人机验证与来源地区识别的管理后台。

**在线预览：<https://pic.yebaiwn.top>**

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Node](https://img.shields.io/badge/node-%3E%3D20-green)

## 功能

- 瀑布流画廊，滚动加载，按上传日期分组，最新/最旧可切换
- 拖拽/选择后先入队，点「开始上传」才发请求；同名 JPG + MP4 自动合并成一张实况照片
- 可配置同时上传的文件组数（1~4，默认 2），失败的项单独重试，成功后不再误报失败
- 上传后**直接用文件名当直链**（`/i/海边日落.jpg`），同名自动加 `-2`
- 只生成缩略图（随机文件名，换图/改名不会命中 CDN 旧缓存），不做预览图
- 分类管理：给照片归类、重命名分类、删除分类；单张图片支持重命名
- 超高清、HDR 自动识别并打标
- 后台分四个视图：概览 / 图片管理 / 分类管理 / 上传，另有安全管理页
- 安全管理：改密码（保存后所有设备强制退出）、可选会话有效期、人机验证开关（图形验证码 / Cloudflare Turnstile）、可配置的登录防护（统计时长 / 允许失败次数 / 封禁时长 1 分钟~永久）、已封禁 IP 名单与一键解除、最近 20 次登录日志（含城市级归属地）
- 灯箱查看：顶部以玻璃条显示图片名（宽度随文字自适应，长名省略），支持缩放、复制链接、下载；放大上限按原图像素计算（可放大到原图 1:1 再多 50%），滚轮/双指缩放以光标为锚点；大图超过 5 秒没加载完会提示「图片较大，加载可能较久」
- 固定页脚版权条：贴底不随滚动消失，玻璃质感与顶栏一致，年份自动跟随当前年份
- 明暗主题切换，兼容桌面与移动端

## 在线预览

<https://pic.yebaiwn.top>

线上实例就是本仓库直接部署的结果，可用于确认交互与视觉是否符合预期。画廊与灯箱可以直接浏览；上传与后台需要账号，不对外开放，想体验完整功能请按下面的「快速开始」在本地或自己的服务器上跑一份。

## 技术栈

Node.js + Express。图像处理用 sharp，上传用 multer，密码校验用 bcryptjs，索引存储用 better-sqlite3。前端是原生 JS 和 CSS，没有框架。

## 快速开始

需要 Node.js 20 以上。

```bash
npm install
```

生成密码哈希：

```bash
npm run hashpass
```

把输出的哈希填进 `config/config.json` 的 `user.passwordHash`（先复制 `config/config.example.json` 为 `config/config.json`），同时改掉 `user.username` 和 `session.secret`。模板里那两行中文只是提示文字，**必须换成真正的值**，否则服务会在启动时直接报错退出（这时会话密钥等于公开的，任何人都能伪造登录）。`session.secret` 用下面任意一条生成：

```bash
openssl rand -base64 48
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

启动：

```bash
npm start
```

开发模式（文件变更自动重启）：

```bash
npm run dev
```

打开 http://localhost:3000 浏览画廊，登录后直接进入 /manage.html 后台（左侧菜单：`#/overview` 概览、`#/photos` 图片管理、`#/categories` 分类管理、`#/upload` 上传、`#/security` 安全管理）。旧地址 /upload.html 会跳转到后台上传视图。

## 配置

配置模板在 `config/config.example.json`，复制为 `config/config.json` 后按需修改：

| 字段 | 说明 | 默认 |
|------|------|------|
| port | 监听端口 | 3000 |
| dataDir | 数据库与索引目录 | ./data |
| user.username | 管理员用户名 | admin |
| user.passwordHash | bcrypt 密码哈希，用 `npm run hashpass` 生成 | 空 |
| session.secret | 会话签名密钥 | 需改掉 |
| session.maxAgeDays | 登录有效期（天） | 7 |
| session.cookieSecure | 仅 HTTPS 下发送 cookie | false |
| storage.type | 存储方式，目前只有 local | local |
| storage.options.rootDir | 图片存放目录 | ./uploads |
| upload.maxFileSizeMB | 单文件大小上限 | 50 |
| upload.maxFiles | 单次最多上传的文件数 | 100 |
| upload.concurrency | 同时上传的文件组数，1~4 | 2 |
| upload.concurrency | 同时上传的文件组数，1~4 | 2 |
| upload.allowedExtensions | 允许的扩展名 | jpg/png/webp/gif/avif/heic/mp4 等 |
| image.ultraHdMinPixels | 判定超高清的最小像素数 | 33177600（约 8K） |
| image.thumb | 缩略图参数（只生成缩略图，不做预览图） | 见文件 |
| security.loginRateLimit.windowMs | 失败统计窗口 | 60000（1 分钟） |
| security.loginRateLimit.max | 窗口内允许的失败次数，达到即封禁 | 5 |
| security.loginRateLimit.banMs | 封禁时长；0 表示永久 | 900000（15 分钟） |
| security.trustProxy | 反向代理层数；Nginx 后面填 `1`，直连端口保持 `false` | false |
| security.loginLogSize | 内存里保留多少条登录日志 | 50 |
| security.geoLookup.enabled | 登录日志是否显示来源城市（会把访客 IP 发给第三方查询服务） | true |
| security.captcha.enabled | 登录是否要求人机验证 | false |
| security.captcha.type | `image`（svg-captcha 生成 + 光栅化扭曲）或 `turnstile` | image |
| security.captcha.turnstileSiteKey / turnstileSecret | Cloudflare Turnstile 密钥；启用 Turnstile 时必填 | 空 |

## 部署到服务器

**不需要另外装数据库。** 索引、分类、封禁记录都在 `data/index.db` 这一个 SQLite 文件里，图片在 `uploads/`，两者都在项目目录内，所以备份和迁移就是把这两个目录拷走（先停服务，或把 `index.db-wal` 一起带上）。真正的外部依赖只有两样：Node.js 运行时和磁盘空间。

下面以 Ubuntu/Debian + Nginx + systemd 为例，假设域名 `img.example.com`。**服务器上装了 1Panel 的话可以跳过这一段，直接看后面的「用 1Panel 部署」。**

### 1. 装运行时

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm i -g pm2   # 可选；不想用 systemd 就用 pm2
```

sharp 自带预编译二进制，常见 x64 / arm64 的 Debian、Ubuntu 直接可用；不要在 Windows 上 `npm ci` 后把 `node_modules` 整包传上去，到服务器上重新装。

### 2. 放代码、装依赖、写配置

```bash
sudo mkdir -p /srv/image-bed && sudo chown "$USER":"$USER" /srv/image-bed
git clone https://github.com/Furry-yebai/image-bed.git /srv/image-bed
cd /srv/image-bed
npm ci --omit=dev

cp config/config.example.json config/config.json
npm run hashpass                                     # 输出填进 user.passwordHash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # 填进 session.secret
```

`config/config.json` 里至少要改这几项：

- `user.username`、`user.passwordHash`、`session.secret`
- `session.cookieSecure`: `true`（走 HTTPS 时必须，否则登录 cookie 发不出去）
- `security.trustProxy`: `1`（**放在 Nginx 后面必须改**，否则所有请求的来源 IP 都是 `127.0.0.1`：登录日志看不出真实访客，失败封禁还会把整站访客当成同一个人，一个人输错就全员被锁）
- `storage.options.rootDir` / `dataDir`：想放大盘就指到 `/data` 之类的位置

### 3. 用 systemd 常驻

`/etc/systemd/system/image-bed.service`：

```ini
[Unit]
Description=Image Bed
After=network.target

[Service]
Type=simple
WorkingDirectory=/srv/image-bed
ExecStart=/usr/bin/node server.js
Environment=NODE_ENV=production
Restart=always
RestartSec=3
# 按实际用户改；关键是 data/ 与 uploads/ 要归这个用户所有
User=www-data
Group=www-data

[Install]
WantedBy=multi-user.target
```

```bash
sudo chown -R www-data:www-data /srv/image-bed/data /srv/image-bed/uploads
sudo systemctl daemon-reload
sudo systemctl enable --now image-bed
sudo systemctl status image-bed
```

`WorkingDirectory` 不能省：`dataDir`、`storage.options.rootDir`、`public/` 都以进程工作目录为基准。用 pm2 的话等价于 `pm2 start server.js --name image-bed && pm2 save && pm2 startup`。

### 4. Nginx 反代 + HTTPS

`/etc/nginx/sites-available/image-bed`：

```nginx
server {
    listen 80;
    server_name img.example.com;

    # 要大于 upload.maxFileSizeMB，否则大图直接 413
    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;   # 大图 sharp 处理 + 视频上传
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/image-bed /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d img.example.com
```

签发成功后把配置里的 `session.cookieSecure` 改成 `true` 并重启服务。想套 CDN（Cloudflare 等）也可以：静态直链 `/i/...` 自带长缓存，缩略图文件名是随机的，不会命中旧缓存。

### 5. 防火墙与备份

```bash
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
```

3000 端口不要对外开，只让 Nginx 走本机回环。备份（SQLite 是 WAL 模式，别只拷 `index.db`）：

```bash
# 推荐：用 sqlite3 的一致性备份，服务照常运行
sudo apt install -y sqlite3
sqlite3 /srv/image-bed/data/index.db ".backup '/backup/index-$(date +%F).db'"
# 图片目录直接同步
rsync -a /srv/image-bed/uploads/ /backup/uploads/
```

重启机器、换服务器时，把 `data/`、`uploads/`、`config/config.json` 三样带过去就能接着跑。

### 6. 更新版本

```bash
cd /srv/image-bed
git pull
npm ci --omit=dev
sudo systemctl restart image-bed     # pm2 用 pm2 reload image-bed
```

前端静态资源带 `?v=` 版本号，更新后浏览器不会用旧脚本。

### 常见问题

| 现象 | 原因 |
|------|------|
| 上传大图报 413 | Nginx 的 `client_max_body_size` 太小 |
| 登录成功但刷新就掉登录 | `cookieSecure: true` 但站点还在 HTTP |
| 后台登录日志全是 `127.0.0.1`、一个人输错全员被封 | `security.trustProxy` 没设成 `1` |
| 后台 / 直链 404 | systemd 的 `WorkingDirectory` 不对，`data/`、`uploads/` 指错地方 |
| sharp 报 `Could not load the "sharp" module` | 在别的平台装过 `node_modules`，删掉重新 `npm ci` |
| 后台保存设置提示「没能写回配置文件」 | `config/config.json` 设成了只读挂载，或运行用户没有写权限 |
| 想换端口 | 改 `config.json` 的 `port` 或环境变量 `PORT`，同时改 Nginx `proxy_pass` |

## 用 1Panel 部署

1Panel 的「网站」反向代理是 OpenResty（host 网络，所以代理到 `127.0.0.1:端口` 就能通），应用本身跑在 Docker 里。仓库里已经放好 `Dockerfile` 和 `docker-compose.yml`，照下面走即可，**不需要在宿主机装 Node，也不需要装数据库**。

### 1. 把代码放到 /opt

1Panel 面板「主机 → 文件」里在 `/opt` 新建 `image-bed` 目录，或用终端：

```bash
sudo mkdir -p /opt/image-bed && cd /opt/image-bed
git clone https://github.com/Furry-yebai/image-bed.git .
```

### 2. 写配置，生成密码哈希

```bash
cp config/config.example.json config/config.json
docker compose build                        # 第一次构建，几分钟
docker compose run --rm -it image-bed node scripts/hashpass.js
```

把脚本输出的 bcrypt 哈希填进 `config/config.json` 的 `user.passwordHash`，并改这几项：

- `user.username`、`session.secret`（**把模板里的中文提示整段替换掉**，用下面这条生成，宿主机不用装 Node）
  `docker compose run --rm image-bed node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
- `session.cookieSecure`: `true`（站点上了 HTTPS 之后）
- `security.trustProxy`: `1`（**1Panel 反代后面必须填**，否则后台看到的来源 IP 全是内网地址，一个人输错密码就可能把整站访客都封掉）

镜像里已经带了 bcryptjs，所以用 `docker compose run` 算哈希，宿主机不用装 Node。这两项没替换就启动的话，容器会打印「配置还没填完」并退出，日志在 1Panel 容器页能看到具体缺哪项。

`config/config.json` 必须**挂载成可写**（compose 里不要加 `:ro`）：后台改密码、保存会话有效期、开关人机验证都会把设置写回这个文件，只读挂载时改动只在本进程有效，重启就回滚。

### 3. 启动容器

```bash
docker compose up -d
docker compose logs -f --tail=50
```

看到 `[image-bed] 已启动: http://localhost:3000` 就成了。容器内监听 3000，只发布到宿主机回环 `127.0.0.1:3001`，公网碰不到。

### 4. 在 1Panel 建反向代理站点

「网站 → 创建网站 → 反向代理」：

- 主域名：`img.example.com`（先在域名商加 A 记录指向服务器）
- 代理地址：`http://127.0.0.1:3001`
- 保存后进「网站 → HTTPS」申请 Let's Encrypt 证书，打开「强制 HTTPS」

再进「网站 → 配置文件」，在 `server { }` 里补一行，否则 50MB 的图会被拦成 413：

```nginx
client_max_body_size 64m;
```

保存后 OpenResty 会自动 reload；回 `config/config.json` 把 `session.cookieSecure` 改成 `true`，执行 `docker compose restart`。

### 5. 备份与更新

数据和图片都落在宿主机目录：`/opt/image-bed/data`、`/opt/image-bed/uploads`，重建容器不会丢。

- **备份**：「计划任务 → 备份目录」分别备份 `data` 与 `uploads`，可存本地或对象存储。SQLite 是 WAL 模式，整个 `data` 目录一起备份（含 `index.db-wal`、`index.db-shm`）即可；想拿单文件快照就先 `docker compose stop`，拷完再 `docker compose start`。
- **更新**：`cd /opt/image-bed && git pull && docker compose up -d --build`。
- **看日志**：1Panel「容器 → image-bed → 日志」，或 `docker compose logs -f`。

### 6. 内存占用与调优

容器常驻 40~90MB 是正常的（Node 运行时 + libvips + SQLite）。如果看到 300~400MB，通常是三件事叠加：

1. **sharp 解码大图**：50MB 的 JPEG 可能是 8000×6000（48MP），解码后每像素 3~4 字节，单张就要 150~200MB 瞬时峰值。
2. **同时上传的组数**：并发 3 组大图，峰值直接乘以 3。
3. **Node 堆只涨不还**：默认上限约 2GB，处理过大图后 RSS 会停在较高水位，看起来像"泄漏"，其实是没归还给系统。

`docker-compose.yml` 里已经预设了三个环境变量压住这些：

```yaml
NODE_OPTIONS: "--max-old-space-size=256"   # V8 堆封顶 256MB
MALLOC_ARENA_MAX: "2"                      # glibc 内存池收敛，减少碎片化虚高
VIPS_CONCURRENCY: "1"                      # libvips 单线程解码，省掉多份缓冲
```

配合「安全管理 → 上传限制 → 同时上传」设成 **1**，峰值能再降一半。代价是批量上传稍慢，对单用户图床完全可以接受。

实测口径用 `docker stats --no-stream image-bed` 看 `MEM USAGE / LIMIT`；判断是否真泄漏，看连续上传十几张后数值是否持续单调上升，而不是停在一个水位。想临时观察：

```bash
docker stats --no-stream image-bed
docker compose exec image-bed node -e "console.log(process.memoryUsage())"
```

### 7. 后台改动能写回哪里

容器里的 `/app` 是镜像的一份拷贝，**只有三个目录挂到了宿主机**，其余都随镜像走：

| 容器内路径 | 宿主机路径 | 内容 | 后台改动是否生效 |
|---|---|---|---|
| `/app/config/config.json` | `/opt/image-bed/config/config.json` | 密码哈希、会话密钥、人机验证、登录防护、上传并发 | 写回宿主机，重启后仍在 |
| `/app/data` | `/opt/image-bed/data` | SQLite：图片记录、分类、封禁名单 | 写回，重建容器不丢 |
| `/app/uploads` | `/opt/image-bed/uploads` | 原图、缩略图、实况视频 | 写回 |
| `/app/src`、`/app/public` | 无（镜像内） | 程序代码与前端 | **不会**：宿主 `git pull` 后必须 `docker compose up -d --build` |

由此带来两个容易误解的现象：

- 用 1Panel 文件管理器改 `/opt/image-bed/public` 里的文件，线上**看不到变化**——运行的容器读的是镜像内的副本，得重新构建；想快速看效果就用「网站 → 配置文件」那类不经过容器的改动，或本地跑 `npm run dev`。
- 容器内进程是 root（镜像没有 `USER` 指令），所以后台写出来的 `config.json`、`index.db`、上传的文件在宿主机上属主是 `root:root`。1Panel 本身以 root 运行，编辑不受影响；但如果你以后改成非 root 用户运行，要先把这三个目录 `chown` 成对应 UID。

### 8. 用 1Panel「编排」管理（可选）

不想用命令行，就在「容器 → 编排 → 创建编排」里粘贴 `docker-compose.yml` 的内容，但把构建上下文和挂载改成绝对路径：

```yaml
services:
  image-bed:
    build:
      context: /opt/image-bed
    container_name: image-bed
    restart: unless-stopped
    ports:
      - "127.0.0.1:3001:3000"
    volumes:
      - /opt/image-bed/config/config.json:/app/config/config.json
      - /opt/image-bed/data:/app/data
      - /opt/image-bed/uploads:/app/uploads
    environment:
      TZ: Asia/Shanghai
```

同理，用 1Panel「运行环境 → Node.js」也能跑（本质还是容器），但要自己把 `config/config.json`、`data`、`uploads` 挂到宿主机，启动命令写 `node server.js`，别把 `npm ci` 放进去——每次重启都会重装依赖。

## 页脚署名

画廊页底部有一条固定贴底的版权条，内容形如 `©2026 夜白 版权所有`，年份取 `new Date().getFullYear()`，跨年不需要改代码。

署名与跳转地址在 `public/js/footer.js` 顶部两个常量里：

```js
var AUTHOR = '夜白';
var AUTHOR_URL = 'https://blog.yebaiwn.top';
```

页脚高度用 `--footer-h`（桌面 48px、窄屏 44px），主内容区与提示条会自动让位，不会被盖住。玻璃参数（`data-glass-*`）与顶栏镜像——同样的渲染色、反过来的高光方向，改顶栏参数时建议同步改这里。

## 标记规则

- **超高清**：原图分辨率达到 `image.ultraHdMinPixels`（默认 33177600 像素，约 8K）。按像素判定，与文件体积无关。想改成 4K 口径，把它设为 `8294400` 即可。
- **HDR**：由位深决定，位深大于 8 bit 才标记。AVIF/HEIF 只是容器，8bit 的不再被误标为 HDR。

## 数据存储与迁移

索引与分类存在 `data/index.db`（SQLite，WAL 模式）。首次启动时若检测到旧的 `data/index.json` 或 `data/categories.json`，会自动导入并改名为 `*.migrated-<时间戳>` 备份，不会删除原数据。升级到 SQLite 之后，图片分页走 `(created_at, id)` 复合游标，写入只影响单行。

## 测试

```bash
npm test
```

覆盖会话校验（含畸形 cookie）、登录限流、上传分组与孤儿文件清理、游标分页（含记录被删后继续翻页）、旧 JSON 数据迁移、按文件名生成 ID 与重名处理、重命名、改密码后强制下线、会话有效期与人机验证设置、图形验证码登录、CSP 按需放行 Turnstile、可配置登录防护与 IP 封禁/解除、反代真实 IP、IP 归属地查询（缓存/降级/内网判定，用假数据源，不联网）。测试使用独立临时目录，不会读写你的 `data/` 与 `uploads/`。

## 直链与重命名

上传后公开 ID 就是去掉扩展名的文件名（保留中英文与数字，其余字符折成短横线），所以 `IMG_2043.JPG` 的直链是 `/i/IMG_2043.jpg`。同名会自动变成 `IMG_2043-2.jpg`。缩略图是 `/i/<ID>/<8 位随机名>.webp`，随机名固定不变；旧的 `/i/<ID>/thumb` 链接仍然可用。

在后台图片详情里可以重命名：只换公开 ID（也就是直链），磁盘上的原图、缩略图文件不动，因此重命名不会产生任何复制或转码开销。重命名后旧直链会失效。

预览图已经取消：只保留缩略图，点开大图直接加载原图。旧记录里的预览图会在启动时自动删除并回收体积。

### 跨域引用

图片是公开资源，`/i/` 下的响应统一带这几个头，可以放心贴到任意域名的博客、论坛或画册里：

| 响应头 | 值 | 作用 |
|---|---|---|
| `Access-Control-Allow-Origin` | `*` | 跨域 `fetch`、canvas 取图不再被拦 |
| `Cross-Origin-Resource-Policy` | `cross-origin` | 对方站点开了 `Cross-Origin-Embedder-Policy` 也能正常显示 |
| `Access-Control-Expose-Headers` | `Content-Length, Content-Range, …` | 断点续传类脚本能读到长度与范围 |
| `Access-Control-Allow-Methods` | `GET, HEAD, OPTIONS` | 预检直接放行 |
| `X-Robots-Tag` | `noindex, noimageindex` | 图片不被搜索引擎收录 |

```html
<img src="https://pic.yebaiwn.top/i/海边日落.jpg" alt="海边日落" loading="lazy">
```

Markdown 里直接写图片地址也可以。**注意**：如果前面套了 Cloudflare 并开了「Hotlink Protection（防盗链）」，它会在到达本站之前就拦掉来自其它域名的请求——表现为图片在某些站点能显示、博客上却是裂图，这时要在 Cloudflare 后台关掉，或把博客域名加进白名单。

### 爬虫规则

`public/robots.txt` 禁止抓取 `/manage.html`、`/login.html`、`/upload.html`、`/api/` 与 `/i/`（图片），画廊首页允许抓取。后台与登录页另外在 HTML 里加了 `<meta name="robots">`，服务端也补了 `X-Robots-Tag: noindex, nofollow, noarchive`。

图片的 `noimageindex` 意味着**不会出现在 Google 图片搜索**里，但正常嵌入使用不受影响（`robots.txt` 只约束爬虫抓取，不影响 `<img>` 加载）。

## 登录与安全

登录可以要求人机验证，在后台「安全管理」里切换：

- **图形验证码**：用 [svg-captcha](https://github.com/produck/svg-captcha) 生成字形（自带字体，输出是矢量路径而不是文本，脚本读不出答案），再交给 sharp 光栅化成 PNG，并叠加逐字符旋转/斜切与波浪扭曲——每个字的形变都不同，模板匹配也不好使。3 分钟有效、一次性使用，不依赖系统字体也不需要外网；
- **Cloudflare Turnstile**：填 Site Key / Secret Key 后启用，服务端会用 `siteverify` 校验 token，并只在启用时把 `challenges.cloudflare.com` 加进 CSP。

会话有效期（1 / 3 / 7 / 14 / 30 / 90 / 365 天）只对之后的新登录生效。**修改密码会立即更换会话密钥**，所有设备（包括当前这台）都会退出，需要用新密码重新登录。

登录防护可配置三件事：**统计时长**（1 / 5 / 15 / 30 / 60 分钟）、**允许失败次数**（3 / 5 / 10 / 20）、**封禁时长**（1 / 5 / 15 / 30 / 60 分钟、1 天、7 天、永久）。在窗口内失败次数达标后，该 IP 会被封禁并写进 `data/index.db` 的 `login_bans` 表，**重启后依然有效**；封禁期间再来尝试只会被挡下并累加「期间尝试」次数。

每次登录失败都会当场提示还剩几次机会（剩 2 次以内时说明「再失败 N 次将被封禁」），触发封禁的那一刻直接显示解锁倒计时；刷新登录页也会通过 `/api/auth/status` 恢复锁定状态，按钮在倒计时结束前保持禁用。

后台「已封禁的 IP」列出每个 IP 的失败次数、封禁时间、剩余时间与期间尝试次数，可以单条解除或一键全部解除。登录日志（最近 20 次：时间、成功/失败、来源 IP、地区、设备、失败原因）只存在内存里，重启即清空。

地区识别默认开启，只对公网地址查询城市级归属地（内网、保留地址直接标「内网地址」，不发请求），结果在内存里缓存 24 小时、最多 800 条。查询依次尝试 [ip-api](https://ip-api.com)（中文、IPv4）、[ipwho.is](https://ipwho.is)（IPv6 与备用），IPv6 仍失败时再回退 [ipapi.co](https://ipapi.co)，都失败就留空，**绝不会阻塞登录**。这一步会把访客 IP 发给第三方服务，介意的话在「安全管理 → 登录地区识别」里关掉，或在配置里设 `security.geoLookup.enabled: false`。

## 实况照片

把文件名相同、扩展名不同的 JPG 和 MP4 一起拖进上传区，会被合并成一张实况照片。只有文件名的部分完全一致才会合并，否则各自独立上传。

## 目录结构

```
server.js              入口
config/config.example.json  配置模板（复制为 config.json 后填写）
data/                  运行时数据：index.db（图片记录与分类）
public/                前端页面与静态资源
src/                   服务端逻辑（db.js 建库与迁移，gallery.js 数据访问）
test/                  node:test 回归测试
uploads/               图片文件，按 年/月 分目录
scripts/hashpass.js    生成密码哈希
```

## License

本项目以 **GNU Affero General Public License v3.0** 发布，完整条款见 [LICENSE](LICENSE)。

用通俗的话概括（不构成法律意见，以协议原文为准）：

- **可以**自由使用、修改、分发，也可以直接商用部署，不需要付费或申请授权；
- **修改后如果通过网络对外提供服务**（比如你改了代码、部署成公开图床给别人用），必须向使用者提供修改后的完整源代码。这是 AGPL 与 GPL 的关键差别——GPL 只在「分发软件」时触发开源义务，AGPL 把「作为网络服务提供」也算作分发；
- 分发时须保留版权声明与协议文本，衍生作品同样以 AGPL-3.0 授权；
- 软件按「现状」提供，不含任何担保。

**只想自己搭一个图床、不改代码**：不触发任何开源义务，随便用。

如果你需要在闭源前提下二次开发或集成到商业产品，AGPL 无法满足，请联系作者另行获取商业授权。
