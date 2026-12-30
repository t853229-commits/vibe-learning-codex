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
| VIBE_LEARNING_MODEL | Codex 默认 | 可手工指定账号支持的模型 ID，不硬编码模型 |
| VIBE_LEARNING_EFFORT | medium | low / medium / high / xhigh |
| VIBE_LEARNING_CODEX | 从 PATH 查找 | 指向官方可执行文件 codex.exe |
| VIBE_LEARNING_PORT | 4188 | 端口冲突时选不同端口 |
| VIBE_LEARNING_HOME | 如上 | 数据目录 |
| VIBE_LEARNING_WEB_SEARCH | disabled | 可明确设为 cached；纯回答模式不搜索 |

**安全默认**：服务只监听 127.0.0.1。使用每次新建的临时工作目录、`codex exec --json --ephemeral --ignore-user-config --sandbox read-only`；关闭 shell、统一执行、apps、plugins 和自动审批，默认关闭联网搜索。不自动授权任何文件读取或写入；学习材料通过网页发给模型。用户选择旧版的本机路径不会授权 Codex 打开它。生成模型答案不等同离线推理，提示词和提供的资料会发送给所配置的模型服务；请勿填入敏感数据。

**流式限制**：保留浏览器 NDJSON 接口与分步图形/追问/复述。本预览通过 CLI 的 `item.completed` 向网页传送已完成的回答，并转发状态；无法承诺 token 级逐字输出，不会假装真实流式。未来可在安全隔离验证通过后使用 Codex App Server 的文本增量事件。

## 日常操作

- 主页输入题目，等待 AI 生成图文；按「下一步」浏览图解。
- 选中一段内容，点「问 AI」，旁边会生成备注卡，继续追问。
- 用复述图标检查自己的理解、保存思维模型。
- 停止服务：在项目目录设置与启动时相同的数据目录与端口，执行 `node serve.mjs stop`。
- 更新：先备份学习数据，合并此分支发布的新版本，执行测试后重建快捷方式。不要运行上游的 Claude 安装脚本覆盖本分支。

## Codex Skill

仓库根目录含 `SKILL.md`。可以在此目录的 Codex 会话使用说明操作；若希望全局安装，先确认源码与权限，再按 [Codex Skills 文档](https://learn.chatgpt.com/docs/skills) 将源码作为独立 `vibe-learning-codex` 技能目录安装。无需全局安装就能使用网页。

## 测试

- `npm test`：本地 CLI 替身与 Windows 启停、参数、HTTP 问答、保存、取消验证，不使用模型额度。
- `node check.mjs <学习项目目录>`：Chrome/Edge 页面交互检查。
- `node e2e.mjs <服务地址> <问题> <截图目录>`：真实问答，会消耗额度。请使用隔离数据目录。

预览仅承诺 Windows 本地版经过验证；Mac/Linux 可尝试手动运行 `node serve.mjs`，未验证快捷方式或平台集成。原版历史文档和截图保留供参考，不代表本分支行为。详见 [Codex 移植与实测记录](docs/codex-port.md)。
