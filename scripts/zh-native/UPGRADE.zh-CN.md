# Paperclip LD4 中文稳定版 · 原生安装、升级与回滚

LD4 基于官方 `paperclipai@2026.1202.0`。原生安装器适用于 Linux managed npm，要求 Python 3.9+、glibc、支持 `RENAME_EXCHANGE` 的本地文件系统，以及服务账号可用的 Node.js 24.11+ 和 npm。Debian 12 x86-64 可直接使用发行包内的 Bookworm Runner。Node、PostgreSQL 和连接器账号由部署方提供。

| 起点 | 操作 |
| --- | --- |
| 新服务账号，尚无实例和 managed shim | 按下节运行 `install`，再配置首个实例 |
| 官方 2026.1202.0、LD1、LD2 或 LD3（含独立 Runner 热修） | 在线 `prepare`，等待任务结束，停服后 `apply`；同版本可交换回升级前的目录 |
| 官方 2026.1117.0 | 提前预置 2026.1202.0，备份并试恢复数据库，停服切换；回滚时同时恢复与旧版本相符的数据 |

### 辨认现有安装

使用服务账号读取 `$PAPERCLIP_HOME/cli/current/.paperclip-zh-revision`。官方原版可能没有该文件。LD1 的提交以 `3cfba2f9` 开头，LD2 为 `2299aee8`，LD3 为 `5d737029`。三者的 CLI 都可能显示 `2026.1202.0`。另外记录服务进程的 `PAPERCLIP_RUNNER_BINARY` 路径与二进制 SHA-256。在同版本升级和回滚中保留原 systemd drop-in 和独立二进制；有显式路径时仍以该路径为准。保留原版管理器及其状态目录，LD4 使用自己的回滚目录。

## 全新安装

以将来运行服务的账号登录，确认 `HOME`、`PATH` 以及自定义 `PAPERCLIP_HOME` 与服务环境一致。从正式版下载 `paperclip-ld-2026.1202.0-zh.4.tar.gz`、`UPGRADE.zh-CN.md` 和 `SHA256SUMS` 至同一目录。在该目录执行：

```bash
set -eu
sha256sum --check --strict SHA256SUMS
bundle=$(mktemp -d "$HOME/.paperclip-ld4.XXXXXXXX")
tar -xzf paperclip-ld-2026.1202.0-zh.4.tar.gz -C "$bundle"
python3 "$bundle/manage.py" install
python3 "$bundle/manage.py" status
"$HOME/.local/bin/paperclipai" onboard --help
```

保留解包目录供状态检查和回滚使用。用该账号执行 `"$HOME/.local/bin/paperclipai" onboard` 选择部署方式，再用同一路径执行 `run`。对于带公网反代的实例，先准备外部 PostgreSQL，配置 `authenticated`、`public`、公开 HTTPS 地址及实际监听地址。systemd 的 `User`、`HOME`、`PATH`、`ExecStart` 应指向同一安装。使用 Codex 订阅的服务账号还需要安装支持所选模型的官方 Codex CLI，并完成账号登录。已有实例从下一节开始。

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

从 [LD4 正式版](https://github.com/LastDreamTeam/paperclip_LDVersion/releases/tag/ld-2026.1202.0-zh.4) 下载 `paperclip-ld-2026.1202.0-zh.4.tar.gz` 和外部 `SHA256SUMS`。外部清单校验压缩包。包内 `SHA256SUMS`、`UI_SHA256SUMS` 和 `RUNTIME_SHA256SUMS` 分别校验管理脚本与清单、前端和运行组件。

```bash
archive=paperclip-ld-2026.1202.0-zh.4.tar.gz
(
  cd "$DOWNLOAD"
  expected=$(awk -v name="$archive" '$2==name {print $1}' SHA256SUMS)
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]]
  printf '%s  %s\n' "$expected" "$archive" | sha256sum --check --strict -
)
BUNDLE=$(svc mktemp -d "$SERVICE_HOME/.paperclip-ld4.XXXXXXXX")
svc tar -xzf - -C "$BUNDLE" < "$DOWNLOAD/$archive"
svc bash -c 'cd "$1" && sha256sum --quiet -c SHA256SUMS && sha256sum --quiet -c UI_SHA256SUMS && sha256sum --quiet -c RUNTIME_SHA256SUMS' _ "$BUNDLE"
ld4() { svc python3 "$BUNDLE/manage.py" "$@"; }
ld4 prepare
ld4 status
```

准备脚本核验目标服务器版本并在同一文件系统预置一套完整的 managed npm 安装。预留至少一份完整安装目录的空间，另计 npm 缓存和备份。若本地尚无目标版本，会从 npm 官方源下载。保留原版本、预置目录、包和 `BUNDLE` 路径。此过程可在旧服务运行时重复执行。整个维护窗口内暂停其他自动升级，避免另一个进程同时执行 `paperclipai install/update`。

## 2. 停写、备份与试恢复

记录一个可登录的原账号及一条带附件的任务。暂停任务调度、等待运行中的工作结束，停止所有共享该安装或数据库的副本。单机执行 `systemctl stop "$UNIT"`。在恢复验收前保持业务停写。

下例在 PostgreSQL 所在机由数据库管理员通过本地套接字执行。远程数据库沿用已配置的管理员连接。设置 `DB` 为实际库名，`RESTORE_DB` 为全新的演练库，`INSTANCE_DIR` 为实际实例目录。同步备份原单元、EnvironmentFile、认证与加密密钥、实例目录之外的附件、对象存储及工作区。跨主机时将备份保存至各自可访问的受限位置。

```bash
: "${INSTANCE_DIR:?请设置实例目录}" "${DB:?请设置真实库名}" "${RESTORE_DB:?请设置全新的演练库名}"
test "$DB" != "$RESTORE_DB"
PGPORT=${PGPORT:-5432}
umask 077
BACKUP=$(mktemp -d /var/backups/paperclip-ld4.XXXXXXXX)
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

恢复库使用原角色、扩展和匹配的编码与排序设置。比较计数并在恢复库核对记录过的任务。保留升级前后端 payload 的副本或文件系统快照。备份应包含 managed npm 安装目录及同级的隐藏回滚目录。

## 3. 切换并验收

```bash
: "${HEALTH_URL:?请设置此实例的完整 /api/health 地址}"
ld4 apply --unit "$UNIT"
ld4 status
svc "$CLI" --version
```

`--unit` 会检查指定 systemd 单元已停止。其他监督程序请先停止所有副本，再使用 `--services-stopped`。完整目录在一次原子交换中切换，前端、后端 Runner 选择逻辑与 Codex 适配器随同一版本目录生效。重复 `apply` 会校验现状，保留第一次切换留下的回滚点。操作中断时保持服务停止，检查 `ld4 status`，重试原命令或执行回滚。

从 **2026.1117.0** 升级时，先对一个实例开放这次启动所需的数据库迁移。**原版本为 2026.1202.0** 时直接沿用原单元的迁移策略。仅执行适用的分支。

```bash
if [[ "$previous" == 2026.1117.0 ]]; then
  dir="/run/systemd/system/$UNIT.d"
  drop="$dir/zz-paperclip-ld4-migrate.conf"
  envfile="$dir/zz-paperclip-ld4-migrate.env"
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

健康接口应返回 `status: ok`。通过日常入口使用原账号登录，核对任务、代理详情、产物和附件；切换为简体中文并刷新。worker 的缓存标识可从 `ld4 status` 和新 `sw.js` 中核对。如已打开的旧标签仍停留在旧界面，在线重新加载。反向代理若自行缓存 `index.html` 或 `sw.js`，刷新这两项的缓存。确认既有任务、用户输入和适配器运行正常后，移除本次创建的临时迁移文件（如有）并执行 `systemctl daemon-reload`，再启动其余副本、恢复写入。

## 4. 回滚与后续更新

停止全部副本，并先保存升级后需要保留的新增数据。运行 `ld4 rollback --unit "$UNIT"`（其他监督程序使用 `--services-stopped`），再运行 `ld4 status` 和 `svc "$CLI" --version`。

- **来自 LD1、LD2、LD3 或官方 2026.1202.0**：回滚命令交换回此次升级前的 managed 安装目录，恢复当时的前端、后端和适配器文件。官方后端版本相同，业务库可继续使用。如果维护期间另有数据库或存储变更，按对应恢复点处理。验收原界面和既有数据。
- **来自 2026.1117.0**：回滚命令用官方 shim 重新激活旧版。若已运行新版迁移，把旧服务指向升级前备份恢复出的独立数据库，同时恢复同一时点的实例配置、密钥、附件和外部存储。保留升级后的库，另行处理写入增量。移除本次临时迁移设置、重读 systemd 配置，启动旧实例并核验健康、原账号及原任务。

保留用于回滚的旧 payload 和 LD4 目录，直到维护窗口结束。官方 `paperclipai update` 切到其他版本时，会启用目标版本随附的后端、适配器、Runner 和前端。继续使用本发行版的修复请取与目标服务器精确匹配的发行包。

## 两个运行故障的排查与验收

### Debian 12 上 Dot 能配对，但聊天没有回复

官方 2026.1202.0 npm 随附的 Linux x86-64 Runner 引用了 `GLIBC_2.38` 和 `GLIBC_2.39`，Debian 12 的 glibc 2.36 无法加载。连接器可以先完成配对，错误直到服务创建 Runner 进程时才出现。同版官方容器中的 Bookworm 二进制最高要求 `GLIBC_2.34`。

| 上游制品 | 固定摘要（SHA-256） |
| --- | --- |
| `ghcr.io/paperclipai/paperclip-runner` 镜像索引 | `d5ce17623db1870915f95f1fd25f0db404af144b6923e14c2c3bf06ce6044c97` |
| Linux amd64 manifest | `d4529d53c6577ccdc87052e50e2162701f8f11d5e5c5bbab3566b405292fef68` |
| 含 Runner 的层 | `40e957747d1ef0cf52dcab9a1b4b26bc0b77b0cb154e7ebcafdbad7e27591c74` |
| `runner-package/dist/bin/paperclip-runnerd` | `762aa38ca9839cf1be799e719c4895b0edacfc5bc91f64e5b709c750788e2566` |

最初修复时，运维在一台 Debian 12 原生实例上核对摘要和 ELF 依赖，以服务账号验证二进制，等所有在途任务结束，将它单独存入持久化目录，用 systemd drop-in 设置绝对路径 `PAPERCLIP_RUNNER_BINARY`，然后仅重启 Paperclip。一次新的真实 Dot 聊天通过了下列三项。系统 glibc、官方 npm Runner、数据库和已有 OAuth 绑定均得到保留。

LD4 启动时先用 `getconf GNU_LIBC_VERSION` 判断 glibc。在 Linux x86-64 上，如果这条命令超时或无法执行，会再异步查询本机 GNU 动态加载器的版本。两次探测都有超时限制。若都未能识别，可将 `PAPERCLIP_RUNNER_BINARY` 指向已验证的独立 Runner 并按下方三步验收。

LD4 为 Linux x86-64、glibc 2.34 至 2.38 的本地 Controller 优先选择独立的 Bookworm Runner。已有明确指定的 `PAPERCLIP_RUNNER_BINARY` 继续优先，包括已生效的运维热修复。排查时先核对服务实际使用的路径、文件摘要、可执行权限及是否存在显式覆盖。切换 Runner 会影响该服务下使用本机 Runner 的所有 Agent。

1. 在 Dot 新建真实聊天并发送一条要求简短回复的消息，在 Paperclip 确认收到此次消息。
2. 在同一条 Dot 对话中收到对应回复，核对内容与本次消息一致。
3. 在执行记录确认对应 assignment 已收尾、heartbeat 成功，且没有未释放或反复重试的运行。将本次记录与历史失败区分开。

### Codex 登录成功，模型却报 `model_not_in_accessible_catalog`

[Issue #2](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/2) 记录了同一服务下两个 Codex 版本并存的情况。登录探测找到了较新的主机 CLI，ACP 启动 app-server 时则选了适配器依赖附带的 `0.156.1`。现场曾为单个 Agent 配置绝对路径 `adapterConfig.env.CODEX_PATH`，使两条路径使用同一 CLI。

LD4 的本地 Codex ACP 适配器会在服务账号的执行环境中选择 Codex CLI，并将结果用于实际运行。已有的显式选择仍有效。先用服务账号确认 `command -v codex`、`codex --version` 及 `codex login status`。若使用 systemd，在服务 `PATH` 中加入安装 Codex 的目录。需要固定到特定安装时，可以设置 `CODEX_PATH` 的绝对路径。模型还须在该账号的实际访问范围内。

用该 Agent 原先选定的模型提交一次只读短任务，确认 ACP 已完成一轮、收到预期回复且运行成功收尾。对话内容或凭据无需贴入公开 Issue。

设备码登录、服务账号的 `CODEX_HOME` 及运行结束状态见包内 [Codex 和 Dot 运维说明](CODEX.zh-CN.md)。

## 从源码重建发行包

在本标签对应的干净检出目录使用锁定的依赖。构建机除仓库的 Node.js、pnpm 及原生构建依赖外，还需要 Python 3.11+。以下从仓库根目录执行：

```bash
pnpm install --frozen-lockfile
export PAPERCLIP_BUILD_COMMIT=$(git rev-parse HEAD)
python3 scripts/fetch-bookworm-runner.py
pnpm --filter @paperclipai/adapter-codex-local build
pnpm --filter @paperclipai/server build
pnpm --filter @paperclipai/ui build
runner=packages/paperclip-runner/dist/bin/ld-bookworm-x64/paperclip-runnerd
python3 -B scripts/zh-native/build.py --revision "$PAPERCLIP_BUILD_COMMIT" --runner "$runner"
```

构建脚本校验前端中的源码提交、service worker、运行组件和 Bookworm Runner 摘要，并在归档内写入逐文件校验清单。
