# 反向代理后的 Codex 订阅登录

适用于包含本改动的 LD `main_ld` 源码构建。服务端和面板需要一起升级。旧版 npm 中文覆盖包没有这个开关。下列两条路径分别管理面板连接与主机 CLI 的登录状态，按智能体实际使用的方式选择。

## 通过面板创建托管连接

适用于 Linux x64 或 arm64 自托管单进程，实例采用 `authenticated`、`public`，服务监听回环地址，由反向代理提供 HTTPS。需要已启用的本地执行环境、`/usr/bin/python3` 及其标准库、随服务安装的 Codex 包和对应平台依赖。服务账号须能写入私有实例目录，登录进程需能直接连接 OpenAI。先在 ChatGPT 个人安全设置或工作区权限中允许设备码登录，参阅 [OpenAI 无浏览器主机登录说明](https://learn.chatgpt.com/docs/auth#login-on-headless-devices)。

1. 保持 `PAPERCLIP_TRUSTED_MCP_RUNTIME_HOST` 和 `PAPERCLIP_TOOL_RUNTIME_TRUSTED_HOST` 未设置。不要为登录把对外提供 HTTP 的进程设为可信 stdio 运行主机。
2. 此功能默认关闭。用 `systemctl edit paperclip.service` 为实际服务添加以下配置。服务名按部署调整，安排空闲时段重新加载配置并重启服务。

   ```ini
   [Service]
   Environment=PAPERCLIP_HOSTED_CODEX_LOGIN=true
   ```

   ```sh
   sudo systemctl daemon-reload
   sudo systemctl restart paperclip.service
   curl -fsS http://127.0.0.1:3100/api/health
   ```

3. 按实际端口检查健康响应。应同时看到 `hostedCodexAiLoginSupported: true` 和 `localAiLoginSupported: false`。第一项说明策略已启用，依赖和网络要通过实际登录核实。第二项表示通用主机登录限制仍在。若前者缺失，检查运行版本、架构、服务环境和部署模式。
4. 用有权限的看板用户打开连接器，在本地执行环境中选择 OpenAI 的订阅登录。按面板提示在自己的浏览器打开官方验证页，输入本次设备码并确认账号。返回面板，等待验证通过并完成连接。确认连接归属和获准使用的智能体，再用一次低风险任务核验。不同进程之间不共享登录进度，多副本部署须让同一次登录请求落到同一进程。
5. 若进程重启、设备码到期或授权取消，重新发起登录。检查代理是否完整转发 `/api/` 的请求、身份和响应，避免缓存登录响应或记录正文。若缺少依赖，请恢复锁文件指定的运行时包。此流程不会退回系统 PATH 上的 Codex，也不读取智能体的 `CODEX_PATH`。

开关只允许看板用户在既有权限下调用随包安装的 Codex 设备码命令。每次尝试使用单独的工作目录、`HOME`、`CODEX_HOME` 和临时目录，子进程不继承服务的密钥、代理变量或用户配置。它仍以服务账号运行，需保护应用依赖和实例目录的写权限。撤销时移除该环境变量并重新加载、重启服务。此操作阻止新的登录，已有托管连接需另行在面板断开。

## 在没有 tmux 的主机登录 CLI

仅当智能体明确使用主机账号自己的 Codex 凭据时采用此路径。登录主机 CLI 不会自动创建面板连接。托管连接请直接按上一节操作，无需安装全局 Codex 或 tmux。

通过交互式 SSH 终端登录主机，以运行该 CLI 的系统用户操作。示例中的服务账号为 `paperclip`，请替换为实际账号。使用与运行时相同的可执行文件和凭据目录。若服务指定了独立的 `CODEX_HOME`，请在下列命令中明确替换默认目录。

```sh
sudo -H -u paperclip -- /bin/sh
umask 077
export CODEX_HOME="$HOME/.codex"
command -v codex
codex --version
codex login --help
codex login --device-auth
codex login status
exit
```

检查帮助中有 `--device-auth` 后再继续。保持终端在前台，按提示用另一台机器上的浏览器完成授权。退出前用 `login status` 确认是预期的 ChatGPT 身份。终端断开且登录未完成时，重新运行并使用新码。普通后台任务、管道和收集标准输出的日志服务可能无法显示交互提示或泄露设备码。请勿转发设备码、复制 `auth.json` 到其他用户目录或把它提交到仓库。

## 首次运行报 SQLite 状态库初始化失败

若 ACP 启动报 `failed to initialize sqlite state runtime`，按同次运行的诊断核对隔离目录。用服务账号检查写权限、剩余空间、数据库文件占用和自定义 `sqlite_home`。若目录仍在，可在相同环境下执行 `codex doctor --summary`。单独出现 `state.rollout_db_parity` 回填警告不足以认定启动失败。

Windows 上新建的过长观测路径会改用较短的目录名，已有目录继续复用。若根路径本身很长，仍需配置较短且私有的根目录。修正后再重试，避免删除状态库或自动重复执行任务。
