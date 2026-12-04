<#
    一键构建 HandoffShell（RSSH 桌面端）：前端 -> 主程序 -> 安装包。

    用法：
      powershell -ExecutionPolicy Bypass -File .\build.ps1
      powershell -ExecutionPolicy Bypass -File .\build.ps1 -SkipFrontend -SkipRust   # 只重打安装包

    工具链是系统级安装，本脚本只负责拼好环境变量：
      Rust  : %USERPROFILE%\.cargo，toolchain stable-x86_64-pc-windows-gnu
      MSYS2 : C:\msys64\mingw64\bin（gcc / nasm / strip / objdump）
      NSIS  : C:\Program Files (x86)\NSIS\makensis.exe
#>
param(
    [switch]$SkipFrontend,
    [switch]$SkipRust
)

$ErrorActionPreference = 'Stop'

$root       = $PSScriptRoot
# 源码已摊平到仓库根，cargo 与 vite 都在这里执行。
$src        = $PSScriptRoot
$installer  = Join-Path $root 'rssh-mcp-installer'
$payloadExe = Join-Path $installer 'payload\rssh.exe'
$mingw      = 'C:\msys64\mingw64\bin'
$nsi        = 'C:\Program Files (x86)\NSIS\makensis.exe'

function Step($text) { Write-Host ""; Write-Host "== $text ==" -ForegroundColor Cyan }
function Need($path, $what) {
    if (-not (Test-Path $path)) { throw "缺少$what：$path" }
}

Need $src '源码目录'
Need (Join-Path $src 'Cargo.toml') 'Rust workspace'
Need $mingw 'MSYS2 MinGW 运行时'
Need $nsi 'NSIS 编译器'

# GNU 目标必须是第一个命中的工具链，否则链接阶段会去找 MSVC 的 link.exe。
$env:PATH = "$mingw;$env:USERPROFILE\.cargo\bin;$env:PATH"
# aws-lc 的构建脚本要 CMake，MSYS Makefiles 生成器才能在 Windows 上产出正确的 makefile。
$env:CMAKE_GENERATOR = 'MSYS Makefiles'

# tauri-build 2.6.x 会去找 release/build/build，新版 cargo 不再创建它（见 README 已知坑 1）。
foreach ($profile in @('release', 'debug')) {
    $dir = Join-Path $src "target\x86_64-pc-windows-gnu\$profile\build\build"
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
}

if (-not $SkipFrontend) {
    Step '构建前端 (vite)'
    Push-Location $src
    try {
        & npx vite build
        if ($LASTEXITCODE -ne 0) { throw "vite build 失败（exit $LASTEXITCODE）" }
    } finally { Pop-Location }
}

$exePath = Join-Path $src 'target\x86_64-pc-windows-gnu\release\rssh.exe'
$targetDir = Join-Path $src 'target\x86_64-pc-windows-gnu\release'

if (-not $SkipRust) {
    Step '构建主程序 (cargo, release, windows-gnu)'
    Push-Location $src
    try {
        & cargo '+stable-x86_64-pc-windows-gnu' build --release `
            --target x86_64-pc-windows-gnu -p rssh-app --bin rssh --features custom-protocol
        if ($LASTEXITCODE -ne 0) { throw "cargo build 失败（exit $LASTEXITCODE）" }

        # 安装包里另外两个可执行文件也由源码产出，payload 中的二进制不入库。
        Step '构建 cli 与 stdio MCP 入口 (cargo, -p rssh-cli)'
        & cargo '+stable-x86_64-pc-windows-gnu' build --release `
            --target x86_64-pc-windows-gnu -p rssh-cli
        if ($LASTEXITCODE -ne 0) { throw "cargo build (rssh-cli) 失败（exit $LASTEXITCODE）" }
    } finally { Pop-Location }
}

Need $exePath '主程序产物'

Step '准备安装包 payload'
$payloadBin = Join-Path $installer 'payload\bin'
foreach ($dir in @((Join-Path $installer 'payload'), $payloadBin)) {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
}

Copy-Item $exePath $payloadExe -Force
Copy-Item (Join-Path $targetDir 'rssh-cli.exe') (Join-Path $payloadBin 'rssh-cli.exe') -Force
Copy-Item (Join-Path $targetDir 'rssh-mcp.exe') (Join-Path $payloadBin 'rssh-mcp.exe') -Force

# 运行时 DLL：XZ 来自 MSYS2，WebView2Loader 来自构建产物（目录名含哈希，需查找）。
$lzma = Join-Path $mingw 'liblzma-5.dll'
Need $lzma 'liblzma-5.dll'
Copy-Item $lzma (Join-Path $installer 'payload\liblzma-5.dll') -Force
Copy-Item $lzma (Join-Path $payloadBin 'liblzma-5.dll') -Force

$loader = Get-ChildItem (Join-Path $targetDir 'build\webview2-com-sys') `
    -Recurse -Filter 'WebView2Loader.dll' -ErrorAction SilentlyContinue |
    Select-Object -First 1
if (-not $loader) { throw '未找到 WebView2Loader.dll，请先完成主程序构建' }
Copy-Item $loader.FullName (Join-Path $installer 'payload\WebView2Loader.dll') -Force

foreach ($exe in @($payloadExe, (Join-Path $payloadBin 'rssh-cli.exe'), (Join-Path $payloadBin 'rssh-mcp.exe'))) {
    & (Join-Path $mingw 'strip.exe') $exe
    if ($LASTEXITCODE -ne 0) { throw "strip 失败：$exe" }
}
Write-Host "payload 已就绪：rssh.exe / rssh-cli.exe / rssh-mcp.exe / liblzma-5.dll / WebView2Loader.dll"

# 用文件名核验新前端是否真的嵌进去了：exe 里资源是 brotli 压缩的，搜文案搜不到。
$bundle = Get-ChildItem (Join-Path $src 'dist\assets') -Filter 'index-*.js' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($bundle) {
    # exe 里的前端资源经过 brotli 压缩，只能靠文件名核验；Select-String 读不了二进制，
    # 用 ISO-8859-1 把字节一对一映射成字符后做子串查找。
    $bytes = [System.IO.File]::ReadAllBytes($payloadExe)
    $haystack = [System.Text.Encoding]::GetEncoding(28591).GetString($bytes)
    if ($haystack.IndexOf($bundle.Name) -ge 0) {
        Write-Host ("嵌入的 bundle: {0} -> 已确认" -f $bundle.Name)
    } else {
        Write-Host ("嵌入的 bundle: {0} -> 未找到，请检查 dist 是否最新" -f $bundle.Name) -ForegroundColor Yellow
    }
}

Step '打安装包 (NSIS)'
Push-Location $installer
try {
    & $nsi 'installer.nsi'
    if ($LASTEXITCODE -ne 0) { throw "makensis 失败（exit $LASTEXITCODE）" }
} finally { Pop-Location }

$setup = Join-Path $installer 'rssh-1.0.13-mcp-setup.exe'
if (Test-Path $setup) {
    $hash = (Get-FileHash $setup -Algorithm MD5).Hash.ToLower()
    $mb = [math]::Round((Get-Item $setup).Length / 1MB, 1)
    Write-Host ""
    Write-Host "产物: $setup" -ForegroundColor Green
    Write-Host ("大小: {0} MB   MD5: {1}" -f $mb, $hash)
} else {
    throw "未找到安装包产物：$setup"
}
