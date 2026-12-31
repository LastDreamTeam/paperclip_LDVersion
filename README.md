<p align="center">
  <img src="doc/assets/banner.jpg" alt="Paperclip 帮助你管理 AI 智能体团队" width="720" />
</p>

<p align="center">
  <a href="#快速开始"><strong>快速开始</strong></a> &middot;
  <a href="https://docs.paperclip.ing"><strong>上游文档</strong></a> &middot;
  <a href="https://github.com/paperclipai/paperclip"><strong>上游仓库</strong></a> &middot;
  <a href="https://discord.gg/paperclipai"><strong>Discord</strong></a> &middot;
  <a href="https://x.com/papercliping"><strong>Twitter</strong></a> &middot;
  <a href="https://paperclip.ing"><strong>上游官网</strong></a>
</p>

<p align="center">
  <a href="https://github.com/paperclipai/paperclip/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证" /></a>
  <a href="https://github.com/paperclipai/paperclip/stargazers"><img src="https://img.shields.io/github/stars/paperclipai/paperclip?style=flat" alt="上游星标" /></a>
  <a href="https://discord.gg/paperclipai"><img src="https://img.shields.io/badge/discord-join-7289da" alt="Discord" /></a>
  <a href="https://superagent.sh"><picture><source media="(prefers-color-scheme: dark)" srcset="https://www.superagent.sh/api/badge/paperclipai/paperclip/shield.svg?theme=dark&accent=teal&variant=scanned" /><img src="https://www.superagent.sh/api/badge/paperclipai/paperclip/shield.svg?theme=light&accent=teal&variant=scanned" alt="Superagent 安全扫描" /></picture></a>
</p>

<p align="center">
  <a href="https://www.star-history.com/paperclipai/paperclip"><img src="https://api.star-history.com/badge?repo=paperclipai/paperclip" alt="上游星标排名" /></a>
</p>

<br/>

<div align="center">
  <video src="https://github.com/user-attachments/assets/773bdfb2-6d1e-4e30-8c5f-3487d5b70c8f" width="600" controls></video>
</div>

<p align="center">
  <a href="https://paperclip.ing/waitlist/"><strong>加入 Paperclip Cloud 候补名单 →</strong></a>
</p>

<br/>

# Paperclip LD 中文版

Paperclip 是面向 AI 智能体团队的开源管理平台，由 Node.js 服务端和 React 界面组成。接入已有智能体、分配目标，并在同一个仪表板追踪任务与支出。你可以为每个智能体选择模型和运行工具，集中管理团队的任务、技能、权限和历史记录。

## 简体中文界面

本 fork 整合了上游 [简体中文 PR #11251](https://github.com/paperclipai/paperclip/pull/11251) 并持续补齐看板与运维中文化。首次进入时会根据浏览器语言选择中文或英文。登录页、首次设置向导和账户菜单都可以切换语言，选择保存在当前浏览器。

本仓的 [main](https://github.com/LastDreamTeam/paperclip_LDVersion/tree/main) 只跟踪 [Paperclip 上游](https://github.com/paperclipai/paperclip/tree/master) 的源代码。生产使用 [main_ld](https://github.com/LastDreamTeam/paperclip_LDVersion/tree/main_ld)，保留中文界面、摘要写回、Debian 12 本地执行和 Grok 聊天修复。原有 `master` 和 [LD7 发行版](https://github.com/LastDreamTeam/paperclip_LDVersion/releases/tag/ld-2026.1202.0-zh.7) 保留历史记录。

## Codex 接入与排查

- [公开反代下的订阅登录、无 tmux 设备码登录和首次启动](doc/ld-codex-login.zh-CN.md)
- [服务账号首次授权并用 CLI 更新智能体](doc/ld-cli-access.zh-CN.md)
- [配置 CODEX_PATH 和排查 MCP、超时、监控响应](doc/ld-mcp-checklist.zh-CN.md)

## 检查 LD 更新

当前源码版基于官方 `v2026.1221.0`，已修复同级纯中文文件夹创建和重命名。参阅[本版变更、冲突清单与升级说明](releases/ld-2026.1221.0-zh.1.md)。

在部署机运行 `paperclipai update --check --json`，或用已登录的看板账号访问 `/api/health/update-check`。检查会比较当前构建的完整提交号和远端 `main_ld`，仅远端领先且包含当前提交时提示有更新。网络失败、缺少构建信息、两个分支已经分叉时，不自动替换服务。

部署时保持服务端、前端和 Runner 来源一致，设置 `PAPERCLIP_UPDATE_CHANNEL=main_ld` 及 `PAPERCLIP_BUILD_COMMIT`（实际构建的完整提交号）。先从数据库备份试迁移，再在空闲时切换服务。原 npm 中文覆盖包只适用于对应历史版本，不能覆盖当前源码部署。

Debian 12 x86-64 使用本次源码的 Runner。按 `packages/paperclip-runner/rust-toolchain.toml` 指定的 Rust 和锁文件构建，发布配置为 `CARGO_PROFILE_RELEASE_STRIP=symbols`、`CARGO_PROFILE_RELEASE_OPT_LEVEL=1`、`CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16`。将 `PAPERCLIP_RUNNER_BINARY` 指向同版可执行文件的绝对路径。发布前核实 SHA-256 和 `--build-metadata`，并在 `server/src/lib/local-bookworm-runner.ts` 固定本次审核的摘要。不要混用 LD7 的下载脚本。

从源码构建界面或维护翻译请参阅 [UI 本地化说明](ui/src/i18n/README.md)。

## 支持的智能体

<div align="center">
<table>
  <tr>
    <td align="center" rowspan="2"><strong>支持</strong></td>
    <td align="center" valign="top"><img src="doc/assets/logos/openclaw.svg" width="32" height="32" alt="OpenClaw" /><br/><sub>OpenClaw</sub></td>
    <td align="center" valign="top"><img src="doc/assets/logos/claude.svg" width="32" height="32" alt="Claude Code" /><br/><sub>Claude Code</sub></td>
    <td align="center" valign="top"><img src="ui/public/brands/codex-color.svg" width="32" height="32" alt="Codex" /><br/><sub>Codex</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/adapters/cursor-dark.svg" /><img src="ui/public/brands/adapters/cursor.svg" width="32" height="32" alt="Cursor and Cursor Cloud" /></picture><br/><sub>Cursor<br/>+ Cloud</sub></td>
    <td align="center" valign="top"><img src="ui/public/brands/adapters/gemini-color.svg" width="32" height="32" alt="Gemini CLI" /><br/><sub>Gemini CLI</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/opencode-logo-dark-square.svg" /><img src="ui/public/brands/opencode-logo-light-square.svg" width="32" height="32" alt="OpenCode" /></picture><br/><sub>OpenCode</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/adapters/pi-dark.svg" /><img src="ui/public/brands/adapters/pi.svg" width="32" height="32" alt="Pi" /></picture><br/><sub>Pi</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/adapters/hermesagent-dark.svg" /><img src="ui/public/brands/adapters/hermesagent.svg" width="32" height="32" alt="Hermes and Hermes Gateway" /></picture><br/><sub>Hermes<br/>+ Gateway</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/adapters/grok-dark.svg" /><img src="ui/public/brands/adapters/grok.svg" width="32" height="32" alt="Grok Build" /></picture><br/><sub>Grok Build</sub></td>
    <td align="center" valign="top"><picture><source media="(prefers-color-scheme: dark)" srcset="ui/public/brands/adapters/kimi-color.svg" /><img src="ui/public/brands/adapters/kimi-color-light.svg" width="32" height="32" alt="Kimi Code" /></picture><br/><sub>Kimi Code</sub></td>
  </tr>
</table>

<em>能接收心跳触发的智能体都可以接入。</em>

</div>

还可以通过自定义进程、HTTP 端点和外部适配器接入其他智能体。配置方式见[适配器概览](https://docs.paperclip.ing/reference/adapters/overview/)。

## 适用场景

- 让 OpenClaw、Codex、Claude Code、Cursor 等智能体围绕共同目标协作。
- 集中查看任务进度、讨论记录、交付物和支出。
- 让团队全天按需执行，按需人工审核、暂停和调整任务。
- 在手机上查看和管理团队工作。

| 步骤 | 示例 |
| --- | --- |
| 定义目标 | 为 AI 笔记应用设定月度经常性收入目标。 |
| 组建团队 | 为负责人、工程师、设计师和营销人员配置智能体。 |
| 审批并运行 | 审查方案、设置预算，启动后在仪表板查看进度。 |

## 四大支柱

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/paperclipai/paperclip/1ec33ffd8b597f7e36aac3e2fbb4665b8c42dc3c/doc/assets/four-pillars-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/paperclipai/paperclip/1ec33ffd8b597f7e36aac3e2fbb4665b8c42dc3c/doc/assets/four-pillars-light.png">
  <img src="https://raw.githubusercontent.com/paperclipai/paperclip/1ec33ffd8b597f7e36aac3e2fbb4665b8c42dc3c/doc/assets/four-pillars-light.png" alt="Paperclip 的四大支柱">
</picture>

| 支柱 | 面向 | 主要能力 |
| --- | --- | --- |
| 智能体任务管理 | 全体成员 | 任务、审批、定时例程，以及通过差异、截图和测试验证交付。 |
| 智能体组织架构 | 管理者 | 岗位、职责、汇报关系、委派权限、连接权限和公司边界。 |
| 智能体培训 | 技能维护者 | 技能工作室、共享技能、评估、保存测试输入、版本恢复和团队模板。 |
| 智能体运行基础设施 | 平台团队 | 跨提供商运行时、沙箱、集成、MCP、单点登录、角色权限、成本控制和可选追踪。 |

## 功能

| 功能 | 说明 |
| --- | --- |
| 接入已有智能体 | 在同一组织架构中管理来自不同提供商的智能体和运行环境。 |
| 目标对齐 | 将任务和项目关联至公司目标，智能体可以看到当前工作的目标背景。 |
| 心跳调度 | 收到任务、后续消息或定时触发时唤醒智能体。 |
| 成本控制 | 为公司、智能体和项目配置[预算](https://docs.paperclip.ing/guides/day-to-day/costs/)，在达到阈值时提醒或暂停工作。 |
| 多组织 | 一个部署承载多个组织，各自保有任务、智能体、权限和活动记录。 |
| 任务讨论 | 集中保存讨论、计划、阻塞项、附件和执行历史，可将任务分配给人或智能体。 |
| 治理与审批 | 配置[审核和审批阶段](https://docs.paperclip.ing/guides/day-to-day/approvals/)，审批聘用，按需暂停、重新分配或终止工作。 |
| 组织架构 | 为智能体定义职位、职责、上级和汇报关系。 |
| 移动端 | 在手机上查看和管理团队工作。 |
| 应用连接 | [连接 GitHub、Notion、Railway 等服务](https://docs.paperclip.ing/connectors/)或自己的 MCP 服务器，为网关操作设置允许、先询问或关闭。 |
| 共享智能体和个人账号 | [指定谁可以使用某个连接、哪些智能体可以访问它](https://docs.paperclip.ing/connectors/access-model/)。受管理的 GitHub 操作可使用任务负责人的账号。 |
| 技能工作室 | 安装或编写[共享技能](https://docs.paperclip.ing/guides/org/skills/)，测试已保存的输入、查看结果和恢复版本。 |
| 定时例程 | 按计划或通过 API、Webhook 触发[周期性工作](https://docs.paperclip.ing/guides/projects-workflow/routines/)，每次执行都有任务、负责人和历史记录。 |
| 交付物与反馈 | 查看智能体生成的[文件和文档](https://docs.paperclip.ing/guides/day-to-day/artifacts/)，预览支持的格式并对文档段落留言。 |
| 现成团队 | 预览并安装带有角色、技能、项目和例程的[团队模板](https://docs.paperclip.ing/guides/org/team-catalog/)，自行选择运行工具。 |

启用实验性的**智能体聊天**与**聊天和邮件连接器**后，可在 Paperclip 或已配置的 Slack、Discord、Telegram、AgentMail 等服务中与智能体对话。

## Paperclip 如何协调工作

单一负责人和执行锁可防止多次运行抢占同一任务。任务、评论和文档集中保存，支持会话恢复的适配器可在后续运行中接续工作。智能体执行时加载技能与项目背景，并能沿任务与项目的关联追溯到公司目标。审批按配置执行，配置变更保留历史版本并支持回滚。人的连接访问权限、智能体使用资格和具体操作权限可分别设置。

Paperclip 支持从一个智能体起步，逐步增加共享技能、委派和审核。代码开发、PR 审查、研究、运营和内容制作都可以纳入同一套任务流程。

## 系统组成

| 子系统 | 说明 |
| --- | --- |
| 身份与访问 | 支持受信任本地和身份验证两种部署模式，管理用户角色、权限、智能体 API 密钥、短期运行令牌、公司成员和邀请。 |
| 组织架构与智能体 | 管理角色、职位、汇报关系、权限和预算。通过 CLI、HTTP/Webhook 和外部插件接入智能体。 |
| 任务系统 | 关联公司、项目、目标和父任务，管理认领、阻塞依赖、评论、文档、附件、交付物、标签和收件箱状态。 |
| 心跳执行 | 数据库队列合并唤醒请求，检查预算、选择工作区、注入密钥、加载技能并调用适配器。保存日志、用量和会话状态，并在需要时请求人工介入。 |
| 工作区与运行环境 | 管理项目仓库、独立工作区、开发服务器和预览地址。沙箱能力取决于配置的环境和适配器。 |
| 治理与审批 | 跟踪董事会审批、执行阶段和预算暂停，支持暂停、恢复和终止智能体。 |
| 预算与成本 | 按公司、智能体、项目、目标、任务、提供商和模型记录用量。限制依据已记录支出，用量上报和进行中的工作可能使暂停延后。 |
| 例程与计划 | 支持 cron、Webhook 和 API 触发，以及并发和补跑策略。每次执行创建可追踪的任务并唤醒负责人。 |
| [插件](https://docs.paperclip.ing/administration/plugins/) | 实例级插件可独立运行，在授权范围内使用主机服务、调度作业、提供工具和扩展界面。 |
| 密钥与存储 | 加密保存公司和个人密钥，通过引用为获准的工作提供凭据。附件和交付物可保存在本地或兼容 S3 的存储中。 |
| 活动与事件 | 持久记录操作、运行状态、成本、审批、评论和交付物，便于审计。 |
| [组织导入与导出](https://docs.paperclip.ing/guides/power/export-import/) | 可附带智能体、技能、项目、例程、任务和附件。导出会省略引用的密钥值。分享前检查明文环境变量和本地路径。恢复整个实例应使用备份。 |

## 快速开始

安装或升级 LD 中文发行包请参阅[简体中文界面](#简体中文界面)。下面的 npm 命令和源码示例适用于上游 Paperclip。Paperclip 支持自托管，无需 Paperclip 账号。首次设置智能体可参考[快速入门指南](https://docs.paperclip.ing/guides/getting-started/five-minute-path/)。

### 让智能体安装

把[安装指南](https://docs.paperclip.ing/reference/cli/installation/)发给你的智能体。

### 自行安装

安装 **Node.js 24.11 或更新版本**后运行以下命令。

```bash
npx paperclipai@latest onboard --yes
```

CLI 从 npm 缓存运行，实例配置和数据保存在本机。[安装指南](https://docs.paperclip.ing/reference/cli/installation/)涵盖托管安装、固定版本、Canary 版本、指定 Git 引用、升级、回滚、服务管理和卸载。

如需独立的试用实例，可用 `test-drive` 初始化一个 CEO 智能体。它在前台运行，初始化成功后打开浏览器，无需安装服务，也不会创建首个任务。

```bash
ANTHROPIC_API_KEY=... npx paperclipai test-drive
OPENAI_API_KEY=... npx paperclipai test-drive --harness codex
OPENROUTER_API_KEY=... npx paperclipai test-drive \
  --harness opencode \
  --model openrouter/anthropic/claude-sonnet-4.5
```

省略 `--data-dir` 时，每次运行创建并保留一个独立临时目录，启动时会显示绝对路径。可用 `--data-dir` 复用目录，用 `--no-browser` 跳过自动打开浏览器。在关联的 Git 工作树中运行时，会启用该工作树中的任务执行。详见 [test-drive 指南](https://docs.paperclip.ing/reference/cli/test-drive/)。

> **排查私有 npm 仓库配置**
>
> 如果全局 `~/.npmrc` 指向私有仓库，安装时出现 `E404`，先查看 npm 仓库设置，再试用公共仓库执行安装。
>
> ```bash
> npm config get registry
> ```
>
> ```bash
> npx --registry https://registry.npmjs.org paperclipai@latest onboard --yes
> ```

快速安装默认采用仅监听本机回环地址的受信任模式。需要身份验证并通过局域网或 Tailscale 访问时，可显式选择绑定方式。

```bash
npx paperclipai@latest onboard --yes --bind lan
# 或使用 Tailscale
npx paperclipai@latest onboard --yes --bind tailnet
```

再次运行 `onboard` 会保留已有配置。使用 `npx paperclipai configure` 修改设置。也可以从上游源码手动启动。

```bash
git clone https://github.com/paperclipai/paperclip.git
cd paperclip
pnpm install
pnpm dev
```

界面和 API 位于 `http://localhost:3100`，嵌入式 PostgreSQL 会自动创建。源码开发需要 Node.js 24.11+ 和 pnpm 9.15+。本地 Claude 和 Codex 订阅登录还需要 Python 3 和相应 CLI。Docker 镜像已包含这些依赖。

源码开发默认会构建原生 Paperclip Runner。请安装 Rust 工具链，或将 `PAPERCLIP_RUNNER_BINARY` 指向兼容的预构建 Runner。

## 常见问题

**项目由谁维护？** 上游由 [Paperclip 团队](https://paperclip.ing)维护。LD 中文版的发行与部署入口见页首。

**生产环境怎么部署？** 本地模式使用嵌入式 PostgreSQL 和本机文件存储。生产环境可连接独立的 PostgreSQL，通过 Tailscale 等私有网络使用身份验证模式，或用 Docker 部署持久化服务。详见[部署模式](https://docs.paperclip.ing/reference/deploy/deployment-modes/)和 [Docker 指南](https://docs.paperclip.ing/reference/deploy/docker/)。

**可以运行多个公司吗？** 可以。单个实例支持多个组织，各自隔离数据和访问权限。

**怎样配合 OpenClaw 或 Claude Code？** 智能体负责执行任务，Paperclip 管理组织架构、目标、任务认领、会话、成本和审批。路线图包含接入第三方工单系统的计划。

**智能体持续运行吗？** 已分配任务和后续消息会唤醒智能体。可配置定时心跳，例程也可按计划创建任务。可以接入外部运行的 OpenClaw。仅在消息中提及智能体不会分配任务或唤醒它。

## 开发

```bash
pnpm dev
pnpm dev:once
pnpm dev:server
pnpm dev:mobile
pnpm dev:both
pnpm build
pnpm typecheck
pnpm test
pnpm test:watch
pnpm test:e2e
pnpm db:generate
pnpm db:migrate
```

`pnpm dev` 启动 API 和 UI，`pnpm dev:mobile` 在 3101 端口提供预构建界面，并将 API 请求转发到 3100 端口。`pnpm test` 运行 Vitest，浏览器测试可单独用 `pnpm test:e2e` 运行。完整说明见[开发指南](doc/DEVELOPING.md)。

## 路线图

- ✅ 插件、OpenClaw 智能体、组织导入导出（companies.sh）、AGENTS.md 配置、技能管理、技能工作室与技能商店。
- ✅ 定时例程、预算、审批、多用户、云沙箱智能体、交付物、规划模式与版本化计划。
- ✅ 完成条件与自动恢复、MCP 工具网关、密钥管理、活动归因、智能体评估、应用连接。
- ✅ 个人和共享 AI 账号、共享智能体使用个人 GitHub 身份、技能历史与恢复、文档评论与修订、全公司搜索、多模型与多运行工具。
- 🟡 记忆与知识、智能体聊天、云部署。
- ⚪ MAXIMIZER MODE、工作队列、自组织、组织自动学习、桌面客户端、接入 Asana / Linear / Jira 等工单系统。

详见[完整路线图](ROADMAP.md)。

## 社区插件

在 [awesome-paperclip](https://github.com/gsxdsm/awesome-paperclip) 查找社区插件和资源。

## 可观测性

服务端可通过 `OTEL_EXPORTER_OTLP_ENDPOINT` 启用 OpenTelemetry 自动追踪。用 `OTEL_EXPORTER_OTLP_PROTOCOL` 选择 `grpc`、`http/protobuf` 或 `http/json`。服务端已依赖 `@opentelemetry/api`，SDK、自动插桩和导出器按需安装。详见[可观测性文档](doc/observability.md)。

Sentry 可分别为浏览器和服务端启用，对应变量为 `SENTRY_DSN_FRONTEND` 和 `SENTRY_DSN_BACKEND`，旧变量 `SENTRY_DSN` 仍可作为后备值。服务端可选用 `@sentry/node@10.71.0`，浏览器使用相同版本的 `@sentry/browser`。安装方式、隐私设置和默认采集范围见 [Sentry 错误监控](doc/observability.md#sentry-error-monitoring)。

## 使用情况遥测

Paperclip 收集匿名使用数据以改进产品。采集范围排除个人信息、任务内容、提示词、文件路径和密钥。私有仓库标识会在发送前用每次安装独有的盐值进行哈希处理。

修改遥测事件请遵循[遥测数据契约](packages/shared/src/telemetry/README.md)。新增尚未纳入契约的第一方事件请参考[遥测工作流程](doc/TELEMETRY_WORKFLOW.md)。

遥测默认开启，可通过以下任一方式关闭。

| 方式 | 设置 |
| --- | --- |
| 环境变量 | `PAPERCLIP_TELEMETRY_DISABLED=1` |
| 通用约定 | `DO_NOT_TRACK=1` |
| CI 环境 | `CI=true` 时自动关闭 |
| 配置文件 | 设置 `telemetry.enabled: false` |

## 参与贡献

欢迎贡献，详见[贡献指南](CONTRIBUTING.md)。上游团队也在[招聘](https://paperclip.ing/about/#careers)。

## 社区

- [Discord](https://discord.gg/paperclipai) — 加入社区。
- [Twitter / X](https://x.com/papercliping) — 关注更新和公告。
- [上游 GitHub Issues](https://github.com/paperclipai/paperclip/issues) — 提交问题和功能请求。
- [上游 GitHub Discussions](https://github.com/paperclipai/paperclip/discussions) — 交流想法和提案。

## 许可证

MIT &copy; 2026 [Paperclip Labs, Inc](https://paperclip.ing)

## 上游星标历史

<a href="https://www.star-history.com/?repos=paperclipai%2Fpaperclip&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=paperclipai/paperclip&type=date&theme=dark&legend=top-left&sealed_token=hFjuwFq41bQD5cevvXVv5cTru2swWRZujwJYKlHhtBh6n0H5-VvJZW2SAlcQKB8u4KxhyEB9JqFg1yccJ8WLv9wPBcoWpWcak4gx0MYTWu_pOs2jKOaDluH7KsLeTKt6DHGkHiN3LsqV9s--MTDQcC6Xl7zV51W0-YezQXo-pVPgoFDFAGf2CY5fiP5Q" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=paperclipai/paperclip&type=date&legend=top-left&sealed_token=hFjuwFq41bQD5cevvXVv5cTru2swWRZujwJYKlHhtBh6n0H5-VvJZW2SAlcQKB8u4KxhyEB9JqFg1yccJ8WLv9wPBcoWpWcak4gx0MYTWu_pOs2jKOaDluH7KsLeTKt6DHGkHiN3LsqV9s--MTDQcC6Xl7zV51W0-YezQXo-pVPgoFDFAGf2CY5fiP5Q" />
    <img src="https://api.star-history.com/chart?repos=paperclipai/paperclip&type=date&legend=top-left&sealed_token=hFjuwFq41bQD5cevvXVv5cTru2swWRZujwJYKlHhtBh6n0H5-VvJZW2SAlcQKB8u4KxhyEB9JqFg1yccJ8WLv9wPBcoWpWcak4gx0MYTWu_pOs2jKOaDluH7KsLeTKt6DHGkHiN3LsqV9s--MTDQcC6Xl7zV51W0-YezQXo-pVPgoFDFAGf2CY5fiP5Q" alt="上游星标历史图" />
  </picture>
</a>

<br/>

---

<p align="center">
  <sub>采用 MIT 许可证开源，帮助团队完成工作。</sub>
</p>
