# Pulse 在 K3s 上的部署

这组模板适合单实例 SQLite、Traefik 与 cert-manager 的 K3s 集群，支持通过容器镜像仓库与 GitLab CI 自动部署，也支持节点本地导入镜像的离线部署。模板中不包含实际域名、凭据、业务监控或镜像仓库密码。

## 运行条件

- 确认当前 kubectl 上下文和节点。工作负载固定在指定节点，使用 `local-path` 的 5 GiB RWO 卷。Recreate 策略避免两个调度器同时写入。更新期间会短暂停止检测。
- 模板使用宿主机网络，让单栈 Pod 可以检查节点可达的 IPv6 服务。选用未被占用的非特权端口，并通过节点防火墙限制直连。
- Pulse 通过 `ClusterFirstWithHostNet` 使用集群 DNS。若各节点使用独立的 Fake-IP 网关，请在 `kube-dns` Service 上设置 [`trafficDistribution: PreferSameNode`](https://kubernetes.io/docs/reference/networking/virtual-ips/#traffic-distribution-control)，并确保 Pulse 所在节点有就绪的 CoreDNS 副本且使用本机上游。缺少本地副本时，DNS 查询可能回退到其他节点，返回的虚拟地址可能与本机出口不匹配。
- 进程使用 UID/GID 1000，丢弃全部 capabilities，禁用 ServiceAccount 自动挂载。Linux 的 `ping_group_range` 需要包含此 GID。
- 对外路由需要 Traefik 的 `web`、`websecure` 和 `cloudflare` 入口、签发内网证书的 ClusterIssuer，以及指向相应入口的 DNS 和隧道路由。

## 首次安装

在部署终端设置下列环境变量。示例值请替换为自己的节点、端口、镜像、域名和证书签发器。域名不含协议或路径。请勿提交渲染后的清单、Secret 或 kubeconfig。

```bash
export PULSE_NODE=worker-example
export PULSE_HOST_PORT=18080
export PULSE_IMAGE=registry.example.org/pulse:local-build
export PULSE_IMAGE_PULL_POLICY=IfNotPresent
export PULSE_IMAGE_PULL_SECRET=pulse-registry
export PULSE_LAN_HOST=pulse.internal.example.org
export PULSE_PUBLIC_HOST=pulse.example.org
export PULSE_ISSUER=example-issuer
```

通知网络权限在控制台的「通知 → 编辑渠道 → 高级设置」中按渠道保存。使用 Fake-IP 网关时，只给需要的渠道开启「允许所有保留地址」。详见[通知渠道说明](../../docs/channels.md)。

如果使用节点本地镜像而非镜像仓库，在构建机生成镜像并设置 `PULSE_IMAGE_PULL_POLICY=Never`、留空 `PULSE_IMAGE_PULL_SECRET`：

```bash
docker buildx build --platform linux/amd64 --load --provenance=false -t "$PULSE_IMAGE" .
docker save "$PULSE_IMAGE" | gzip > pulse.tar.gz
```

节点上解压后用 `sudo k3s ctr images import pulse.tar` 导入。节点重建或清理镜像后也需要重新导入。

在仓库根目录创建独立资源。以下凭据生成步骤只用于全新安装，勿覆盖已有 Secret。

```bash
kubectl apply -f deploy/kubernetes/storage.yaml
python3 - <<'PY' | kubectl -n pulse create -f -
import json, secrets
data = {"username":"admin","password":secrets.token_urlsafe(24),"setup-code":secrets.token_urlsafe(32)}
print(json.dumps({"apiVersion":"v1","kind":"Secret","metadata":{"name":"pulse-bootstrap"},"stringData":data}))
PY
node deploy/kubernetes/render-workload.mjs | kubectl apply -f -
kubectl -n pulse rollout status deployment/pulse
```

仅 `setup-code` 传给服务。Secret 中预生成的账号密码不会自动创建账号。首次初始化须通过受保护的连接向 `POST /api/setup` 提交 `username`、`password` 和 `code`，其中 `code` 对应 `setup-code`。确认管理员已建立后再配置路由。

```bash
envsubst < deploy/kubernetes/routes.yaml.in | kubectl apply -f -
kubectl -n pulse wait --for=condition=Ready certificate/pulse-tls --timeout=120s
kubectl -n pulse get pods,svc,pvc,ingressroute
```

公网还需添加精确域名的 Cloudflare Tunnel 规则与代理 CNAME。不要覆盖原有应用规则。两个入口都须保留 Host 并支持 WebSocket。

## GitLab CI 自动部署

仓库根目录的 `.gitlab-ci.yml` 与 `deploy/kubernetes/production.yml` 会在受保护的默认分支通过验证与构建后，自动推送镜像到 GitLab Container Registry，通过最小权限 RBAC 滚动更新 `pulse` 命名空间中的 Deployment 与 Service，随后验证内网 HTTPS 的 `/healthz` 和前端资源。

1. 在集群中创建最小权限角色（仅允许管理 `pulse` 命名空间内的 `Deployment/pulse` 与 `Service/pulse`）：

   ```bash
   kubectl apply -f deploy/kubernetes/ci-access.yaml
   ```

2. 在 GitLab 项目中创建只读镜像仓库的 Deploy Token（仅授予 `read_registry` 权限），并在集群中创建对应的 `docker-registry` Secret：

   ```bash
   kubectl -n pulse create secret docker-registry pulse-registry \
     --docker-server="registry.example.org:5050" \
     --docker-username="<deploy-token-user>" \
     --docker-password="<deploy-token-password>"
   ```

3. 选择集群认证方式（推荐 **GitLab Agent for Kubernetes**，免静态 kubeconfig 与定期轮换）：

   - **方式 A（推荐）：GitLab Agent for Kubernetes (`agentk`)**
     在共享或独立代理仓库中配置 `ci_access` 并限定 `environments: [production]`：在 GitLab CE 中使用默认的 `access_as.agent`，在 `pulse` 命名空间将 `agentk` 的 `ServiceAccount` 通过 `RoleBinding` 绑定到 `Role/gitlab-deploy`（无需任何 `ClusterRole`）；在 GitLab EE/SaaS 中也可进一步启用 `access_as.ci_job` 并绑定 `Group: gitlab:project_env:<project-id>:production`。随后在 GitLab 变量中配置 `KUBE_CONTEXT`（如 `<agent-project>:<agent-name>`），无需保存 `KUBE_CONFIG`。
   - **方式 B（备用）：短期 ServiceAccount kubeconfig**
     未启用 GitLab Agent 时，可使用 `deploy/kubernetes/refresh-access.mjs` 生成 90 天有效期的 kubeconfig 写入 `KUBE_CONFIG`（Protected、Masked & Hidden File 变量），到期前重跑即可轮换：

     ```bash
     GITLAB_HOST=gitlab.example.org GITLAB_PROJECT=owner/pulse \
       node deploy/kubernetes/refresh-access.mjs
     ```

4. 在 GitLab 项目的「Settings → CI/CD → Variables」中配置受保护变量：

   | 变量                      | 类型                               | 作用域       | 说明                                                                     |
   | ------------------------- | ---------------------------------- | ------------ | ------------------------------------------------------------------------ |
   | `KUBE_CONTEXT`            | Variable（Protected）              | `production` | GitLab Agent 上下文（如 `owner/k8s-agent:k8s`）；与 `KUBE_CONFIG` 二选一 |
   | `KUBE_CONFIG`             | File（Protected、Masked & Hidden） | `production` | 仅在未使用 GitLab Agent 时配置                                           |
   | `PULSE_NODE`              | Variable（Protected）              | `production` | 目标节点 `kubernetes.io/hostname`                                        |
   | `PULSE_HOST_PORT`         | Variable（Protected）              | `production` | 宿主机监听端口（1024–65535）                                             |
   | `PULSE_PUBLIC_HOST`       | Variable（Protected）              | `production` | 可选，公网域名（不含协议与路径）                                         |
   | `PULSE_IMAGE_PULL_SECRET` | Variable（Protected）              | `production` | 拉取私有仓库的 Secret 名称（例如 `pulse-registry`）                      |
   | `PULSE_LAN_HOST`          | Variable（Protected）              | `*`          | 内网 HTTPS 域名（不含协议与路径，用于部署后验证与环境链接）              |
   | `HOMELAB_CA`              | File（Protected）                  | `*`          | 可选，内网自签根证书 PEM，部署与验证阶段用于信任自签 TLS                 |

5. 如需临时改为手动发布，可在触发流水线时设置 `HOLD_DEPLOY=true`。

## 运维

在控制台更新初始密码后，Secret 中的初始密码即失效。可移除其中的 `password` 字段，保留 Deployment 引用的 `setup-code`。不要打印或提交整个 Secret。

升级前备份完整的 `/data` 卷，包括数据库及实例主密钥。不要删除 PVC 或命名空间。节点本地卷不提供自动故障转移。跨节点恢复时需同时准备数据卷、密钥和对应的镜像。日常检查使用 `kubectl -n pulse get pods` 和两个入口的 `/healthz`。
