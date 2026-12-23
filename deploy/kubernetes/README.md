# Pulse 在 K3s 上的部署

这组模板适合使用节点本地镜像、SQLite 和 Traefik 的单实例集群。模板中不包含实际域名、凭据、业务监控或镜像仓库密码。

## 运行条件

- 确认当前 kubectl 上下文和节点。工作负载固定在指定节点，使用 `local-path` 的 5 GiB RWO 卷。Recreate 策略避免两个调度器同时写入。更新期间会短暂停止检测。
- 模板使用宿主机网络，让单栈 Pod 可以检查节点可达的 IPv6 服务。选用未被占用的非特权端口，并通过节点防火墙限制直连。Pulse 使用节点默认 DNS，使 Fake-IP 与实际网关对应。需要解析集群服务名时，单独评估 DNS 配置。
- 进程使用 UID/GID 1000，丢弃全部 capabilities，禁用 ServiceAccount 自动挂载。Linux 的 `ping_group_range` 需要包含此 GID。
- 对外路由需要 Traefik 的 `web`、`websecure` 和 `cloudflare` 入口、签发内网证书的 ClusterIssuer，以及指向相应入口的 DNS 和隧道路由。

## 安装

在部署终端设置下列环境变量。示例值请替换为自己的节点、端口、镜像、域名和证书签发器。域名不含协议或路径。请勿提交渲染后的清单、Secret 或 kubeconfig。

```bash
export PULSE_NODE=worker-example
export PULSE_HOST_PORT=18080
export PULSE_IMAGE=registry.example.org/pulse:local-build
export PULSE_LAN_HOST=pulse.internal.example.org
export PULSE_PUBLIC_HOST=pulse.example.org
export PULSE_ISSUER=example-issuer
export PULSE_TELEGRAM_FAKE_IP=false
```

只有当受信网关为 Telegram 官方 API 返回 198.18.0.0/15 地址时，才将 `PULSE_TELEGRAM_FAKE_IP` 设为 `true`。此设置不影响监控和其他通知渠道。详见[通知渠道说明](../../docs/channels.md)。

在构建机生成镜像，再通过受信通道把镜像包传到指定节点。以下示例使用 amd64。

```bash
docker buildx build --platform linux/amd64 --load --provenance=false -t "$PULSE_IMAGE" .
docker save "$PULSE_IMAGE" | gzip > pulse.tar.gz
```

节点上解压后用 `sudo k3s ctr images import pulse.tar` 导入。模板中的 `imagePullPolicy: Never` 要求每次更新前先在节点上导入对应版本。节点重建或清理镜像后也需要重新导入。

在仓库根目录创建独立资源。以下凭据生成步骤只用于全新安装，勿覆盖已有 Secret。

```bash
kubectl apply -f deploy/kubernetes/storage.yaml
python3 - <<'PY' | kubectl -n pulse create -f -
import json, secrets
data = {"username":"admin","password":secrets.token_urlsafe(24),"setup-code":secrets.token_urlsafe(32)}
print(json.dumps({"apiVersion":"v1","kind":"Secret","metadata":{"name":"pulse-bootstrap"},"stringData":data}))
PY
envsubst < deploy/kubernetes/workload.yaml.in | kubectl apply -f -
kubectl -n pulse rollout status deployment/pulse
```

仅 `setup-code` 传给服务。Secret 中预生成的账号密码不会自动创建账号。首次初始化须通过受保护的连接向 `POST /api/setup` 提交 `username`、`password` 和 `code`，其中 `code` 对应 `setup-code`。确认管理员已建立后再配置路由。

```bash
envsubst < deploy/kubernetes/routes.yaml.in | kubectl apply -f -
kubectl -n pulse wait --for=condition=Ready certificate/pulse-tls --timeout=120s
kubectl -n pulse get pods,svc,pvc,ingressroute
```

公网还需添加精确域名的 Cloudflare Tunnel 规则与代理 CNAME。不要覆盖原有应用规则。两个入口都须保留 Host 并支持 WebSocket。

## 运维

在控制台更新初始密码后，Secret 中的初始密码即失效。可移除其中的 `password` 字段，保留 Deployment 引用的 `setup-code`。不要打印或提交整个 Secret。

升级前备份完整的 `/data` 卷，包括数据库及实例主密钥。不要删除 PVC 或命名空间。节点本地卷不提供自动故障转移。跨节点恢复时需同时准备数据卷、密钥和对应的镜像。日常检查使用 `kubectl -n pulse get pods` 和两个入口的 `/healthz`。
