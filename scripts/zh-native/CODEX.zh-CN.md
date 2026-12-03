# 原生部署的 Codex 登录与运行排查

## 无 tmux 的设备码登录

在有交互终端的 SSH 会话中，以**启动 Paperclip 的服务账号**运行官方 Codex CLI。先核对 systemd 单元的 `User`、服务使用的 `HOME`、共享 `CODEX_HOME` 和 CLI 的绝对路径。登录写入的凭据必须能被目标 Agent 使用。已绑定独立 AI 账号的 Agent 应保留原绑定。

以下示例通过 `sudo` 切换账号。将三个变量替换为本机核实值。若服务显式指定共享 `CODEX_HOME`，请在两次 `env` 调用中都加入 `CODEX_HOME="/实际共享目录"`。

```bash
SERVICE_USER=paperclip
SERVICE_HOME=/data/apps/paperclip
CODEX=/absolute/path/to/codex

sudo -u "$SERVICE_USER" -- env HOME="$SERVICE_HOME" "$CODEX" --version
sudo -u "$SERVICE_USER" -- env HOME="$SERVICE_HOME" "$CODEX" login status
```

`login status` 已显示预期订阅时，直接做任务验收。新账号先在 ChatGPT 账号的安全设置或工作区策略中确认已启用设备码授权。运行下列命令，保持终端打开，在自己的浏览器打开官方验证地址，核实账号和工作区后输入当次设备码。设备码与凭据仅供本人使用。

```bash
sudo -u "$SERVICE_USER" -- env HOME="$SERVICE_HOME" "$CODEX" login --device-auth
sudo -u "$SERVICE_USER" -- env HOME="$SERVICE_HOME" "$CODEX" login status
```

使用 systemd 的机器也可在临时服务的私有终端中执行。它需要同一条 SSH 会话保持连通，退出后 systemd 回收临时单元。

```bash
sudo systemd-run --quiet --pty --wait --collect --uid="$SERVICE_USER" \
  --setenv="HOME=$SERVICE_HOME" --working-directory="$SERVICE_HOME" \
  "$CODEX" login --device-auth
```

若使用自定义共享 `CODEX_HOME`，在 `systemd-run` 中加入 `--setenv="CODEX_HOME=/实际共享目录"`。设备码请求在签发前返回 HTTP 403 时，检查此账号的设备码策略及该主机到 OpenAI 的官方网络访问条件。登录得到批准后，以目标模型发送一条只读任务，核对实际 CLI、回复和本次 run 的终态。[OpenAI CLI 登录说明](https://developers.openai.com/codex/auth/) · [Paperclip Codex 适配器说明](https://docs.paperclip.ing/reference/adapters/codex/)

## 公网反代上的账号和权限

- 在 `authenticated + public` 部署中，健康接口的 `localAiLoginSupported=false` 表示当前服务禁用了托管的本机 AI 登录。保留现有反代与 Runtime 的隔离策略，使用上一节的服务账号登录路径。[Issue #3](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/3)
- 公共 MCP 的 `paperclip_update_agent` 只接受 `adapterConfig.model` 和 `adapterConfig.reasoningEffort`。需要设置 `adapterConfig.env` 时，使用具有该 Agent 配置权限的面板，或经授权的 `paperclipai agent update <agentId> --payload-json`。编辑前核对现有配置和密钥引用，以免替换其他字段。LD 稳定版的本地 ACP 会选服务账号安装的 CLI，一般无需逐个填写 `CODEX_PATH`。[Issue #6](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/6)
- CLI 的 board 身份由有权管理对应公司的用户批准。使用准备执行管理操作的本地账号，给 `--api-base` 指定可从浏览器访问的实例根 URL（如 `https://paperclip.example.com`）。凭据按 API 基址保存在该本地账号的 Paperclip 凭据存储中。系统服务和日常管理员可以使用不同账号。[Issue #7](https://github.com/LastDreamTeam/paperclip_LDVersion/issues/7)

```bash
paperclipai auth login --api-base "$INSTANCE_URL" --company-id "$COMPANY_ID" --no-browser
# 在浏览器里用已有 board 账号打开终端给出的批准链接。
paperclipai auth whoami --api-base "$INSTANCE_URL"
paperclipai agent update --help
```

## 如何判断任务已收尾

Dot 的收件、发布回复、结束运行是三个独立步骤。记录原卡标识、runId 和对应的操作 requestId。先按当前 assignment 的工具目录执行 `paperclip_finish` 或 `paperclip_block`，再将已获接受的结构化结果原样传给 `paperclip_dot_finish`。出现 `pending` 时用同一 requestId 查询 `paperclip_dot_operation_status`；若回执为 `rejected`，阅读拒绝原因，修正结果后再提交新的操作。已经发出但结果未知的写操作，应先核对原回执。最后核实回复落在原卡、该 run 已进入预期终态，并检查任务状态是否与处理结果一致。拒绝后仍为活动状态的 assignment 可继续处理。

| 现象 | 核对方法 |
| --- | --- |
| 首次运行报 `failed to initialize sqlite state runtime` | 记录实际 CLI 版本和隔离 `CODEX_HOME` 完整路径，以服务账号核对目录归属、写权限、可用空间和数据库所在文件系统。保留首次与后续 run 的错误差异。`state.rollout_db_parity` 单独出现时，应另外核实回填进度与任务结果。 |
| `/mcp/runtime-tools` 返回 422 | 记录该 run 实际启动的 Codex CLI 路径、版本、请求方法与脱敏错误信息。旧 ACP 的 0.156.1 曾被观察到；仅凭 422 无法确定原因。 |
| `/api/mcp/project-tools` 返回 500，或 `Paperclip projects` 传输失败 | 同一 run 中分别核实 HTTP 请求是否抵达、是否携带当前任务的运行授权、响应中的服务端错误类型，再查对应日志。500 和传输失败应分开追踪。 |
| 日志提示可设置 `adapterConfig.timeoutSec` | 启动日志会给出当前目标的有效超时。确实触发超时时，错误会明确给出 `Run exceeded the adapter execution timeout`。按运行环境和任务耗时决定是否调整。 |
| `check-now` 返回 409，提示 `Issue has no scheduled monitor` | 该任务尚未安排下一次监控。需要监控时先配置计划，普通任务无需建立监控。 |
