# HandoffShell

跨平台终端工作台：SSH / SFTP / 串口 / Telnet 一体化客户端，Tauri 2 + Rust + Svelte 5。
本仓库是 [rssh](https://github.com/rssh-org/rssh) 的非官方二次开发分支，补上了终端底部功能区、
固定 stdio 的 MCP 入口、关闭驻留通知区域与 Windows 安装包。

> An unofficial fork of [rssh](https://github.com/rssh-org/rssh) with a terminal bottom panel,
> a fixed stdio MCP entry point, tray support and an NSIS installer. Not affiliated with the
> upstream maintainers.

## 与上游的关系（务必先读）

| 来源 | 关系 | 许可证 |
|---|---|---|
| [rssh-org/rssh](https://github.com/rssh-org/rssh) | 代码基线，本仓库是其分支，取自提交 `73edabb` | MIT |
| [q541810/Marcel_ssh](https://github.com/q541810/Marcel_ssh) | **仅参考交互形态**（底部功能区的组织方式、端口转发的呈现），未包含其任何源码 | GPL-3.0 |

- 本仓库未保留上游提交历史，从首次提交重建；完整上游历史见上游仓库。
- Marcel_ssh 与上游技术栈不同（React/TypeScript vs Svelte 5），本分支的底部功能区、托盘、
  MCP 桥接、安装脚本均为重写实现，详见 [NOTICE](NOTICE)。
- **一旦引入 Marcel_ssh 或其他 GPL 代码，整个仓库必须改为 GPL-3.0 发布。**

## 本分支做了什么

**终端底部功能区**（每个标签页独立展开，高度可拖拽并记忆）

- 快捷指令：搜索片段、参数内联、一键发送到当前终端
- 端口转发：支持 `3000` 或 `10.0.0.5:3000` 直接转发；列出远端正在监听的端口
  （解析 `ss` / `netstat`），可「转发」或「转发并打开」
- 文件：内联 SFTP 浏览器，复用当前会话另开一条通道，切换面板不丢目录
- 进程：CPU 降序、搜索、排序；终止操作需二次确认，POSIX 提供 `SIGTERM` 与 `SIGKILL`，
  Windows 使用 `taskkill /F`；可选 3/5/10/30 秒静默刷新
- 网络：默认只看监听端口，可展开已建立连接，地址过长自动省略

**MCP 固定入口**

`bin/rssh-mcp.exe` 为固定 stdio 桥接：MCP 客户端按需拉起它，它自动找到唯一运行中的前端并
转发到内置 MCP 服务，无需配置端口或令牌。设置页「工具与扩展 → 本地 Agent (MCP)」直接给出
可粘贴的 JSON。

**窗口与托盘**

- 关闭窗口可选「留在后台」：会话、端口转发、MCP 桥接继续运行，托盘图标左键还原、右键退出；
  可勾选「以后都留在后台」，也可在 设置 → 外观 → 窗口行为 中固定
- 窗口位置与尺寸跨启动记忆，恢复前校验是否仍在某块显示器上（拔掉副屏不会把窗口留在屏幕外）
- 默认尺寸按显示器逻辑分辨率计算（约 2/3 屏并居中），适配 125% 等缩放

**Windows 安装包**（`rssh-mcp-installer/`）

扫描已安装副本并预填目录（支持覆盖升级）、自定义安装目录、组件选择（桌面/开始菜单快捷方式、
可选把 `bin` 加入用户 PATH）、安装前检测并关闭运行中的实例；用户数据 `%USERPROFILE%\.rssh`
全程不动。

## 构建

依赖：Rust（`stable-x86_64-pc-windows-gnu`）、MSYS2 MinGW-w64、NASM、CMake、Node 20+、
NSIS 3（仅打包需要）。完整步骤、已知坑与产物说明见 [README-BUILD.md](README-BUILD.md)。

```powershell
# 前端 → 主程序 → 安装包
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

前端测试：`npx vitest run`。当前基线为 **1657 通过 / 9 失败**，失败集中在
`transfers.svelte.test.ts`（5 个，与断言中的英文文案有关）与
`ohos-native-plugins.test.ts`（4 个，Windows 上符号链接权限不足），与本分支改动无关。

## 许可证

本仓库继承上游的 **MIT** 许可，见 [LICENSE](LICENSE)。

上游 MIT 版权声明（Copyright (c) 2026 释慧利）必须随副本保留。第三方组件（Tauri、Svelte、
xterm.js、russh 等）各自的许可与版权见 [NOTICE](NOTICE)。

## 免责声明

本项目按「现状」提供，不附带任何明示或默示担保；它是 SSH/串口工具，操作会真实作用于远端系统，
使用者须自行确认授权范围并承担全部后果。完整条款见 [DISCLAIMER.md](DISCLAIMER.md)。

## 隐私与网络行为

- 无遥测、无使用统计、无崩溃上报。
- 会话、凭据、密钥只存在本机 `%USERPROFILE%\.rssh`（凭据走系统凭据库或加密存储）。
- AI 排障功能只请求使用者自行配置的模型端点，密钥由使用者填写并仅存本机。
- 内置 MCP 服务仅绑定 `127.0.0.1`（端口由系统分配），控制通道使用本机命名管道。
- 检查更新时访问 GitHub Releases；GitHub 同步功能使用使用者自己的仓库与令牌。

## 已知限制

1. **仍标识为 RSSH**：程序名、Tauri identifier（`com.rssh.app`）与安装路径
   （默认 `D:\tools\RSSH`、注册表 `Software\RSSH`）沿用上游。这意味着与官方版本**不能共存**，
   同装会互相覆盖。改名涉及数据目录迁移，尚未进行。
2. macOS / Linux 未实测：托盘与关闭拦截只在 Windows 上验证过，其它平台会隐藏「留在后台」选项。
   HarmonyOS 侧构建未验证。
3. 安装包未做代码签名，Windows SmartScreen 会提示「未知发布者」。
4. 底部功能区目前是「面包屑 + 平铺列表」的文件视图，没有 Marcel_ssh 那样的左侧目录树。

## 相关文档

- [README-BUILD.md](README-BUILD.md) — 工具链、构建命令、9 条已知坑
- [NOTICE](NOTICE) — 来源、改动说明、第三方组件清单
- [DISCLAIMER.md](DISCLAIMER.md) — 免责声明
- [SECURITY.md](SECURITY.md) — 安全模型与漏洞报告方式
- [CHANGELOG.md](CHANGELOG.md) — 相对上游的改动记录
