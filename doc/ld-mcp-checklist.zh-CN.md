# LD 部署核对清单 · Codex 与 MCP

适用于启用鉴权的自托管实例，尤其是通过反向代理接入 `codex_local` 的场景。先确认出错的是哪条路径。面向外部助手的 `/mcp/paperclip`、运行中的连接工具和项目工具使用不同凭证，不能互换。

## 给智能体指定 Codex CLI（[#6](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/6)）

**官方 MCP 的 `paperclip_update_agent` 无法写入 `adapterConfig.env`。** 即使同意了 `paperclip:configure`，`changes.adapterConfig` 也只接受 `model` 和 `reasoningEffort`。传入 `env`、`command` 或 `timeoutSec` 会被[工具参数校验](../server/src/services/public-mcp/expanded-capabilities.ts)拒绝。补 `CODEX_PATH` 请用有该智能体配置权限的操作员账号，走面板或完整的 Paperclip CLI。

1. 在**实际运行智能体的环境**内，以运行账号执行目标程序的绝对路径加 `--version`，例如 `/opt/bin/codex --version`。确认路径、可执行权限和版本。容器或远程执行器内的路径可能不同于宿主机。托管的 Paperclip Runner 需另按其提供方配置核对。
2. 推荐在面板打开目标智能体 → **密钥（Secrets）** → **环境变量（Environment variables）**。选“添加变量”或编辑已有的 `CODEX_PATH`，用普通值填写程序的绝对路径，保留其他变量及密钥引用，保存。不要把启动参数或 API 密钥写进路径。
3. 重新打开配置，确认变量名仍在。普通值在 API 回读时会脱敏。启动一次新任务，核对该次运行的 CLI 版本和 MCP 握手结果。旧运行不会因保存而自动切换程序。

### 使用完整 CLI

在操作员终端使用与实例匹配的 `paperclipai`。源码部署可在仓库根目录用 `pnpm --silent paperclipai` 调用。先检查当前身份和实例，避免继承智能体的 `PAPERCLIP_API_KEY`。需要登录时用 `paperclipai auth login --api-base https://paperclip.example.com --no-browser`，将示例域名改成实际实例地址并完成浏览器授权。服务账号的凭据隔离和撤销步骤见 [CLI 授权说明](ld-cli-access.zh-CN.md)。

**提交 `env` 会替换整组环境变量。** [更新接口](../server/src/routes/agents.ts)默认浅合并同一适配器的配置，未提交的 `model` 等同级字段保留，`env` 内遗漏的键会被删除。已有其他变量时优先用面板。自动化更新时须保留全部原有绑定、密钥引用和脱敏占位，带上本次读取的 `configurationRevision` 作为 `expectedConfigurationRevision`。遇到 409 先重新读取并核对差异。

以下 Bash 示例只适用于新配置，检测到已有环境变量便停止。替换实例地址、智能体 UUID 和执行环境中的路径后运行。

```bash
(
  set -eo pipefail
  base='https://paperclip.example.com'
  agent='替换为智能体 UUID'
  codex='/opt/bin/codex'
  payload=$(paperclipai agent configuration "$agent" --api-base "$base" --json |
    node -e '
      const cfg = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
      if (cfg.adapterType !== "codex_local" || !cfg.configurationRevision ||
          Object.keys(cfg.adapterConfig.env ?? {}).length > 0) {
        throw new Error("请在面板核对适配器和现有环境变量")
      }
      console.log(JSON.stringify({
        expectedConfigurationRevision: cfg.configurationRevision,
        adapterConfig: { env: { CODEX_PATH: process.argv[1] } }
      }))
    ' "$codex")
  paperclipai agent update "$agent" --api-base "$base" --payload-json "$payload"
)
```

## 检查运行时工具（[#8](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/8)）

1. 从执行环境检查 `PAPERCLIP_API_URL` 对应实例的 DNS、证书和 `GET /api/health`。健康检查成功只表示服务可达。核对[反向代理配置](DEVELOPING.md#running-behind-a-reverse-proxy)，确保下表两条路径都能转发 POST，保留请求正文、`Content-Type: application/json` 和 `Authorization`，避免跳到网页登录页或被前端 HTML 接管。
2. 用有负责用户的普通任务启动一次新的智能体运行。核对运行记录中实际下发的工具和服务端同一时间的请求。服务端为每次运行分发凭证，无需把它们复制到客户端配置。没有绑定任务的独立心跳无法完成这组检查。

| 端点 | 运行所需的凭证和上下文 |
| --- | --- |
| `POST /mcp/runtime-tools` | 当前运行的连接工具令牌，作用域为 `connection_intents`。服务端检查运行状态、负责用户和任务绑定。 |
| `POST /api/mcp/project-tools` | 绑定智能体、公司和任务的活动运行 JWT。客户端可能把服务名 `Paperclip projects` 显示为 `Paperclip_projects`。 |

两个端点的正常握手都是 `initialize` 返回 200 和协议版本 `2025-03-26`，`notifications/initialized` 返回 202，`tools/list` 返回 200 和工具列表。还要检查 JSON-RPC 响应中的 `error` 和工具结果里的 `isError`。仅用浏览器打开路径无法验证握手，连接工具在通过鉴权的 GET 探测上返回 405。

| 现象 | 如何判断和处理 |
| --- | --- |
| `Paperclip_projects` 启动或传输失败 | 先查同次运行是否有 `initialize` 到达服务端。无请求时核对 CLI 路径和版本、执行环境到反代的网络及证书。有请求时按下列状态码排查。若返回重定向或 HTML，检查路径重写和代理鉴权。 |
| 401 或 403 | 核对凭证种类、任务和公司是否匹配、运行是否仍有效，以及代理是否保留了认证头。让新运行重新取得凭证，切勿复用旧令牌或放宽访问控制。 |
| 400 或旧版的 500 `type_error` | 已复现通过鉴权后缺少请求正文引发的 500。本版对未解析到 JSON 对象或缺少字符串 `method` 的请求返回 400。检查是否丢失正文、误发纯文本或使用数组批量请求。有效请求仍返回 500 时需单独排查。 |
| `/mcp/runtime-tools` 返回 422 | 若提示 `Connection requests require a task-bound heartbeat run`，用绑定任务的运行重新验证。若在 `tools/call` 发生，查看具体错误并核对所请求的服务和工具是否可用。仅凭 422 无法断定是旧 CLI 引起。 |
| 提示设置 `adapterConfig.timeoutSec` | [适配器启动日志](../packages/adapter-utils/src/execution-target.ts)说明本次超时策略。未设置或填 0 时，本地和 SSH 默认无适配器总时限，远程沙箱默认 14,400 秒。需要限时可设正数秒。只有出现实际超时错误才按超时排查，其他层的时限仍独立生效。 |
| `POST /api/issues/{id}/monitor/check-now` 返回 409，提示 `Issue has no scheduled monitor` | [立即检查](../server/src/routes/issues.ts)用于已有监控或等待中的计划重试。两者都没有时这是预期结果。刷新任务，查看下次检查时间或重试状态，需要定期检查时先安排监控。不要循环调用此接口唤醒普通任务。 |

旧版现场缺少完整的脱敏请求和错误栈，无法确认当时 500、422 和传输失败是否同源。若仍可复现，记录 LD 版本、实际 CLI 版本、执行环境、时间、运行 ID、路径、JSON-RPC 方法、HTTP 状态及脱敏错误。请勿公开认证头、令牌、完整环境变量或工具参数。
