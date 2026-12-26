# Freefall × DSH Custom 实时语音协作

**下载：** [Windows x64 一体包](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/freefall-live-windows-x64-0.3.0-dsh.5.zip) · [DSH Custom 插件包](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/dsh-freefall-adapter-0.3.0-dsh.5.zip) · [发布页](https://github.com/Yan-W-u/freefall/releases/tag/dsh-v0.3.0-dsh.5) · [SHA256SUMS.txt](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/SHA256SUMS.txt)

**跳转：** [操作速查](#usage) · [安装](#install) · [实现与排错](#technical) · [旧版技术资料](#legacy)

DSH Custom 的 Freefall 插件、Windows 悬浮条和屏幕叠加层。发布包不是独立安装器：已含声波星芒图标和新版悬浮条，空闲宽 448、实时会话宽 486，预编译即可使用，免编译；根 README 现有的横幅也会包含在包内。发布包不含 Python 后端和模型，仍需按安装步骤从源码安装后端并自行准备模型。一体包内含 `freefall-live/bin/freefall-windows.exe`、`freefall-live/dsh/FreefallBar.Collab.exe` 与同版 `Bar.xaml`，无需重新编译即可使用新界面。

<a id="usage"></a>
## 操作速查

| 想做什么 | 怎么操作 |
| --- | --- |
| 只打开悬浮条 | 点 DSH 左侧 **Freefall** 入口。这条入口只打开界面，不自动发起实时协作。 |
| 用快捷键呼出 | `Ctrl + Alt + Space`；被占用时自动回退到 `Ctrl + Shift + Space`。从隐藏状态呼出时默认会请求实时协作，首次按卡片确认即可。 |
| 收起悬浮条 | 实时协作中再次用快捷键收起，会暂停麦克风并结束当前会话。只想先打开界面时用 DSH 左侧入口。 |
| 切换控制或指导 | 默认控制模式，可点模式按钮切换到指导。控制模式会操作键鼠；指导模式只画屏标注。实时中切换模式会结束当前会话，需要重新点「实时」。 |
| 开始实时语音协作 | 点「实时」。首次按卡片确认模型与全屏共享范围后，直接说话即可，不用按住说话或按发送。开启后按钮显示「协作中」。默认跟随 DSH 当前选择的模型，也可使用自定义模型。 |
| 打字进入或补充会话 | 在输入框打字按 `Enter`。未开启协作时会进入持续会话并带上这句话；已在协作中则发给当前会话。 |
| 只停止当前任务 | 任务运行中点「■ 停止」或说“停止”。只停当前任务，协作会话保留，可继续说话或打字。 |
| 结束实时会话 | 点「协作中」。这会结束整个实时协作会话，和只停当前任务不同。 |
| 暂停或继续麦克风 | 实时聆听时，点麦克风暂停，再点一次继续。会话保留，暂停期间可打字。 |
| 查看麦名、换设备 | 实时聆听时悬停麦克风可看当前使用的麦名；右键麦克风选择录音设备。 |
| 高风险操作二次确认 | 控制模式下，删除、发送、付款等高风险指令会先暂缓执行并弹出确认卡。明确说“确认执行”等确认词才继续，说“取消”放弃；含糊应答不算确认。 |

<a id="install"></a>
## 安装（Windows x64）

以下命令在 Windows PowerShell 中运行。需要 Windows x64、DSH Custom 桌面版、Python 3.11（`py -3.11`），以及一个支持图片输入并在 DSH Custom 中配置可用的视觉模型（默认跟随 DSH 当前选择，也可自定义）。只有源码编译才需要 Rust 工具链（`cargo`）和 .NET Framework 4.x（`dsh/build-bar.ps1` 使用其 `csc.exe`）。

### 1. 下载 `main` 源码

二选一。压缩包方式：

```powershell
$srcRoot = Join-Path $HOME 'freefall-src'
New-Item -ItemType Directory -Force -Path $srcRoot | Out-Null
$zip = Join-Path $env:TEMP 'freefall-main.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/Yan-W-u/freefall/archive/refs/heads/main.zip' -OutFile $zip
Expand-Archive -LiteralPath $zip -DestinationPath $srcRoot -Force
$repo = Join-Path $srcRoot 'freefall-main'
Set-Location $repo
```

或 `git clone`：

```powershell
$repo = Join-Path $HOME 'freefall'
git clone https://github.com/Yan-W-u/freefall.git $repo
Set-Location $repo
```

已有源码时，把 `$repo` 设为实际仓库根目录并 `Set-Location $repo`。后续命令沿用同一 PowerShell 会话中的 `$repo`。

### 2. 创建 Python 环境并安装后端、语音依赖

在仓库根执行：

```powershell
Set-Location $repo
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e . sherpa-onnx sounddevice numpy
```

发布包不含 Python 后端，后端由这一步从源码安装到仓库的 `.venv`。

### 3. 放置本机语音模型

把以下三个文件下载到仓库的 `.venv/sensevoice/`：

- `model.int8.onnx`：<https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/model.int8.onnx>
- `tokens.txt`：<https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/tokens.txt>
- `silero_vad.onnx`：<https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx>

可直接运行：

```powershell
$modelDir = Join-Path $repo '.venv\sensevoice'
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
$sv = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07'
Invoke-WebRequest -UseBasicParsing -Uri "${sv}/model.int8.onnx" -OutFile (Join-Path $modelDir 'model.int8.onnx')
Invoke-WebRequest -UseBasicParsing -Uri "${sv}/tokens.txt" -OutFile (Join-Path $modelDir 'tokens.txt')
Invoke-WebRequest -UseBasicParsing -Uri 'https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx' -OutFile (Join-Path $modelDir 'silero_vad.onnx')
```

### 4. 准备 Windows 客户端和悬浮条（二选一）

#### 方案 A：预编译二进制（新版声波星芒悬浮条，免编译）

下面的脚本先下载一体包和校验文件，**只有 SHA256 与 `SHA256SUMS.txt` 中同名文件一致才解压**，然后复制两个 exe 以及发布包同版的 `Bar.xaml`：

```powershell
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath $repo).Path
$rel = 'https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5'
$pkgRoot = Join-Path $env:TEMP 'freefall-dsh.5'
New-Item -ItemType Directory -Force -Path $pkgRoot | Out-Null
$liveName = 'freefall-live-windows-x64-0.3.0-dsh.5.zip'
$liveZip = Join-Path $pkgRoot $liveName
$sums = Join-Path $pkgRoot 'SHA256SUMS.txt'
Invoke-WebRequest -UseBasicParsing -Uri "$rel/$liveName" -OutFile $liveZip
Invoke-WebRequest -UseBasicParsing -Uri "$rel/SHA256SUMS.txt" -OutFile $sums

# 先核验 SHA256，未通过则停止，不进入解压步骤
$sumLine = Get-Content -LiteralPath $sums -Encoding UTF8 | Where-Object { $_ -match ('^([0-9a-fA-F]{64})\s+\*?' + [regex]::Escape($liveName) + '$') } | Select-Object -First 1
if (-not $sumLine) { throw "SHA256SUMS.txt 中未找到 $liveName" }
$expected = ([regex]::Match($sumLine, '^([0-9a-fA-F]{64})\s+')).Groups[1].Value
$actual = (Get-FileHash -LiteralPath $liveZip -Algorithm SHA256).Hash
if ($actual -ine $expected) { throw "SHA256 校验失败：$liveName" }
Write-Host "SHA256 校验通过：$liveName"

$extractRoot = Join-Path $pkgRoot 'live'
Expand-Archive -LiteralPath $liveZip -DestinationPath $extractRoot -Force
$liveDir = Join-Path $extractRoot 'freefall-live'
$copies = @(
    @{ From = Join-Path $liveDir 'bin\freefall-windows.exe'; To = Join-Path $repo 'clients\target\release\freefall-windows.exe' },
    @{ From = Join-Path $liveDir 'dsh\FreefallBar.Collab.exe'; To = Join-Path $repo 'dsh\FreefallBar.Collab.exe' },
    @{ From = Join-Path $liveDir 'dsh\Bar.xaml'; To = Join-Path $repo 'dsh\Bar.xaml' }
)
foreach ($c in $copies) {
    if (-not (Test-Path -LiteralPath $c.From -PathType Leaf)) { throw "发布包缺少文件：$($c.From)" }
}
foreach ($c in $copies) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $c.To) | Out-Null
    Copy-Item -LiteralPath $c.From -Destination $c.To -Force
}
```

这条路线预编译即可使用，免编译；发布包已含声波星芒图标和新版悬浮条，空闲宽 448、实时会话宽 486。复制同版 `Bar.xaml` 是为了让发布包 exe 与配套的界面文件一起使用；它会覆盖 `main` 源码树中的 `dsh/Bar.xaml`。预编译只省去客户端和悬浮条的编译，Python 后端仍按第 2 步从源码安装，模型仍按第 3 步准备。插件包是单独的 DSH Custom 插件分发包；按本页把源码目录链接进 profile 时无需解压它。

#### 方案 B：从当前 `main` 源码编译（可选，新版界面）

```powershell
Set-Location $repo
cargo build --release --locked --manifest-path clients/Cargo.toml -p freefall-windows --bin freefall-windows
powershell -ExecutionPolicy Bypass -File dsh/build-bar.ps1
```

第一条生成 `clients/target/release/freefall-windows.exe`，第二条生成 `dsh/FreefallBar.Collab.exe`。源码编译同样得到新版声波星芒悬浮条，空闲宽 448、实时会话宽 486；发布包预编译已含该界面，无需为本界面执行本方案。悬浮条运行时读取同目录的 `dsh/Bar.xaml`，请保留 `main` 源码配套的 XAML 和同目录文件，不要只拷走 exe。若之前执行过方案 A，`dsh/Bar.xaml` 已被替换为发布包同版文件；如改用源码方案，请使用 `main` 源码配套的 XAML 再编译。

### 5. 配置 DSH Custom profile 并重启

把下面的 `$profileDir` 改成实际 DSH Custom profile 目录，并确认 `$repo` 是实际仓库根目录。脚本先检查目标，再把 profile 的 `package.json` 和 `dsh/cordis.patch.yml` 备份到 `$env:TEMP`，之后才写入配置。旧仓库前缀从 `cordis.patch.yml` 的 `dataRoot` 行提取，不写死个人目录；已有 `node_modules\dsh-freefall-adapter` 链接若指向同一 `dsh` 目录则复用，指向别处或不是目录链接时停止并提示手工检查。

```powershell
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath $repo).Path
$profileDir = (Resolve-Path -LiteralPath 'C:\actual\dsh-profile').Path   # 改成实际 profile 目录

$dshDir = (Resolve-Path -LiteralPath (Join-Path $repo 'dsh')).Path.TrimEnd('\')
$pkgPath = Join-Path $profileDir 'package.json'
$patch = Join-Path $dshDir 'cordis.patch.yml'
if (-not (Test-Path -LiteralPath $dshDir -PathType Container)) { throw "缺少目录：$dshDir" }
foreach ($target in @($pkgPath, $patch)) {
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "缺少配置文件：$target" }
}

# 读取并验证配置；以下任何检查失败都在写入前停止
$pkg = [IO.File]::ReadAllText($pkgPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
$yaml = [IO.File]::ReadAllText($patch, [Text.Encoding]::UTF8)
$prefixMatch = [regex]::Match($yaml, "(?m)^\s*dataRoot:\s*['""]?(.+?)/\.venv/sensevoice/?['""]?\s*$")
if (-not $prefixMatch.Success) { throw '未从 cordis.patch.yml 的 dataRoot 行提取到旧仓库前缀，请手工检查。' }
$oldPrefix = $prefixMatch.Groups[1].Value.TrimEnd('/')
if ([string]::IsNullOrWhiteSpace($oldPrefix)) { throw '旧仓库前缀为空，请手工检查。' }

# 检查 node_modules 链接：同一目录复用，不同目标或普通目录则停止
$nm = Join-Path $profileDir 'node_modules'
if ((Test-Path -LiteralPath $nm) -and -not (Test-Path -LiteralPath $nm -PathType Container)) { throw "node_modules 不是目录，请手工检查：$nm" }
$link = Join-Path $nm 'dsh-freefall-adapter'
$existingLink = Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
$needLink = $false
if ($null -eq $existingLink) {
    $needLink = $true
} else {
    $isDirLink = $existingLink.PSIsContainer -and ($existingLink.Attributes -band [IO.FileAttributes]::ReparsePoint) -and ($existingLink.LinkType -in @('Junction', 'SymbolicLink'))
    if (-not $isDirLink) { throw "已存在且不是目录链接，请手工检查：$link" }
    $rawTarget = [string](@($existingLink.Target)[0])
    if ([string]::IsNullOrWhiteSpace($rawTarget)) { throw "无法确认现有目录链接目标，请手工检查：$link" }
    if (-not [IO.Path]::IsPathRooted($rawTarget)) { $rawTarget = Join-Path $existingLink.Parent.FullName $rawTarget }
    try { $existingTarget = (Resolve-Path -LiteralPath $rawTarget -ErrorAction Stop).Path.TrimEnd('\') }
    catch { throw "现有目录链接目标无法解析，请手工检查：$link -> $rawTarget" }
    if ($existingTarget -ine $dshDir) { throw "现有目录链接指向其他位置，请手工检查并自行处理：$link -> $existingTarget" }
    Write-Host "复用已有目录链接：$link -> $existingTarget"
}

# 在内存中准备新配置
$linkTarget = $dshDir -replace '\\', '/'
if (-not $pkg.PSObject.Properties['dependencies']) {
    $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{})
}
$pkg.dependencies | Add-Member -NotePropertyName 'dsh-freefall-adapter' -NotePropertyValue "link:$linkTarget" -Force
if (-not $pkg.PSObject.Properties['dsh']) {
    $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{})
}
if (-not $pkg.dsh.PSObject.Properties['profile']) {
    $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{})
}
if (-not $pkg.dsh.profile.PSObject.Properties['bundles']) {
    $pkg.dsh.profile | Add-Member -NotePropertyName bundles -NotePropertyValue @()
}
$bundles = @($pkg.dsh.profile.bundles)
if ($bundles -notcontains 'dsh-freefall-adapter') {
    $pkg.dsh.profile.bundles = @($bundles + 'dsh-freefall-adapter')
}
$json = $pkg | ConvertTo-Json -Depth 100
$repoPosix = ($repo -replace '\\', '/').TrimEnd('/')
$updatedYaml = $yaml.Replace($oldPrefix, $repoPosix)

# 写入前把两份原配置备份到 TEMP
$backupDir = Join-Path $env:TEMP ('freefall-config-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
Copy-Item -LiteralPath $pkgPath -Destination (Join-Path $backupDir 'profile-package.json')
Copy-Item -LiteralPath $patch -Destination (Join-Path $backupDir 'dsh-cordis.patch.yml')
Write-Host "配置已备份到：$backupDir"

if ($needLink) {
    New-Item -ItemType Directory -Force -Path $nm | Out-Null
    New-Item -ItemType Junction -Path $link -Target $dshDir | Out-Null
    Write-Host "已创建目录链接：$link -> $dshDir"
}
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText($pkgPath, $json, $utf8)
[IO.File]::WriteAllText($patch, $updatedYaml, $utf8)
Write-Host "已更新配置：$pkgPath；$patch"
```

完成后从系统托盘右键退出 DSH Custom，再重新启动。只点窗口右上角关闭不会退出进程；配置和插件需要重启后生效。

<a id="technical"></a>
## 实现与排错

### 实现说明

- `dsh/` 是 DSH Custom 插件目录，包名 `dsh-freefall-adapter`，版本 `0.3.0-dsh.5`。`cordis.patch.yml` 注册插件、本地语音模型路径和 MCP 进程；配置脚本从 `dataRoot` 行识别旧仓库前缀，再整体替换到 `modelDirectory`、`vadModelPath`、Python 命令路径、`cwd` 与 `PYTHONPATH`。
- DSH 插件启动本地 Python brain 和 WPF 悬浮条，Rust Windows 客户端负责屏幕、键鼠与常驻交互会话。`Bar.cs`/`Bar.xaml` 是悬浮条界面与交互，`collab.js` 处理语音、打字、停止任务与风险确认，`voice.py` 负责本机连续语音识别。
- 本机语音使用 `.venv/sensevoice/` 下的 SenseVoice 模型和 Silero VAD。`voice.py --install SPEC` 确实存在，但只用于下载并校验可选的 Qwen3-ASR 模型；SenseVoice 的三件套按上面手动下载。
- 默认模型跟随 DSH 当前选择，也可使用自定义模型，不是硬编码通道。

### 常见问题

- **实时中从哪里看当前麦名？** 悬停麦克风图标；状态栏不显示麦名。点麦克风可暂停或继续，右键可选择其他录音设备。
- **说话没反应或识别不到？** 先悬停麦克风确认所选设备，右键换一个输入设备；再确认 `.venv/sensevoice/` 三个文件齐全、`.venv` 依赖已安装且系统没有禁用该麦克风。
- **声波星芒或 448/486 悬浮条需要自行编译吗？** 不需要。发布包已含声波星芒图标和新版悬浮条，空闲宽 448、实时会话宽 486；预编译方案按方案 A 配套复制发布包同版 `Bar.xaml` 即可使用，免编译。仍需按第 2、3 步准备源码后端与模型；只有自行从源码构建客户端或悬浮条时才需方案 B。
- **改了插件或配置没生效？** 从托盘退出 DSH Custom 后重启；仅关闭窗口只是最小化到托盘。
- **配置脚本失败或需要回滚？** 脚本在写入前会把原 `package.json` 与 `cordis.patch.yml` 备份到它输出的 `$env:TEMP` 目录。若提示已有链接指向其他位置或不是目录链接，请先手工检查该链接；脚本不会删除或改写它。

<a id="legacy"></a>
## 旧版技术资料

以下折叠保留原 dsh 文档中的技术参数、模块职责和测试命令，供对照旧版实现；当前操作与安装以本页上方为准。

<details>
<summary>坐标、性能与模型桥接参数（点击展开）</summary>

### 坐标与性能配置

插件启动本地 Freefall brain 时通过 `ownerEnv()` 注入以下经过实测调优的参数（`config.py` 自动映射 `FREEFALL_<字段名大写>` 环境变量）：

| 参数 | 值 | 作用 |
| --- | --- | --- |
| `FREEFALL_COORDINATE_SPACE` | `norm1000` | DeepSeek 系列模型在 0–1000 网格坐标下对小按钮命中率显著高于手写像素坐标（实测 3/3 命中、误差约 2–6px vs 像素模式 0–1/3）。Freefall `LineParser` 自动换算回帧像素，客户端再映射到物理像素。 |
| `FREEFALL_MAX_TOKENS` | `2048` | 仅上限，正常短回复照样快速结束；防止推理模型在复杂任务上把 600 默认预算全花在思考上导致正文为空或被拦腰截断。 |
| `FREEFALL_APP_RESPONSE_TIMEOUT_S` | `0.9` | 点击后无画面变化时的等待上限由 1.5s 降为 0.9s，减少每步干等停顿。 |
| `FREEFALL_MAX_TURNS` | `24` | 实时单任务轮次上限由 10 放宽到 24，减少复杂任务做到一半被掐停。 |
| `FREEFALL_LOG_SESSIONS` / `FREEFALL_RUNS_DIR` | `1` / `runs/` | 每次会话写入 JSONL 运行日志（含每轮截图尺寸、模型原始输出、解析命令与执行结果），便于排查误点与定位精度。 |

注意：**不建议**给坐标任务设置 `reasoning_effort: none`（关思考）——实测会让部分模型的视觉坐标系计算严重跑偏。Windows 截图 JPEG 质量设为 `0.88`（`clients/windows/src/win/jpeg.rs`），在不增加视觉 token 数的前提下提升小字号中文清晰度。

### 模型桥接（避免“模型没有返回文字”）

`model.js` 对内置 DSH 模型（非自定义 API key）优先把请求**直接透传到本机 OpenAI 兼容网关**（默认 `http://127.0.0.1:8326/v1`，环境变量 `DSH_OPENAI_GATEWAY_PORT` 可覆盖端口，密钥动态读取自 `DSH_HOME/openai-gateway/api-key`）：

- 网关请求先缓冲直到出现第一块非空正文才写给大脑；若网关空返回或不可用，自动回退到 `ctx.llm.stream`（预算 4096，纯思考空回复自动用 8192 重试一次）。
- 用户主动“停止”导致的流中止会安静结束，不弹报错。

</details>

<details>
<summary>代码结构与模块职责（点击展开）</summary>

| 文件 | 职责 |
| --- | --- |
| `index.js` | DSH 插件入口：HTTP 控制路由、模型配置与凭据、`ownerEnv()` 子进程干净环境、即时动作执行、Brain/Bar/Collab 组装与生命周期清理 |
| `collab.js` | 常驻实时协作控制器：语音 partial/final 与文字混用队列、提前执行与后半句续做、950ms 稳定窗口本机动作、上下文语义分拣路由、安全确认门、临时字幕锚点跟踪与去重 |
| `model.js` | DSH 模型配置、`bridge`（本机网关 SSE 透传 + `ctx.llm` 回退重试）、`transcribe`、`judgeIntent`（带上下文的意图与背景人声分拣） |
| `brain.js` | 本地 Python Freefall brain 进程管理与就绪轮询、stdout/stderr 诊断缓冲、退出与重试 |
| `bar.js` | WPF 悬浮条子进程管理、JSON Lines 消息桥接、干净环境白名单、未处理异常防护（单行处理错误不会打挂 DSH 宿主） |
| `voice.py` | `--continuous` 常驻连续收音：模型只加载一次，120Hz 高通、VAD + 底噪 SNR 门限切句，partial / utterance 流式输出；`--install SPEC` 仅下载并校验可选的 Qwen3-ASR 模型，SenseVoice 模型按上文手动放置 |
| `draw-parse.js` | 模型 draw 文本行解析为屏幕叠加层原语、`#N` 元素框缺失保护（不画到 0,0）、中文样式/清除/隐藏标注自然语言解析 |
| `instant.js` | 本地即时动作正则匹配（打开应用/翻页/快捷键/媒体键）、停止/确认/取消词、严格高风险词表、语音纠偏词判断 |
| `Overlay.cs` | 全屏透明点击穿透叠加层（PerMonitorV2 DPI）：`caption` 四方位锚点避让与引线、TTL 自动过期、形状标注、持久安全确认卡、改色保留剩余 TTL 实时重绘 |
| `Bar.cs` / `Bar.xaml` | 悬浮条界面与交互（「实时」按钮、打字 Enter 进实时会话、连续语音进程管理、TTS 时暂停收音、快捷键自动回退） |
| `LiveAction.cs` | 本地白名单动作执行器：按名称查找已安装应用、白名单快捷键、媒体音量键、目标窗口滚动 |
| `clients/core/src/runner.rs` / `session.rs` / `lines.rs` | `--interactive` 常驻会话循环（stdin JSON 指令、stdout `FFSTATE`/`FFOVERLAY` 流）、`draw` 能力透传、交互模式下忽略普通键鼠输入接管中断（只保留双击 Esc 和显式停止） |

</details>

<details>
<summary>测试命令（点击展开）</summary>

```powershell
# Node 单元测试
node dsh/collab.test.mjs
node dsh/model.test.mjs
node dsh/bar.test.mjs
node dsh/prewarm.test.mjs
node dsh/live-actions.test.mjs
node dsh/prefix.test.mjs

# Python 语音测试
.venv/Scripts/python.exe dsh/test_voice_continuous.py
.venv/Scripts/python.exe dsh/test_voice_long.py

# Rust 测试
cargo test -p freefall-client-core --manifest-path clients/Cargo.toml

# 集成与端到端（使用假屏幕与本地模拟模型，不会真的动鼠标或消耗云端额度）
node dsh/smoke.mjs
node dsh/integration.mjs
node dsh/collab-e2e.test.mjs
```

</details>
