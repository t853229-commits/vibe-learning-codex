---
name: vibe-learning-codex
description: Open the local Vibe Learning Codex visual tutor for Chinese explanations, incremental illustrated learning, follow-up questions, review and troubleshooting. Use when the user asks to open Vibe Learning, learn a topic with diagrams, or troubleshoot the local Vibe Learning Codex edition.
---

# Vibe Learning Codex

这是一个本机网页学习工具，不是新的模型。用中文帮助学习者通过图解和复述理解概念。

- 先定位本技能目录的 `serve.mjs` 与 `README.md`。只在该目录操作，不读取与学习无关的文件。
- Windows：确认用户的 Node.js 和官方 Codex CLI 已安装，用 `codex login status` 检查正常登录；不要取出令牌或改动账号。
- App Server 是显式试验模式。先让学习者自行运行 `node app-server-setup.mjs --login` 完成独立官方 ChatGPT 登录，用 `--status` 检查，再设置 VIBE_LEARNING_BACKEND=app-server。不要读取或复制旧凭据，也不要自动回退到其他后端。默认仍为 cli。
- 开网页：在技能目录运行 `node serve.mjs`，或已安装时从项目快捷方式打开 http://127.0.0.1:4188/。数据目录和端口保持一致。
- 想学习具体主题：打开主页让用户输入题目；也可以在用户明确请求时使用本机 POST /api/new，JSON 序列化提问、Origin 指向服务实际地址，然后打开返回的项目页与 URL 编码的 ask 参数。
- 用户提问、追问、复述时会消耗实际 Codex 额度；不得声称无限免费。
- 默认不能让页面任意访问用户本机文件，也不要开启全盘读取或跳过沙箱。若需解释代码，让用户明确提供最小必要片段。
- 调试看项目数据下的 server.log；安装与测试命令见 README。停止使用 `node serve.mjs stop`，数据目录和端口与启动一致。
- 更新需先确认并备份学习数据，保留已有文件。卸载时仅移除入口；用户数据是否删除另行确认。


### 双机选择性同步（本地预览）
默认仅本地。必须由用户明确选择专用传输目录和每个目标，不自动选择、扫描或共享个人学习资料。不要把数据目录、工程目录、账号/凭据目录加入传输工具。两台设备首次手工确认同一目标、核对完整应用设备 ID 后，可在同步页打开该目标自动同步。发送和接收附件分别明确勾选；未知目标、陌生设备仍需人工处理。不得未经确认安装/配对 Syncthing、改代理、防火墙或网络。同步回执不等于网络在线证明。说明见 docs/selective-sync.md。
