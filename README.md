# Vibe Learning · Codex 版（Windows 预览）

输入一个想学的问题，AI 将解释写成文字与逐步图解；选中难懂的段落追问、复述纠错，再把理解积累为自己的知识地图。

本分支基于 [Tasihi89 原版](https://github.com/Tasihi89/vibe-learning) 和 [chimestone Windows 适配版](https://github.com/chimestone/vibe-learning)。原作者、改编贡献者及其历史保留，项目仍是 MIT License。第三方库的许可证保留在 `vendor/`。这是独立社区改编，不是 OpenAI 官方产品。

## Windows 快速开始

1. 已安装 Node.js 18+ 和 [官方 Codex CLI](https://learn.chatgpt.com/docs/cli)。
2. 在终端检查 `codex --version` 和 `codex login status`。尚未登录时运行 `codex login`，按正常流程登录自己的 ChatGPT 账户。不会读取或复制你的登录凭据。注意本工具会消耗实际 Codex 使用额度；如果使用独立 API 登录则可能产生 API 费用。
3. 解压或克隆本仓库（`git clone https://github.com/t853229-commits/vibe-learning-codex.git`），进入目录，先执行：

    node setup.mjs

   本地入口生成项目快捷方式，不需要管理员权限，也不会修改 PowerShell 执行策略。
4. 双击项目中的 **Vibe Learning Codex.lnk**（如需桌面快捷方式，安装前设置 VIBE_LEARNING_DESKTOP 为桌面实际目录）。默认浏览器打开 http://127.0.0.1:4188/。

也可以直接在此目录中运行：

    $env:VIBE_LEARNING_HOME = Join-Path $PWD 'data-codex'
    node serve.mjs

学习记录保存在本项目的 `data-codex/`（Windows 默认）或非 Windows 的 `~/.vibe-learning-codex/`；它们不进入 Git。你可以选择其他目录。旧 Claude 版数据不要直接混用，先备份再按需复制。

## 模型和权限

安装/启动前可设置下列环境变量（安装脚本生成的入口保留显式参数）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| VIBE_LEARNING_BACKEND | cli | 可显式选择 app-server（需要专用登录） |
| VIBE_LEARNING_MODEL | Codex 默认 | 可手工指定账号支持的模型 ID，不硬编码模型 |
| VIBE_LEARNING_EFFORT | medium | low / medium / high / xhigh |
| VIBE_LEARNING_CODEX | 从 PATH 查找 | 指向官方可执行文件 codex.exe |
| VIBE_LEARNING_PORT | 4188 | 端口冲突时选不同端口 |
| VIBE_LEARNING_HOME | 如上 | 数据目录 |
| VIBE_LEARNING_WEB_SEARCH | disabled | 可明确设为 cached；纯回答模式不搜索 |

**安全默认**：服务只监听 127.0.0.1。使用每次新建的临时工作目录、`codex exec --json --ephemeral --ignore-user-config --sandbox read-only`；关闭 shell、统一执行、apps、plugins 和自动审批，默认关闭联网搜索。不自动授权任何文件读取或写入；学习材料通过网页发给模型。用户选择旧版的本机路径不会授权 Codex 打开它。生成模型答案不等同离线推理，提示词和提供的资料会发送给所配置的模型服务；请勿填入敏感数据。

**CLI 模式流式限制**：CLI 的 `item.completed` 只传送已完成的回答，不保证逐字增量。想尝试标准 App Server 真正的文本增量，请看下面的实验模式；不会在失败后自动切换。

## App Server 实时增量模式（0.2.0 预览）

CLI 0.177.4 的 App Server 不提供与 `codex exec --ignore-user-config` 等价的、可验证的现有用户配置隔离选项。因此本模式不在个人 `CODEX_HOME` 下直接启动 App Server，不读取/复制令牌，不使用现有 MCP、插件、Hooks、个人技能或指令作为学习上下文。启动时只用专用目录 `~/.vibe-learning-codex-app-server/` 和独立 ChatGPT 登录；正常 Codex 登录不受影响。

1. 从终端进入项目，执行：

       node app-server-setup.mjs --login

   在官方浏览器流程中由本人登录 ChatGPT 一次。专用配置要求 OS keyring；如果当前系统不支持，不会改成明文文件或复制旧凭据。
2. 验证登录：

       node app-server-setup.mjs --status

3. 选择 App Server（旧版服务若正在运行，请先用旧版本入口停止，再切换）：

       $env:VIBE_LEARNING_BACKEND = 'app-server'
       node setup.mjs

   若直接运行网页，可用 `node serve.mjs`。默认仍是端口 4188，与专用数据目录分开。若旧版正在 4188 使用，可在新克隆目录设置 VIBE_LEARNING_PORT=4189 并指定独立 VIBE_LEARNING_HOME 后运行，这样不会中止旧服务或混用记录。切换明确的 CLI 回退：先停止当前服务，再设 `$env:VIBE_LEARNING_BACKEND = 'cli'` 并重建入口。**登录失败或隔离检查失败时不自动回退，也不重试到另一个模型/计费方式。**

4. 专用登录退出：先停止该学习服务，由本人执行 `node app-server-setup.mjs --logout`。它仅对专用目录执行官方 Codex logout，不更改正常 Codex 登录，也不删除学习数据。

App Server 使用标准 stdio JSON-RPC 初始化、检查有效配置和账户类型、创建临时目录内的 ephemeral thread，再以 `item/agentMessage/delta` 把真实增量交给网页 NDJSON。对于图解，只有完整合法 JSON 对象才实际渲染；普通文本可边收边写。评论、重复的 final message 和多个 answer item 都有处理。停止请求先尝试 `turn/interrupt`，并有超时终止子进程机制。

此模式在任何学习提示送出前校验专用配置、账户类型、线程 sandbox、审批和指令来源。有效设置必须为 read-only/never、无 MCP/自定义 instructions/hooks/plugins，关闭 shell、统一执行、apps、图片访问、额外代理及主机技能发现。未知工具/审批请求会被拒绝和中断。实际隔离仍依托 Codex 的已公开权限机制和 Windows 沙箱，不是额外的操作系统安全边界；遵守组织策略，任何不匹配都失败关闭。

**实测结果（Windows / Codex CLI 0.177.4）：** 专用 ChatGPT 登录后的真实浏览器 LIFO 问答生成一个四步 SVG 图解，QA=1、FIG=1，答复约 33 秒完成。浏览器实际收到 1,361 个增量，第一段文本比完成事件早 27.552 秒；真实中断测试收到 turn/interrupt ACK、interrupted 状态，进程退出。四种窗口尺寸交互检查和 7 项自动测试均通过。此结果证明本机版本的真实增量路径，但不是所有账号、模型和未来版本的兼容性保证。


## 日常操作

- 主页输入题目，等待 AI 生成图文；按「下一步」浏览图解。
- 选中一段内容，点「问 AI」，旁边会生成备注卡，继续追问。
- 用复述图标检查自己的理解、保存思维模型。
- 停止服务：在项目目录设置与启动时相同的数据目录与端口，执行 `node serve.mjs stop`。
- 更新：先用旧版本停止运行服务，再备份学习数据并合并此分支发布的新版本，执行测试后重建快捷方式。不要运行上游的 Claude 安装脚本覆盖本分支。

## Codex Skill

仓库根目录含 `SKILL.md`。可以在此目录的 Codex 会话使用说明操作；若希望全局安装，先确认源码与权限，再按 [Codex Skills 文档](https://learn.chatgpt.com/docs/skills) 将源码作为独立 `vibe-learning-codex` 技能目录安装。无需全局安装就能使用网页。

## 测试

- `npm test`：本地 CLI 替身、App Server 模拟 JSON-RPC 权限/增量/取消及 Windows 启停、HTTP 问答、保存验证，不使用模型额度。
- `node check.mjs <学习项目目录>`：Chrome/Edge 页面交互检查。
- `node e2e.mjs <服务地址> <问题> <截图目录>`：真实问答，会消耗额度。浏览器 E2E 需要支持原生 WebSocket 的 Node.js（实测 26.3.1）；请使用隔离数据目录；测试 App Server 时设置 VIBE_LEARNING_EXPECT_DELTAS=1，要求实际浏览器收到多个 delta 且首增量先于 done。

预览仅承诺 Windows 本地版经过验证；Mac/Linux 可尝试手动运行 `node serve.mjs`，未验证快捷方式或平台集成。原版历史文档和截图保留供参考，不代表本分支行为。详见 [Codex 移植与实测记录](docs/codex-port.md)。


## 双机选择性同步（0.3.0 预览）

默认所有学习目标仅保存在本机。点击首页 **双机同步**（或学习页 **同步**），选择自己两台设备的专用传输文件夹。每个目标单独开启、附件发送和接收分别勾选；首次手工确认同一目标后，可独立开启后台自动同步。关闭后停止新的传输与合并，不撤回已传副本。

本功能不自建服务器，不向 GitHub 上传个人数据，也不开放学习服务的 API。可使用 Syncthing 同步两台设备之间的专用目录，应用只读写自己的校验包和回执。已在两台独立 Windows 电脑上使用 Syncthing 2.2.0 官方公网 TLS 中继通过合成资料的实际双向自动同步、附件排除、回执及并发冲突测试；未验证公网直连。实际使用前仍需双方正确配对，仅选择自己可分享的学习资料。

详见 [双机配对、同步和冲突恢复说明](docs/selective-sync.md)。

## 通用语音学习（开发预览）
在主页或任意学习目标，点击输入框旁的麦克风，或通过语音设置调整语言、音色和语速。选择中英文，首次使用浏览器的本地语音识别由本人点击下载语言包和允许麦克风，识别结果只填草稿；不自动发送。每条回答标题旁可一键朗读，选择正文后直接朗读，也可从设置朗读草稿，支持本地浏览器声音及 Windows 已安装声音（含英文），暂停、继续、停止、变速及重播。缺少本地能力时停在键盘输入，不自动调用云语音。详见 [通用语音验证](docs/voice-learning.md)。支持60秒内本机音频文件转写，原始音频不上传、不保存、不进入同步。真实发音、音色、重音及其他音频特征分析尚未完成。

## 可选 Kokoro 神经语音
支持本地中英文神经朗读，选择音色后可试听，Windows 备用语音保留，无额外常驻进程。安装和校验见 [Kokoro 本地语音](docs/kokoro-voice.md)。
