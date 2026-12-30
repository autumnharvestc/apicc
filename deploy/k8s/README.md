# ApiTern 服务端 k8s 部署

使用离线交付目录时，先按该目录 README.md 的“交付镜像”核对来源，在每个可调度节点分别核对已有镜像或导入同批归档。使用随包固定版本且禁止拉取的部署清单，跳过源码构建。把部署模板复制到私有工作目录再按下文替换环境相关配置，保留 deploy/k8s 层级。上线前后核对版本和实际镜像 ID，遇到冲突勿覆盖原有镜像。

k3s 的 `ctr images list` 显示描述符摘要。导入前用交付检查器 `--descriptor` 核对服务镜像有可信的 `descriptorId`。旧格式归档若只提供配置摘要，须停止这条导入路径。

## 源码构建

纯 manifests（无 helm）。前置：本地已构建镜像 `apitern-server:local`
（仓库根 `docker build -t apitern-server:local .`），单节点集群（k3s / minikube / Docker
Desktop k8s）需将其导入节点镜像（如 `k3s image import` / `minikube image load`）。

## 准备可信入口

镜像使用 `apitern-server`。保留现有 `apicc-server` 工作负载、服务、标签、入口、ConfigMap、Secret 和 PVC 的名称，避免升级时意外新建第二个写入实例或空卷。新配置使用 `APITERN_`，原有 `APICC_` 同样生效。更新前核对当前命名空间、实际挂载与原调度模式，检查 Secret 和 ConfigMap 中的同一项只使用一种前缀。新旧值冲突会阻止服务启动。

模板使用一个命名空间、单副本 `Recreate`、一个可写 RWO PVC 和 ClusterIP 服务。部署系统需准备支持 NetworkPolicy 的网络插件、可用 StorageClass、已有 HTTPS Ingress 控制器及其公开入口。没有这些前提时先在隔离环境补齐。不要将后端 HTTP 端口直接开放给团队。

1. 复制清单到部署环境，设置当前命名空间。将 `control.example.test` 换成有可信证书的真实主机名，并将 DNS 指向入口。核对 `ingress.yaml` 的规则、TLS 主机、IngressClass，`configmap.yaml` 的公开源和控制地址必须使用相同域名及端口。公开源不含路径，代理控制地址带 `/api/v1`。
2. 配置入口只接受 HTTPS 或强制 HTTP 跳转，保留原 Host，转发同源 `/` 及 `/api`，支持业务所需请求体大小及长轮询超时。密钥和完整证书链由证书管理系统创建为同命名空间的 `apicc-ingress-tls`。浏览器、桌面和代理须信任此链。
3. 把 `network-policy.yaml` 中控制器命名空间与 Pod 标签改成实际值，检查其他策略未额外放行后端。受信入口终止 TLS 后经私有 HTTP 访问后端，须禁止绕过。若使用 hostNetwork 控制器或网络插件不执行策略，先落实等效隔离。非受信 Pod 不应能直连 `apicc-server:8080`。
4. 将初始管理员一次性激活码保存在私有目录的受限文件中，32 至 128 位随机 base64url 字符，不含末尾换行。已有账号的还原库使用不含激活码的同名 Secret。需要项目凭据时，将独立的 32 字节原始主密钥通过密钥系统只读挂载给服务用户。在 ConfigMap 中设置 `APITERN_EXECUTION_MATERIALS_MASTER_KEY_FILE` 为服务内路径，并设置 `APITERN_EXECUTION_MATERIALS_KEY_ID` 为稳定标识。恢复时同时使用原密钥和原标识，详见[独立密钥说明](../../docs/deploy.md#在线项目凭据的独立主密钥)。

以下示例在设置好集群、命名空间和上述清单后运行。使用新命名空间验证，升级时保持原卷名和原配置。

```bash
kubectl apply -f deploy/k8s/network-policy.yaml
kubectl apply -f deploy/k8s/configmap.yaml
kubectl create secret generic apicc-server-admin --from-literal=APITERN_SERVER_ADMIN_USERNAME=admin \
  --from-file=APITERN_SERVER_ADMIN_ACTIVATION_CODE=/secure/apicc/activation-code
kubectl apply -f deploy/k8s/pvc.yaml
kubectl apply -f deploy/k8s/service.yaml
kubectl apply -f deploy/k8s/deployment.yaml
kubectl apply -f deploy/k8s/ingress.yaml
kubectl rollout status deploy/apicc-server --timeout=180s
kubectl get pvc apicc-server-data
kubectl get ingress apicc-server
curl --fail --retry 12 --retry-connrefused --retry-delay 2 --retry-max-time 60 \
  --connect-timeout 3 --max-time 5 https://control.example.test/api/v1/ping
```

从另一台终端用受信浏览器在同一 HTTPS 地址完成激活，登录后刷新、进入工作区、退出，再验证旧会话失效。移除一次性部署凭据并按同卷重建，避免沿用密码或再发激活码。检查用户与项目仍在。

```bash
kubectl patch secret apicc-server-admin --type=merge -p '{"data":{"APITERN_SERVER_ADMIN_ACTIVATION_CODE":null,"APICC_SERVER_ADMIN_ACTIVATION_CODE":null}}'
kubectl rollout restart deploy/apicc-server
kubectl rollout status deploy/apicc-server --timeout=180s
curl --fail --retry 12 --retry-connrefused --retry-delay 2 --retry-max-time 60 \
  --connect-timeout 3 --max-time 5 https://control.example.test/api/v1/ping
```

## 单副本与卷恢复

记录镜像摘要、实际 PVC、PV、StorageClass 及合成项目和修订编号。先按[全局调度交接](../../docs/deploy.md#全局调度交接)以平台管理员读取 `GET /api/v1/scheduler/control`，用最新的 `expectedVersion` 切至 `disabled` 并回读，再将原服务和恢复副本的 ConfigMap 分别设为 `APITERN_SCHEDULER_MODE: "disabled"`。保持其他写入暂停，等待归档，停止原代理。确认服务缩容至零、卷卸载后才可快照。普通重建不删除 PVC。

```bash
kubectl get deploy apicc-server -o jsonpath='{.spec.template.spec.volumes[?(@.name=="data")].persistentVolumeClaim.claimName}'
kubectl get pvc apicc-server-data -o wide
kubectl scale deploy/apicc-server --replicas=0
kubectl wait --for=delete pod -l app=apicc-server --timeout=180s
```

以下是同命名空间内的 CSI 示例，需集群已有快照控制器、兼容驱动及保留型快照类。替换类名和示例编号，先创建快照，等 `kubectl get volumesnapshot apicc-cold-01` 的 `READYTOUSE` 为真后再创建恢复 PVC。容量至少覆盖源卷。没有快照能力时由存储系统停写复制到独立卷，核对非空数据库和字节一致性。

```yaml
apiVersion: snapshot.storage.k8s.io/v1
kind: VolumeSnapshot
metadata:
  name: apicc-cold-01
spec:
  volumeSnapshotClassName: retained-snapshots
  source:
    persistentVolumeClaimName: apicc-server-data
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: apicc-restored-01
spec:
  storageClassName: original-storage-class
  dataSource:
    name: apicc-cold-01
    kind: VolumeSnapshot
    apiGroup: snapshot.storage.k8s.io
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 5Gi
```

保持原实例停止，用独立部署副本、独立选择器和隔离的测试入口挂载恢复卷。确认 `/data/metadata.mv.db` 非空后再启动，阻断生产出网，禁用调度，带原配置及独立密钥重验登录和修订。升级用另一份副本，替换镜像为不可变标签或摘要。失败时先停止试运行实例，再用原镜像及原卷回退。核对数据和密钥后再恢复入口及调度。不得将两个进程同时挂到同一 H2 库。

演练副本保持停用。正式恢复前先核对待触发记录，只在唯一接管的实例用新读取的版本交接回原模式，回读成功后再同步 ConfigMap 并重启。模板默认值 `embedded` 仅用于对应的库。不要在启用前重套默认配置。
