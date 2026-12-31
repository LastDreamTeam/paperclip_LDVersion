# 服务账号首次使用 CLI 更新智能体

适用于启用登录的 LDVersion 实例。先检查 `paperclipai agent update --help` 是否列出 `--board-login`。如果使用的是已安装依赖的 LDVersion 源码，在仓库根目录用 `pnpm paperclipai` 替代下文的 `paperclipai`。以将来执行运维命令的同一个系统账号运行。无需预先创建 Board token，首次使用仍需有权限的用户在浏览器确认。

## 在没有桌面的服务器上授权

以下是 POSIX shell 示例。将实例地址和智能体 ID 改为实际值，示例会修改智能体的职位。使用可信实例的根地址，保留反向代理路径前缀，省略 API 自身的 `/api` 后缀。跨主机访问请用 HTTPS。

```sh
umask 077
base='http://127.0.0.1:3100'
state="$HOME/.paperclip-ops"
agent='替换为智能体 UUID'
paperclipai agent update "$agent" --data-dir "$state" --api-base "$base" \
  --board-login --payload-json '{"title":"高级工程师"}'
```

1. 保持命令运行。首次授权会在标准错误输出中显示一次性链接。请勿将链接或凭据复制到工单、日志或聊天中。
2. 在浏览器中打开链接，登录目标实例，核对实例、用户和请求的命令，再决定是否批准。如果链接指向服务器的回环地址，而浏览器在另一台机器上，请在运行命令前将 `PAPERCLIP_PUBLIC_URL` 设为指向同一实例的可信外部地址。
3. 批准后，CLI 先查询身份，再保存凭据并发送更新。取消或超时不会提交更新。运行下列命令可核对身份及智能体配置。

```sh
paperclipai auth whoami --data-dir "$state" --api-base "$base"
paperclipai agent get "$agent" --data-dir "$state" --api-base "$base"
```

## 日常使用和撤销

也可以先执行 `paperclipai auth login --no-browser --data-dir "$state" --api-base "$base"`，批准后再执行更新。无人值守作业请先单独完成授权，后续命令沿用相同的服务账号、数据目录和实例地址，省略 `--board-login`。该选项会复用当前实例已保存的凭据。凭据过期后重新执行 `auth login`。

授权沿用批准用户的 Board 权限。可用 `--company-id` 提供审批所需的公司信息，该参数不会限制凭据的权限范围。请选择权限足够且范围合适的用户。不要在智能体运行环境下登录，或同时传入 `--api-key`。请检查环境中有无 `PAPERCLIP_API_KEY`、`PAPERCLIP_AGENT_ID`、`PAPERCLIP_RUN_ID`，以及覆盖默认目录的 `PAPERCLIP_AUTH_STORE`、`PAPERCLIP_CONTEXT` 和 `PAPERCLIP_CONFIG`。凭据默认按实例地址写入数据目录的 `auth.json`，同一目录下切换 profile 不能隔离同一地址的 Board 身份。多身份运维应使用独立的私有数据目录。

若收到 404，检查基址、智能体 ID 和当前用户的公司权限。服务端也可能对无权访问的资源返回 404。403 时应核实该用户是否拥有目标智能体的配置修改权限（`agents:configure`）。CLI 不会通过本机身份提升权限。

结束使用时执行 `paperclipai auth logout --data-dir "$state" --api-base "$base"`，检查返回的 `revoked`。若为 `false`，请核查服务端的令牌状态，本地记录可能已经移除。
