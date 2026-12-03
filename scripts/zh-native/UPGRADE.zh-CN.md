# Paperclip 稳定中文版 LD2 升级与回滚

LD2 使用官方 `paperclipai` 和 `@paperclipai/server` 的 **2026.1202.0** npm 包。适用于原生 managed npm 安装。Linux 主机需有 Python 3.9 或更新版本、glibc、支持 `RENAME_EXCHANGE` 的本地文件系统，以及服务使用的 Node/npm。

| 当前安装 | 升级 | 回滚 |
| --- | --- | --- |
| 已安装 LD1 的 2026.1202.0 | 停服后原子交换完整前端目录，保留原 CLI 和数据库 | 交换回原有 LD1 文件和中文修订标记 |
| 官方 2026.1202.0 | 同样只交换前端目录 | 恢复原有官方前端 |
| 官方 2026.1117.0 | 提前准备官方 2026.1202.0，停服后用原 CLI 激活，再迁移数据库 | 激活旧版本并使用升级前的数据恢复点 |

## 1. 在线准备

以下示例在同一个管理员 Bash 中执行。为 `UNIT` 设置准确的系统服务名。保持服务运行，查看 `ExecStart` 及实际服务账号。确认 `CLI` 是原来的 managed shim，`NODE_BIN` 是 shim 的 `exec` 行所用 Node 的目录。若有自定义实例、Node 包装器或服务目录，使用实际值。服务账号需要对其 managed 安装有写权限。

```bash
set -euo pipefail
: "${UNIT:?请设置服务名}" "${DOWNLOAD:?请设置发布附件下载目录的绝对路径}"
systemctl show "$UNIT" -p User -p ExecStart -p MainPID
pid=$(systemctl show "$UNIT" -p MainPID --value)
test "$pid" -gt 1
SERVICE_USER=$(getent passwd "$(awk '/^Uid:/ {print $3}' "/proc/$pid/status")" | cut -d: -f1)
proc_env() { awk -v RS='\0' -v key="$1=" 'index($0,key)==1 {print substr($0,length(key)+1)}' "/proc/$pid/environ"; }
SERVICE_HOME=$(proc_env HOME)
SERVICE_HOME=${SERVICE_HOME:-$(getent passwd "$SERVICE_USER" | cut -d: -f6)}
PAPERCLIP_HOME=$(proc_env PAPERCLIP_HOME)
PAPERCLIP_HOME=${PAPERCLIP_HOME:-"$SERVICE_HOME/.paperclip"}
CLI=${CLI:-"$SERVICE_HOME/.local/bin/paperclipai"}
NODE_BIN=${NODE_BIN:-$(dirname "$(readlink -f "/proc/$pid/exe")")}
svc() { sudo -u "$SERVICE_USER" env HOME="$SERVICE_HOME" PAPERCLIP_HOME="$PAPERCLIP_HOME" PAPERCLIP_CLI="$CLI" PATH="$NODE_BIN:$(dirname "$CLI"):/usr/local/bin:/usr/bin:/bin" "$@"; }
svc "$NODE_BIN/node" --version
svc npm --version
previous=$(svc "$CLI" --version | awk 'NR==1 {print $1}')
case "$previous" in 2026.1117.0|2026.1202.0) ;; *) echo "不支持的起始版本 $previous"; exit 1;; esac
```

从同一 GitHub Release 下载 `paperclip-ld-2026.1202.0-zh.2.tar.gz` 和外部 `SHA256SUMS`。外部清单校验压缩包。解压后的 `SHA256SUMS` 校验程序、说明与版本信息，`UI_SHA256SUMS` 逐文件校验前端。

```bash
archive=paperclip-ld-2026.1202.0-zh.2.tar.gz
(
  cd "$DOWNLOAD"
  expected=$(awk -v name="$archive" '$2==name {print $1}' SHA256SUMS)
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]]
  printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --strict -
)
BUNDLE=$(svc mktemp -d "$SERVICE_HOME/.paperclip-ld2.XXXXXXXX")
svc tar -xzf - -C "$BUNDLE" < "$DOWNLOAD/$archive"
svc bash -c 'cd "$1" && sha256sum --quiet -c SHA256SUMS && sha256sum --quiet -c UI_SHA256SUMS' _ "$BUNDLE"
ld2() { svc python3 "$BUNDLE/manage.py" "$@"; }
ld2 prepare
ld2 status
```

准备脚本核验官方服务器的完整源码修订，预置新界面并记下原有界面的全量摘要。若本地尚无目标版本，会从 npm 官方源下载。保留原版本、预置目录、包和 `BUNDLE` 路径。此过程可在旧服务运行时重复执行。整个维护窗口内暂停其他自动升级，避免另一个进程同时执行 `paperclipai install/update`。

## 2. 停写、备份与试恢复

记录一个可登录的原账号及一条带附件的任务。暂停任务调度、等待运行中的工作结束，停止所有共享该安装或数据库的副本。单机执行 `systemctl stop "$UNIT"`。在恢复验收前保持业务停写。

下例在 PostgreSQL 所在机由数据库管理员通过本地套接字执行。远程数据库沿用已配置的管理员连接。设置 `DB` 为实际库名，`RESTORE_DB` 为全新的演练库，`INSTANCE_DIR` 为实际实例目录。同步备份原单元、EnvironmentFile、认证与加密密钥、实例目录之外的附件、对象存储及工作区。跨主机时将备份保存至各自可访问的受限位置。

```bash
: "${INSTANCE_DIR:?请设置实例目录}" "${DB:?请设置真实库名}" "${RESTORE_DB:?请设置全新的演练库名}"
test "$DB" != "$RESTORE_DB"
PGPORT=${PGPORT:-5432}
umask 077
BACKUP=$(mktemp -d /var/backups/paperclip-ld2.XXXXXXXX)
db() { sudo -u postgres "$@"; }
db pg_dump -p "$PGPORT" -Fc -d "$DB" > "$BACKUP/before.dump"
tar --acls --xattrs -czf "$BACKUP/instance.tgz" -C "$(dirname "$INSTANCE_DIR")" "$(basename "$INSTANCE_DIR")"
tar -tzf "$BACKUP/instance.tgz" >/dev/null
owner=$(db psql -p "$PGPORT" -d "$DB" -Atc 'SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()')
db createdb -p "$PGPORT" -T template0 -O "$owner" "$RESTORE_DB"
db pg_restore -p "$PGPORT" --exit-on-error -d "$RESTORE_DB" < "$BACKUP/before.dump"
for name in "$DB" "$RESTORE_DB"; do
  db psql -p "$PGPORT" -d "$name" -v ON_ERROR_STOP=1 -c 'SELECT (SELECT count(*) FROM companies) AS companies, (SELECT count(*) FROM issues) AS issues'
done
```

恢复库使用原角色、扩展和匹配的编码与排序设置。比较计数并在恢复库核对记录过的任务。保留升级前后端 payload 的副本或文件系统快照。LD2 会在 2026.1202.0 payload 内保存原界面及切换记录，`ld2 status` 显示具体路径；备份包含隐藏目录。

## 3. 切换并验收

```bash
: "${HEALTH_URL:?请设置此实例的完整 /api/health 地址}"
ld2 apply --unit "$UNIT"
ld2 status
svc "$CLI" --version
```

`--unit` 会检查指定 systemd 单元已停止。其他监督程序请先停止所有副本，再使用 `--services-stopped`。完整目录在一次原子交换中切换，新旧静态文件和 service worker 始终成套。重复 `apply` 会校验现状，保留第一次切换留下的回滚点。操作中断时保持服务停止，检查 `ld2 status`，重试原命令或执行回滚。

从 **2026.1117.0** 升级时，先对一个实例开放这次启动所需的数据库迁移。**原版本为 2026.1202.0** 时直接沿用原单元的迁移策略。仅执行适用的分支。

```bash
if [[ "$previous" == 2026.1117.0 ]]; then
  dir="/run/systemd/system/$UNIT.d"
  drop="$dir/zz-paperclip-ld2-migrate.conf"
  envfile="$dir/zz-paperclip-ld2-migrate.env"
  test ! -e "$drop" && test ! -e "$envfile" || exit 1
  mkdir -p "$dir"
  printf '%s\n' 'PAPERCLIP_MIGRATION_AUTO_APPLY=true' > "$envfile"
  printf '[Service]\nEnvironmentFile=%s\n' "$envfile" > "$drop"
  systemctl daemon-reload
fi
systemctl start "$UNIT"
journalctl -u "$UNIT" -n 80 --no-pager
curl --fail --silent --show-error --retry 12 --retry-connrefused --retry-delay 2 "$HEALTH_URL"
```

健康接口应返回 `status: ok`。通过日常入口使用原账号登录，核对任务、代理详情、产物和附件；切换为简体中文并刷新。worker 的缓存标识可从 `ld2 status` 和新 `sw.js` 中核对。如已打开的旧标签仍停留在旧界面，在线重新加载。反向代理若自行缓存 `index.html` 或 `sw.js`，刷新这两项的缓存。确认既有任务、用户输入和适配器运行正常后，移除本次创建的临时迁移文件（如有）并执行 `systemctl daemon-reload`，再启动其余副本、恢复写入。

## 4. 回滚与后续更新

停止全部副本，并先保存升级后需要保留的新增数据。运行 `ld2 rollback --unit "$UNIT"`（其他监督程序使用 `--services-stopped`），再运行 `ld2 status` 和 `svc "$CLI" --version`。

- **来自 LD1 或官方 2026.1202.0**：回滚命令交换回此次升级前的整套前端，并恢复原中文修订标记或其原有的缺省状态。官方后端版本相同，业务库可继续使用。如果维护期间另有数据库或存储变更，按对应恢复点处理。验收原界面和既有数据。
- **来自 2026.1117.0**：回滚命令用官方 shim 重新激活旧版。若已运行新版迁移，把旧服务指向升级前备份恢复出的独立数据库，同时恢复同一时点的实例配置、密钥、附件和外部存储。保留升级后的库，另行处理写入增量。移除本次临时迁移设置、重读 systemd 配置，启动旧实例并核验健康、原账号及原任务。

保留用于回滚的旧 payload 和 LD2 目录，直到维护窗口结束。官方 `paperclipai update` 切到其他版本时，会启用目标版本自带的前端。继续使用中文界面请取与目标服务器精确匹配的发行包。

## 从源码重建

在本发行版对应的干净源码提交上，按仓库开发说明安装锁定的依赖并完成 UI 生产构建。将 `PAPERCLIP_BUILD_COMMIT` 设为该完整提交，再从仓库根目录执行：

```bash
export PAPERCLIP_BUILD_COMMIT=$(git rev-parse HEAD)
pnpm --filter @paperclipai/ui build
python3 -B scripts/zh-native/build.py --revision "$PAPERCLIP_BUILD_COMMIT"
```

相同的前端文件、源文件及 Python/zlib 环境会生成相同的压缩包；打包程序输出该包的 SHA-256。
