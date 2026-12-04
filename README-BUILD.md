# HandoffShell 构建与打包说明

本目录是 RSSH 桌面端的完整工作区：源码、编译缓存、NSIS 打包脚本与全部产物都在这里。
工具链本身（Rust / MSYS2 / NSIS / Node）是系统级安装，不随目录迁移，版本与路径见下。

## 目录结构

```
HandoffShell\
  app\                   Tauri 主程序 crate（rssh-app：窗口、托盘、MCP、命令层）
  core\                  业务内核（会话、SSH、DB、AI）
  cli\                   命令行与 rssh-mcp 桥接（stdio MCP 入口在这里）
  frontend\              Svelte 5 前端（Vite 构建到 dist\）
  ohos\ android\ ios\    移动端工程与插件
  icons\                 应用图标（托盘与窗口共用）
  scripts\               上游的辅助脚本
  dist\                  前端构建产物（不入库）
  target\                编译缓存（不入库）
  node_modules\          前端依赖（不入库）
  docs\                  upstream-readme.md / upstream-readme-zh.md / upstream-roadmap.md
  rssh-mcp-installer\    NSIS 打包：installer.nsi / detect.nsh / payload / 产物 exe
  rssh-mcp-dist\         独立分发的 rssh-mcp.exe + 依赖 DLL（不入库）
  build.ps1              一键：前端 → 主程序 → 安装包
  README.md              项目说明与来源声明
  NOTICE                 来源、改动与第三方组件
  DISCLAIMER.md          免责声明
  README-BUILD.md        本文件
```

源码自 2026-12-04 起摊平到仓库根（此前为 `rssh-src\` 子目录），上游提交历史未保留。

## 工具链（系统级，未随目录迁移）

| 组件 | 路径 / 版本 | 用途 |
|---|---|---|
| Rust | `%USERPROFILE%\.cargo`，toolchain `stable-x86_64-pc-windows-gnu` | 编译主程序 |
| MSYS2 / MinGW-w64 | `C:\msys64\mingw64\bin` | GNU 目标链接器、`strip`、`objdump` |
| NASM | `C:\msys64\mingw64\bin\nasm.exe` | aws-lc 在 release 下禁止禁用汇编 |
| CMake | MSYS2 自带 | 用 `CMAKE_GENERATOR=MSYS Makefiles` 生成器 |
| NSIS | `C:\Program Files (x86)\NSIS\makensis.exe` | 生成安装包 |
| Node | 系统 PATH | Vite 构建前端 |

**必须使用 GNU 目标**：默认 toolchain 是 MSVC，构建脚本会去找 `link.exe` 并失败。

## 一键构建

```powershell
powershell -ExecutionPolicy Bypass -File D:\PycharmProjects\HandoffShell\build.ps1
# 只重建安装包（前端与 exe 不动）
powershell -ExecutionPolicy Bypass -File D:\PycharmProjects\HandoffShell\build.ps1 -SkipFrontend -SkipRust
```

脚本做的事，等价于下面四步，可手工执行：

```bash
cd D:/PycharmProjects/HandoffShell
npx vite build                       # 前端 → dist/，被 exe 以 brotli 压缩嵌入

export PATH="/c/msys64/mingw64/bin:$HOME/.cargo/bin:$PATH"
export CMAKE_GENERATOR="MSYS Makefiles"
mkdir -p target/x86_64-pc-windows-gnu/release/build/build   # 见「已知坑 1」
cargo +stable-x86_64-pc-windows-gnu build --release \
  --target x86_64-pc-windows-gnu -p rssh-app --bin rssh --features custom-protocol

cp target/x86_64-pc-windows-gnu/release/rssh.exe rssh-mcp-installer/payload/rssh.exe
strip rssh-mcp-installer/payload/rssh.exe                   # 80MB → 54MB

cd rssh-mcp-installer
"/c/Program Files (x86)/NSIS/makensis.exe" installer.nsi
```

产物：`rssh-mcp-installer\rssh-1.0.13-mcp-setup.exe`（约 18.2 MB，覆盖安装）。
测试用包加 `/DTEST_MODE`：不写注册表、不建快捷方式、不碰 PATH，可安全静默验证。

**仓库不含任何二进制**：`payload\` 下的三个 exe（`rssh.exe` / `bin\rssh-cli.exe` /
`bin\rssh-mcp.exe`）与两个 DLL（`liblzma-5.dll` / `WebView2Loader.dll`）全部由 `build.ps1`
生成——cargo 分别构建 `rssh-app` 与 `rssh-cli`，再从 MSYS2 与 `webview2-com-sys` 构建产物里
取运行时 DLL，最后统一 `strip`。因此新克隆后直接跑脚本即可得到完整安装包，不需要任何预置文件。

## 已知坑（都踩过）

1. **`build/build` 目录缺失**：`tauri-build` 2.6.x 的 target_dir 计算与新版 cargo 的
   `build/<crate>/<hash>/out` 布局不符，会去读 `release/build/build` 并报 `os error 3`。
   debug profile 同理，需要 `target/x86_64-pc-windows-gnu/debug/build/build`。
2. **NSIS 会把 `/D=` 从 `$CMDLINE` 剥掉**，判断「用户是否指定目录」必须用
   `System::Call 'kernel32::GetCommandLineW()'` 取原始命令行。
3. **`installer.nsi` 必须存成 UTF-8 with BOM**，否则 makensis 报 `Bad text encoding`。
4. **Git Bash 会改写 `/D=...` 参数**，测静默安装要用 PowerShell 传参；`MSYS2_ARG_CONV_EXCL='*'`
   可豁免给 makensis 的 `/DTEST_MODE`。
5. **NSIS `FileOpen "a"` 不定位到 EOF**，追加日志必须紧跟 `FileSeek $h 0 END`。
6. **前端资源在 exe 里是 brotli 压缩的**，`grep` 文案查不到；用 `dist/assets` 里的
   `index-*.js` 文件名反查二进制，能确认新前端确实打进去了。
7. **同步 `#[tauri::command]` 跑在主线程**：任何子进程等待（如 `rssh version`）都会冻结整窗，
   一律用 `async` / `spawn_blocking`。
8. **`build.ps1` 必须存成 UTF-8 with BOM**：PowerShell 5.1 按 ANSI 读脚本，没有 BOM 时中文
   输出会乱码并直接报语法错误。
9. **`installer.nsi` 的 `${ROOT}` 用 `${__FILEDIR__}`**：早先是写死的绝对路径，项目一搬家
   就会把安装包默默写回旧目录，而构建仍显示成功——最容易漏掉的一类失败。

## 安装包行为

- 启动即扫描已安装副本（HKCU/HKLM × 64/32 位视图的 `…\Uninstall\RSSH`，回退扫
  `D:\tools\RSSH`、`%LOCALAPPDATA%\Programs\RSSH`、Program Files），页面顺序：
  欢迎 → 安装目录（预填检测结果）→ 组件 → 安装 → 完成。
- 覆盖更新：先删旧文件再写入；`rssh.exe` 在运行会询问是否关闭。
- 用户数据 `%USERPROFILE%\.rssh` 全程不动。
- 环境变量广播用 `SendMessageTimeoutW + SMTO_ABORTIFHUNG`，不再全系统同步阻塞。

## 关闭行为（留在后台）

- 设置 → 外观 → 窗口行为：「关闭窗口后留在后台」。开 = 点 X 直接隐藏到通知区域；
  关 = 每次弹窗询问（可勾选「以后都留在后台」）。
- 托盘图标**按需创建**（第一次隐藏时），左键还原窗口，右键「打开 / 退出」。
- 隐藏前必须成功创建托盘，否则窗口保持打开并提示——避免进程跑到后台却无法找回。
