# Freefall × DSH Custom 实时语音协作

把 Freefall 接入 DSH Custom（DeepSeek Harness）桌面版的插件与本地悬浮条。目标是 **Skydive 式的实时协作体验**：像和人面对面做事一样，直接开口说，不必按住、不必点发送键，也不必等整句话说完；说到一半意图明确就先动手，你可以随时接着补后半句、插话纠正或打字补充；它可以用屏幕上的临时字幕、圆圈和箭头指给你看位置。

## 核心能力

- **持续收音，免发送自动执行**：本机 SenseVoice（可选 Qwen3-ASR）模型常驻内存持续监听，句中约 0.4 秒出 partial、停顿约 0.55 秒出最终句，句与句之间麦克风不断开。无需停止录音、按 Enter 或再点确认。
- **物理降噪 + 模型语义分拣（不靠中文词表屏蔽）**：
  - 收音物理层使用 120 Hz 高通滤波、Silero VAD（阈值 0.5、最短语音 0.28s）和自适应底噪信噪比门限，滤掉风扇低频声、键盘/鼠标敲击、咳嗽等非语音噪声。
  - 语义层使用上下文分拣器（`judgeIntent`，约 1 秒级文本判断）区分“用户在对助手说的话”和“旁边别人的闲聊 / 打电话 / 电视外放”。旁人无关语音**不会发给执行引擎**，只在悬浮条提示已忽略；口语语气词（如“那个”“愣着干啥呢”）一字不删地保留，催促进度会被理解为推进当前任务。分拣器超时时默认放行原文（fail-open）。
- **没说完就先做 + 本机极速动作**：
  - 本地简单动作（打开已安装应用、上下翻页、返回上一页、切换窗口/标签、音量调节）有 **950ms 识别文本稳定窗口**后才本机直接执行，识别片段还在跳动变化时不抢跑、不走大模型。应用查找覆盖 App Paths、系统目录和开始菜单快捷方式，不限于固定 6 个应用。
  - 复杂指令由模型意图成熟度判断（`ready` + 置信度 ≥ 0.78 + 非高风险）在说话途中提前启动；说完后的后半句自动排入续做，并提示模型不要重复已完成的步骤。
- **同一会话文字与语音混用、运行中可插话**：Rust 客户端以 `--interactive` 常驻模式运行，一件任务做完不退出、保留同一模型上下文。任务进行中可以打字 Enter 或继续说下一句话；语音明确纠正（“不要…改成…”）会立即打断当前步骤纠偏，普通闲聊不会随意打断正在执行的任务。说“停止”、点停止键或连按两次 Esc 停下当前任务但保留会话；点「实时」或 Esc 收起悬浮条结束会话并停止截屏。
- **Skydive 式临时字幕与屏幕教学标注**：给 Windows 客户端补上了 `draw` 能力与全屏透明叠加层（鼠标点击穿透、`SetWindowDisplayAffinity` 对模型截图隐藏，模型不会误读自己的涂鸦）。文字说明跟随刚刚指/圈的目标出现在**目标旁边**（自动四方位避让不遮挡按钮，带引线指向目标边缘），纯对话回复出现在**底部字幕带**；字幕按字数在约 5–11 秒后自动消失，形状标注约 9 秒自动消失，新字幕替换旧字幕而不堆叠。支持 `circle`、`box`、`arrow`、`step`、`point` 等指令教学。
- **一句话改样式与标注控制**：直接说“把背景颜色改成深蓝色”“把文字改成黄色”“字体大一点 / 字号 28”“清除标注”“隐藏标注 / 恢复标注”，本地即时执行，改色会实时重绘当前可见字幕并保留其剩余消失时间。
- **安全边界**：
  - 高风险指令（删除、付款转账、发送消息/邮件、密码等）在控制模式下会被拦下并弹出常驻确认卡，**只有明确说“确认 / 确认执行 / 确定执行 / 执行吧”才继续**，说“取消”放弃。旁人一句“对”“可以”“嗯”不会确认，也不会被当成新任务乱派发。
  - 指导模式只画屏和文字教学，绝不动键鼠；控制模式才操作真实键鼠。开启语音朗读时，播报期间自动暂停收音防止音箱回声自触发。
  - 本地即时快捷键与媒体操作通过白名单执行器（`LiveAction.cs`）完成，不会执行任意 shell 命令。

## 快速开始

### 环境要求

- Windows 10/11（桌面版 DSH Custom），Rust 工具链、Python 虚拟环境（仓库 `.venv`，含 `sherpa_onnx`、`sounddevice`、`numpy`），以及 `.venv/sensevoice/` 下的 `model.int8.onnx`、`tokens.txt`、`silero_vad.onnx`。
- .NET Framework 4.x 编译工具（运行 `dsh/build-bar.ps1` 使用系统 `csc.exe`）或 .NET SDK。
- 支持图片输入的视觉模型。当前默认模型 `meiya-experience/deepseek-v4.1-flash-1214` 实测效果与配置已内置优化（见下方「坐标与性能配置」）。

### 安装与链接

DSH Custom 桌面 profile 通过软链接加载本目录（`G:/dot/freefall/dsh`）：

```json
"dependencies": { "dsh-freefall-adapter": "link:你的仓库路径/dsh" }
```

同时确认 profile `package.json` 的 `dsh.profile.bundles` 列表中包含 `"dsh-freefall-adapter"`。

### 编译

```powershell
# 1. 编译 Windows 常驻客户端（release）
cargo build --release --manifest-path clients/windows/Cargo.toml

# 2. 编译悬浮条（在普通用户 PowerShell 中运行；输出 FreefallBar.Collab.exe）
powershell -ExecutionPolicy Bypass -File dsh/build-bar.ps1
```

### 使用

1. **从桌面图标启动 DSH Custom**（请双击桌面图标启动；不要从带沙箱隔离的工具进程树里启动 DSH，否则其子进程可能因沙箱策略被以退出码 5 终止）。
2. 点击悬浮条上的青色 **「实时」** 按钮（或麦克风图标），首次确认一次共享范围后进入实时聆听。
3. 直接说话即可，无需任何发送键。也可以随时在顶部输入框打字按 Enter——未开启协作时打字会自动进入实时协作会话并把这句话带进去，不会掉进旧版单次 10 轮任务通道。
4. **快捷键**：默认尝试 `Ctrl + Alt + Space`；若被你机器上其他软件占用，自动改用 **`Ctrl + Shift + Space`**（悬停悬浮条左上角图标可看到当前快捷键）。
5. **右键麦克风图标**：选择具体麦克风（`SenseVoice · 麦克风阵列…` 等）、切换 Qwen3-ASR、开启“朗读回复”或进入传统逐句听写。
   - 默认未指定麦克风时会自动探测：跳过打不开的蓝牙免提设备和全零死麦（如未插耳麦的耳机插孔），优先选用真正有信号的设备（如内置麦克风阵列），并在状态栏显示实际使用的麦名。

## 坐标与性能配置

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

## 代码结构与模块职责

| 文件 | 职责 |
| --- | --- |
| `index.js` | DSH 插件入口：HTTP 控制路由、模型配置与凭据、`ownerEnv()` 子进程干净环境、即时动作执行、Brain/Bar/Collab 组装与生命周期清理 |
| `collab.js` | 常驻实时协作控制器：语音 partial/final 与文字混用队列、提前执行与后半句续做、950ms 稳定窗口本机动作、上下文语义分拣路由、安全确认门、临时字幕锚点跟踪与去重 |
| `model.js` | DSH 模型配置、`bridge`（本机网关 SSE 透传 + `ctx.llm` 回退重试）、`transcribe`、`judgeIntent`（带上下文的意图与背景人声分拣） |
| `brain.js` | 本地 Python Freefall brain 进程管理与就绪轮询、stdout/stderr 诊断缓冲、退出与重试 |
| `bar.js` | WPF 悬浮条子进程管理、JSON Lines 消息桥接、干净环境白名单、未处理异常防护（单行处理错误不会打挂 DSH 宿主） |
| `voice.py` | `--continuous` 常驻连续收音：模型只加载一次，120Hz 高通、VAD + 底噪 SNR 门限切句，partial / utterance 流式输出；`--install` 模型安装 |
| `draw-parse.js` | 模型 draw 文本行解析为屏幕叠加层原语、`#N` 元素框缺失保护（不画到 0,0）、中文样式/清除/隐藏标注自然语言解析 |
| `instant.js` | 本地即时动作正则匹配（打开应用/翻页/快捷键/媒体键）、停止/确认/取消词、严格高风险词表、语音纠偏词判断 |
| `Overlay.cs` | 全屏透明点击穿透叠加层（PerMonitorV2 DPI）：`caption` 四方位锚点避让与引线、TTL 自动过期、形状标注、持久安全确认卡、改色保留剩余 TTL 实时重绘 |
| `Bar.cs` / `Bar.xaml` | 悬浮条界面与交互（「实时」按钮、打字 Enter 进实时会话、连续语音进程管理、TTS 时暂停收音、快捷键自动回退） |
| `LiveAction.cs` | 本地白名单动作执行器：按名称查找已安装应用、白名单快捷键、媒体音量键、目标窗口滚动 |
| `clients/core/src/runner.rs` / `session.rs` / `lines.rs` | `--interactive` 常驻会话循环（stdin JSON 指令、stdout `FFSTATE`/`FFOVERLAY` 流）、`draw` 能力透传、交互模式下忽略普通键鼠输入接管中断（只保留双击 Esc 和显式停止） |

## 测试

```bash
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

## 常见问题排查

- **改了 `index.js` / `collab.js` / `model.js` / `instant.js` 后没生效？** 这些文件加载在 DSH 服务端内存里，必须**从托盘右键「退出」DSH Custom 后重新双击桌面图标启动**（点窗口右上角 X 只是最小化到托盘）。只改 `voice.py` 时重开麦克风即可重新拉起语音进程；只改 C# 时替换 EXE 后重启悬浮条进程即可。
- **麦克风说话没反应？** 先看状态栏显示的麦名（`实时聆听中 · …麦名…`）和音量条。若系统默认麦是没插耳机的插孔麦，插件会自动换麦；也可右键麦克风手动指定 `麦克风阵列` 或你正在使用的耳麦。
- **高风险指令没反应？** 它正在等你说明确的“确认执行”（或“取消”）。旁人一句“对”不会触发。
- **为什么悬浮条/后台日志里没看到详细点击坐标？** 插件内存 `output` 只保留尾部摘要，完整模型原文、解析命令与点击坐标在 `runs/` 目录下的 JSONL 会话日志里。
- **不要从 AI 沙箱 shell 拉起 DSH**：沙箱的 Windows Job Object 会让 DSH 拉起的 Python/.NET 子进程随机在启动前以退出码 5 零输出被杀。需要重启 DSH 时由用户在桌面手动启动。
