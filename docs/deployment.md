# 部署与运维

## 使用 SQLite

需要支持 Compose v2 命令和 BuildKit 的 Docker。应用只有一个服务，容器以非 root 用户运行，根文件系统只读。命名卷 `pulse-data` 挂载到 `/data`，包含 SQLite 数据库、WAL 文件和默认实例主密钥。不要把数据卷挂到 Web 静态目录中。

```bash
docker compose up -d
docker compose ps
docker compose logs --tail=100 pulse
curl --fail http://127.0.0.1:3001/healthz
```

健康接口会执行数据库查询。返回 `{"status":"ok"}` 表示进程可以连接数据库。控制台「系统状态」另行显示调度器和插件的状态。首次启动在浏览器完成管理员初始化。

## 环境变量

将项目根目录的 `.env.example` 复制为 `.env`，只填需要修改的项。Compose 自动读取该文件。直接运行 Node 时请通过进程环境设置变量。修改后重新执行 `docker compose up -d`。

| 变量                              | 默认值与用途                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PULSE_BIND`、`PULSE_PORT`        | 宿主机默认绑定 `127.0.0.1:3001`                                                                                                                   |
| `PULSE_ORIGIN`                    | 逗号分隔的同协议来源，例如 `https://pulse.example.org,https://pulse.example.lan`。使用 HTTPS 时启用 Secure Cookie，多域名要求 Origin 与 Host 对应 |
| `PULSE_SETUP_CODE`                | 首次初始化额外需要的代码。远程首次启动前设置一个独立随机值，初始化完成后可移除                                                                    |
| `PULSE_PRIVATE_HOSTS`             | 逗号分隔的精确主机名或 IP。只为已获授权的内网服务和通知目标添加例外                                                                               |
| `PULSE_MASTER_KEY`                | 可选，32 个随机字节的 Base64 编码，可用 `openssl rand -base64 32` 生成。留空时使用 `/data/master.key`                                             |
| `DATABASE_URL`                    | 留空选择 SQLite。填写 PostgreSQL 连接串时会在目标数据库自动迁移                                                                                   |
| `HOST`、`PORT`                    | Node 直接运行时默认 `127.0.0.1` 和 `3001`。容器内部固定监听 `0.0.0.0:3001`                                                                        |
| `PULSE_DATA_DIR`、`PULSE_WEB_DIR` | 直接运行 Node 时默认 `./data` 和 `./packages/web/dist`                                                                                            |

切换主密钥不会自动重新加密已有数据。启动校验不通过时，恢复原来的密钥。请勿把凭据、初始化代码或连接串提交到 Git、粘贴到工单或收录在日志里。仅授予部署账户读取环境文件的权限。

## 远程访问

优先让 HTTPS 反向代理和 Pulse 运行在同一台主机，继续使用默认回环绑定。首次启动前配置 `PULSE_SETUP_CODE` 和 `PULSE_ORIGIN`。将全部路径原样代理到 `http://127.0.0.1:3001`，保留 Host，支持 HTTP/1.1 升级到 WebSocket。不要在访问日志中保留心跳地址。

以下是 Nginx 中已有 HTTPS 虚拟主机的配置片段。独立心跳路径关闭访问日志。实时连接保留浏览器 Origin，由 Pulse 验证。

```nginx
location ^~ /api/push/ {
    access_log off;
    proxy_set_header Host $http_host;
    proxy_pass http://127.0.0.1:3001;
}
location = /api/live {
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 75s;
    proxy_pass http://127.0.0.1:3001;
}
location / {
    client_max_body_size 2m;
    proxy_set_header Host $http_host;
    proxy_pass http://127.0.0.1:3001;
}
```

应用按直连 IP 限制登录与改密请求，默认不信任转发头。同一反向代理后的用户可能共用限流桶。可在代理层增加按客户端划分的限流。对外仅开放状态页时，只放行 `/status/`、`/api/public/status/`、`/assets/` 和 `/favicon.svg`，管理入口留在受保护的网络中。

## Kubernetes

参考 [K3s 部署模板和运维说明](../deploy/kubernetes/README.md)。模板适用于单副本 SQLite、节点本地镜像、Traefik 和 cert-manager。公网路由应在初始管理员设置完成后启用。

## 使用 PostgreSQL

可使用现有数据库的 `DATABASE_URL`，或启用仓库内的 Compose 覆盖配置。后者使用独立的 PostgreSQL 17 数据卷，数据库不对宿主机发布端口。在 `.env` 中设置 `POSTGRES_PASSWORD`，使用足够长的随机十六进制字符串，避免 URL 特殊字符。

```bash
docker compose -f compose.yaml -f docker/postgres.yaml up -d
docker compose -f compose.yaml -f docker/postgres.yaml ps
```

PostgreSQL 模式仍需保留 Pulse 数据卷或独立管理 `PULSE_MASTER_KEY`。远程数据库应使用可信 CA 和强制验证的 TLS 连接。切换数据库不会自动复制旧数据。迁移配置请按照[加密导出与恢复步骤](backup.md)操作。

## 监控内网服务

单个服务可在「监控 → 编辑监控」中开启「允许内网地址」，保存后立即应用。需要管理员会话。详见[内网地址的适用范围](monitors.md#允许内网地址)。

容器中的 `127.0.0.1` 指向 Pulse 容器自身。Docker Desktop 上可使用 `host.docker.internal` 访问宿主机上的授权服务。同一 Docker 网络中的目标可用服务名，例如 `orders-api`。如果多个监控或通知渠道需要同一内网主机，部署者也可配置 `PULSE_PRIVATE_HOSTS`，更新环境后重建容器。该清单在整个实例生效，独立于单项开关。

如果代理使用 Fake-IP（例如 `198.18.0.0/15`），可以在对应监控中单独开启[允许保留地址](monitors.md#允许保留地址)。该权限独立于内网选项。

## 升级和恢复

1. 在变更前导出加密业务配置，同时对数据库和密钥做整机备份。SQLite 整卷备份前请停止写入，复制包含数据库、WAL、SHM 和主密钥的完整卷。PostgreSQL 使用一致性数据库备份，并单独保留实例密钥。
2. 更新已审阅的源代码，再执行 `docker compose up -d --build`。迁移在事务内完成。不要在升级期间并行运行两个调度实例。
3. 验证健康接口、插件状态、最近检查时间、投递记录和公开页。升级失败时恢复同一备份点的应用、数据库及主密钥，避免旧代码读取新版本表结构。
4. 正常停机使用 `docker compose stop`。服务处理 SIGTERM 并清理任务，默认最多等待 30 秒。普通 `docker compose down` 保留命名卷。不要对生产项目使用删除卷参数。

## 排查

| 现象                              | 检查位置                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------- |
| 首次访问不是初始化页              | 查看卷是否已存在，或是否已连接到旧数据库                                         |
| 浏览器显示正在重连                | 核对 Origin、Host、TLS、反向代理升级头和 Cookie                                  |
| 私网探测失败                      | 核对单项内网开关、部署级清单、容器 DNS 和路由                                    |
| 迟迟没有告警                      | 查看状态机阈值、规则标签和等级、监控是否指定独立策略、维护和静默、队列与插件状态 |
| 投递失败                          | 查看脱敏失败原因，核对接收地址、证书、供应商限制和备用渠道。手动重发会创建新记录 |
| 日志包含 SQLite experimental 提示 | 属于使用的 Node.js 版本的内置模块提示，可结合进程健康接口和测试判断运行状态      |
