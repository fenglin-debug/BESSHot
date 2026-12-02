# 部署

## 用 Docker（推荐）

需要一台装了 Docker（带 Compose）的机器。云服务器建议至少 2 核、4 GB 内存，构建镜像时要用到。

```bash
git clone https://github.com/KKKKhazix/AIHOT.git myhot
cd myhot
node scripts/init-env.ts --llm-key <你的模型 API Key>
docker compose up -d --build
```

`init-env.ts` 会生成 `.env`，填好随机密钥和管理员密码，并把密码打印一次。机器上没有 Node 的话，把 `.env.example` 复制成 `.env`，自己填 `ADMIN_PASSWORD`（至少 12 位）、`SESSION_SECRET`、`IMG_PROXY_SIGN_SECRET`、`POSTGRES_PASSWORD`（各用 `openssl rand -hex 32` 生成）和 `LLM_API_KEY`。

启动后在服务器本机打开 `http://127.0.0.1:3000`，后台在 `/admin`，用管理员密码登录。3000 端口默认只绑在回环地址上，公网网卡访问不到。没有域名、又想从自己的电脑对着服务器公网地址试用时，在 `.env` 里设置 `WEB_PUBLISH=3000:3000`（明文 HTTP，只适合临时试用）。第一次启动会导入示范信源，一两分钟后开始出现内容；第一次导入的一百多条资料大约半小时处理完（每条都要预筛、评分，入选的还要写标题摘要）。

`docker compose` 会起五个容器：`db`（PostgreSQL 17）、`setup`（每次启动先跑数据库迁移和种子数据，然后退出）、`api`、`worker`（抓取、模型处理、定时任务）、`web`（网页）。Web 容器只有站点地址、API 地址和 `TRUST_PROXY`，没有数据库连接串、管理员密码或数据卷，也进不了数据库所在的网络。数据库只和 api、worker、setup 互通；Caddy 只和 web 互通。

### 在中国大陆的服务器上

- 构建时 npm 走国内镜像：`docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com`，然后 `docker compose up -d`。
- 拉取 Docker 镜像慢，先给 Docker 配置镜像加速。
- 海外信源抓不到时，在 `.env` 里设置 `EGRESS_PROXY_URL`：抓信源、图片和模型榜数据时走这个代理，调用模型接口不走。
- 对外提供网站服务需要先完成 ICP 备案，备案号填在 `industry/site.ts` 的 `icp`。

### 配域名和 HTTPS

先把域名解析到服务器，然后在 `.env` 里设置：

```bash
SITE_URL=https://example.com
SITE_DOMAIN=example.com
TRUST_PROXY=true           # 访客地址从 Caddy 转来的请求头里读
```

3000 端口已经只发布在宿主机回环上，不必再改端口映射。只用 Compose 里的 Caddy、连本机都不需要 3000 时，在 `docker-compose.override.yml` 里去掉这条映射，只留容器之间的连通：

```yaml
services:
  web:
    ports: !override []
```

再用带 HTTPS 的方式启动，Caddy 会自动申请和续期证书：

```bash
docker compose --profile https up -d --build
```

确认三件事再把 `TRUST_PROXY` 设为 true：安全组没有放行 3000；`docker compose port web 3000` 显示 `127.0.0.1`（或者 3000 已经不再映射到宿主机）；Web 日志里的 `trustProxy` 为 true。Web 只相信来自回环或内网地址的 `X-Forwarded-For`（取最后一跳，也就是代理追加的那个）。

已经有 Nginx 的话，不用 Caddy，把站点反向代理到 `http://127.0.0.1:3000`，带上 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`，并在 `.env` 里设 `TRUST_PROXY=true`。`SITE_URL` 一定要写成读者实际访问的地址：生成的链接、RSS、分享图和 MCP 都用它。

### 更新

```bash
git pull
docker compose up -d --build
```

数据库迁移只做向后兼容的增量，更新时自动执行。

### 备份

在 `.env` 里配置 `DB_BACKUP_STORE_*`（任何 S3 兼容的对象存储），每天 04:10 自动备份到那里。生产环境默认要求有一份异地副本：对象存储没配齐时，备份任务仍会登记，告警也会说明还没有成功记录。这台机器明确不要异地备份时，设置 `OFFSITE_BACKUP_REQUIRED=false`。

密码通过权限为 `0600` 的临时 pgpass 文件传给 `pg_dump`，不会出现在命令参数里。失败记录写入 `job_runs.error` 之前会去掉连接串里的口令。上线后用下面的语句核对历史失败记录，只看有没有命中，不要把 `error` 列打出来；命中则轮换数据库口令：

```sql
SELECT count(*) FROM job_runs
 WHERE job = 'ops.backup' AND status = 'failed'
   AND error ~* 'postgres(ql)?://[^[:space:]]*:[^[:space:]]*@';
```

也可以手动导出：

```bash
docker compose exec -T db pg_dump -U aihot aihot | gzip > myhot-$(date +%F).sql.gz
```

恢复演练在隔离环境做，不要对着生产库。从对象存储拿最近一份 `daily/aihot-*.dump` 和同时间的 `aihot-files-*.tar.gz`，记下降载到打开页面的耗时：

```bash
createdb besshot_restore
pg_restore --no-owner --exit-on-error -d besshot_restore aihot-YYYYMMDDHHMM.dump
psql besshot_restore -c "SELECT count(*) FROM articles"
psql besshot_restore -c "SELECT count(*) FROM sources"
psql besshot_restore -c "SELECT count(*) FROM reports"
```

把附件包解到一个空的数据目录，数一下解压报错的文件。然后用这份库启动 api 和 web，并关掉采集、模型和推送（`COLLECT_ENABLED=false`、`MODEL_CALLS_ENABLED=false`、`FEISHU_CONTENT_PUSH_ENABLED=false`、`FEISHU_INTERNAL_ENABLED=false`、`WECOM_CONTENT_PUSH_ENABLED=false`、`INDEXNOW_SUBMIT_ENABLED=false`），打开 `/daily`。记下恢复点（文件名里的时间）、耗时和缺失文件数。

数据都在三个 Docker 卷里：`db`（数据库）、`data`（上传的图片、图片缓存、本地备份）、`caddy`（证书）。`docker compose down` 不会删除它们；`docker compose down -v` 会。

### 站点自己发现不了的故障

Worker 停了由 api 进程告警：第一次心跳有 30 分钟宽限期；告警没发出去（通道关闭或发送失败）会在下次检查重试，不会被记成已经通知过。api 和这台机器一起停掉时，这条告警也发不出来。在仓库的 Actions 变量里设置 `UPTIME_URL` 为读者访问的源站（例如 `https://example.com`，不要带路径）。`.github/workflows/uptime.yml` 每 15 分钟从 GitHub 的运行器请求 `/api/health`、首页和 `/daily`，失败会显示在 Actions 里。这不能代替上面的 Worker 告警。

### 看日志

```bash
docker compose logs -f --tail 100 api worker web
```

后台的“运行”页能看到每个定时任务最近的结果，“信源”页能看到每个信源的抓取状况。

## 花多少钱

- **模型**：每条新资料至少预筛一次；可能入选的再评分两次，入选的还要写标题摘要、打标签、归组，另外还有日报和事件综述。我们用示范信源在本地试跑，第一次导入的 152 条资料一共用了大约 930 次模型调用。之后每天用多少，取决于你的信源每天更新多少条。后台“模型与评测”页能看到每一步的调用次数和输入输出 token 数。
- **付费采集**（X、公众号、Jina）：按请求计费，默认不启用，填了 key 才会用。
- 所有付费服务都有每分钟、每小时、每天的调用上限（后台“设置 → 预算”），超过就暂停，不会一夜之间刷爆账单。填 0 表示立即停用这个服务。

## 不用 Docker

需要 Node.js 24.11 以上和 PostgreSQL 16 或 17。

```bash
npm ci
node scripts/init-env.ts --llm-key <你的模型 API Key>
createdb myhot
```

在 `.env` 里加上：

```bash
DATABASE_URL=postgres://你的用户名@127.0.0.1:5432/myhot
API_BASE_URL=http://127.0.0.1:3001
```

然后：

```bash
node --env-file=.env scripts/migrate.ts
node --env-file=.env scripts/seed.ts
npm run build -w @aihot/web

node --env-file=.env apps/api/src/main.ts          # 接口，3001 端口，只监听 127.0.0.1
node --env-file=.env apps/worker/src/main.ts       # 后台任务
cd apps/web && NODE_ENV=production \
  API_BASE_URL=http://127.0.0.1:3001 \
  SITE_URL=https://example.com \
  WEB_HOST=127.0.0.1 WEB_PORT=3000 \
  TRUST_PROXY=true \
  node server.ts                                 # 网页。不要把整个 .env 交给它
```

Web 只需要上面这几个变量。数据库连接串、管理员密码和模型密钥留在 api 与 worker。三个进程要一直运行，生产环境用 systemd 或 pm2 守护。反代在本机时，Web 保持 `WEB_HOST=127.0.0.1`；确认监听地址和安全组之后再设 `TRUST_PROXY=true`。

开发时用带热更新的方式：`npm run dev:api`、`npm run dev:worker`、`npm run dev:web`。开发时想免登录进后台，在 `.env` 里设 `DEV_AUTH_ROLE=admin`（生产环境会拒绝启动）。
