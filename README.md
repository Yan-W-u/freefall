<div align="center">
  <img src="assets/live-header.svg" alt="Freefall Live · 实时语音协作" width="840">
  <br><br>
  <a href="https://github.com/Yan-W-u/freefall/releases/latest"><img src="https://img.shields.io/github/v/release/Yan-W-u/freefall?label=release&color=0EA5E9" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?logo=windows" alt="Windows 10/11">
</div>

## 下载（Windows x64）

- **[下载 Windows x64 一体包](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/freefall-live-windows-x64-0.3.0-dsh.5.zip)**（`freefall-live-windows-x64-0.3.0-dsh.5.zip`）
- **[下载 DSH Custom 插件包](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/dsh-freefall-adapter-0.3.0-dsh.5.zip)**（`dsh-freefall-adapter-0.3.0-dsh.5.zip`）
- [查看发布页](https://github.com/Yan-W-u/freefall/releases/tag/dsh-v0.3.0-dsh.5) · [安装指南](dsh/README.md#install) · [下载校验文件](https://github.com/Yan-W-u/freefall/releases/download/dsh-v0.3.0-dsh.5/SHA256SUMS.txt)（`SHA256SUMS.txt`）

> 发布包**不是独立安装器**：已含声波星芒图标和新版悬浮条，空闲宽 448、实时会话宽 486，预编译即可使用，免编译；包内也会包含根 README 现有的横幅。发布包不含 Python 后端和模型，仍需按安装步骤从源码安装后端、配置运行环境和 DSH Custom，并准备支持图片输入的视觉模型。一体包内含 `freefall-live/bin/freefall-windows.exe`、`freefall-live/dsh/FreefallBar.Collab.exe` 和同版 `Bar.xaml`，无需重新编译即可使用新界面。

## 操作速查

| 想做什么 | 怎么操作 |
| --- | --- |
| 只打开悬浮条 | 点 DSH 左侧 **Freefall** 入口。 |
| 快捷键呼出、收起 | `Ctrl + Alt + Space`；被占用时自动回退到 `Ctrl + Shift + Space`。快捷键呼出默认会请求实时协作；实时协作中收起会暂停麦克风并结束会话。 |
| 选择控制或指导 | 默认是控制模式，可点模式按钮切换到指导。指导只画屏标注、不动键鼠；实时中切换模式会结束当前会话，需要重新点「实时」。 |
| 开始实时语音协作 | 点「实时」，首次按卡片确认模型与全屏共享范围，随后直接说话，不用按住说话或点发送。开启后按钮显示「协作中」。 |
| 用键盘输入 | 在输入框打字按 `Enter`。未开启协作时会进入持续会话并带上这句话；已在协作中则发给当前会话。 |
| 停止当前任务 | 任务运行中点「■ 停止」或说“停止”。只停当前任务，协作会话保留，可继续说话或打字。 |
| 结束实时会话 | 点「协作中」。这会结束整个实时协作会话，和只停当前任务不同。 |
| 暂停、继续或更换麦克风 | 实时聆听时，悬停麦克风可看当前麦名；点麦克风暂停，再点一次继续，会话保留，可打字。右键麦克风选择录音设备。 |
| 高风险操作 | 控制模式下，删除、发送、付款等指令会先暂不执行并进入二次确认。明确说“确认执行”等确认词才继续，说“取消”放弃；含糊应答不算确认。 |

**模型选择：** 实时协作默认跟随 DSH 当前选择的模型，也可使用自定义模型，不是硬编码的通道名。

## 安装摘要

完整的可复制 PowerShell、两种二进制方案和 DSH Custom 配置见 **[安装指南](dsh/README.md#install)**。

1. 准备 Windows x64、DSH Custom 桌面版和 Python 3.11；需要自行编译时再准备 Rust 工具链与 .NET Framework 4.x。视觉模型可用 DSH 当前选择，也可配置自定义模型。
2. 下载本仓库 `main` 源码，在仓库根创建 `.venv`，执行 `.\.venv\Scripts\python.exe -m pip install -e . sherpa-onnx sounddevice numpy`。
3. 把 `model.int8.onnx`、`tokens.txt`、`silero_vad.onnx` 放入 `.venv/sensevoice/`。
4. 二选一取得二进制：**预编译方案**把一体包里的 `bin/freefall-windows.exe` 复制到 `clients/target/release/`，把 `dsh/FreefallBar.Collab.exe` 和发布包同版 `Bar.xaml` 复制到 `dsh/`；发布包已含声波星芒图标和新版悬浮条，空闲宽 448、实时会话宽 486，预编译即可使用，免编译。下载脚本会先按 `SHA256SUMS.txt` 核验再解压。**源码方案**执行 `cargo build --release --locked --manifest-path clients/Cargo.toml -p freefall-windows --bin freefall-windows` 和 `powershell -ExecutionPolicy Bypass -File dsh/build-bar.ps1`，使用 `main` 源码配套的 XAML 同样得到新版声波星芒界面。两种方案都仍需按第 2、3 步从源码安装后端并准备模型。
5. 在 DSH Custom profile 中配置依赖 `link:实际目录/dsh`、`bundles` 和 `node_modules` 目录链接，把 `dsh/cordis.patch.yml` 中的旧仓库路径全部替换为实际仓库路径，然后重启 DSH Custom。完整脚本会先检查目标并备份配置到 `$env:TEMP`。

---

## 我们在做什么

**Freefall Live** 是一个基于开源电脑操作智能体 Freefall 二次开发的 **Windows 实时语音协作助手**，宿主是 DSH Custom（DeepSeek Harness）桌面版。

我们想实现的交互对标 **OpenAI Skydive**：像坐在旁边跟你一起用电脑的人一样——你直接说话，它一边听一边做；说到一半意思够清楚了就先动手，没说完的后半句自动接着做；你可以随时补话、打断、或者在对话框里打字补充，全程**不需要按住说话、不需要点“发送”键**。它还会用屏幕上的临时文字、圆圈和箭头告诉你该点哪里，而不是塞给你一长段聊天记录。

> 底层“看屏幕 → 规划 → 点鼠标键盘 → 安全门禁”的大脑复用了 Freefall 的 Rust 客户端与 Python brain；本仓库的核心工作是**围绕 DSH Custom 把“实时语音 + 持续会话 + 屏幕叠加层”这一整套体验真正做出来**。

---

## 一、我们创造了什么

相比原版 Freefall 的“按住说话 → 松手转写 → 确认任务 → 跑完退出”单次任务模式，下面这些模块是**在本分支里新造或重写的**（主要位于 `dsh/` 与 `clients/`）：

### 1. 持续收音与“免发送”自动执行
- **常驻本地语音识别**：`dsh/voice.py --continuous` 让 SenseVoice（可选 Qwen3-ASR）模型只加载一次、持续监听，句中约 0.4 秒出 partial、停顿约 0.55 秒出整句，句与句之间麦克风不断开。
- **说到一半先动手**：意图成熟度模型判断当前片段已经明确、低风险且置信度 ≥ 0.78 时提前启动任务；说完后的后半句作为续做自动排入队列，提示模型不要重复已完成的步骤。
- **本机极速动作层**：打开已安装软件、翻页、返回、切窗口、切标签、调音量等简单指令，在**识别文本稳定不变 950ms** 后直接本机执行，不走大模型、不消耗 token；文本还在乱跳时不抢跑。

### 2. 不靠“屏蔽词表”的降噪与旁人语音过滤
我们踩过坑：早期用中文词表过滤“嗯 / 那个 / 这个”，结果把用户说的“愣着干啥呢”里的词也吞了。现在的分工是：
- **物理层只管声音噪音**：120Hz 高通滤波 + Silero VAD（阈值 0.5、最短语音 0.28s）+ 自适应底噪信噪比门限，滤掉风扇低频声、键盘鼠标敲击、咳嗽；仅对通过的人声句段做音量归一化，不放大环境噪音。
- **语义层交给模型结合上下文判断**：分拣器（`judgeIntent`）同时读取**当前对话上下文**和这句原话——旁边人闲聊、打电话、电视外放不会发给执行引擎，只在悬浮条提示“已忽略背景人声”；而“愣着干啥呢”“那个帮我……”这类口语**一字不删**保留。分拣器超时或报错默认放行原文（fail-open）。
- **智能选麦**：自动跳过全零的死麦（如没插耳麦的耳机插孔）和驱动报错的蓝牙免提设备，优先用真正有信号的麦克风。实时聆听时，当前麦名显示在麦克风的悬停提示里；点麦克风可暂停或继续，右键可选择其他录音设备。

### 3. 同一上下文里的语音 + 打字持续会话
- 给 Rust 客户端新增了 `--interactive` 常驻模式（`clients/core/src/runner.rs`）：做完一件任务**不退出进程**，回到聆听状态等待下一句，保留同一模型上下文。
- 任务运行时可以继续说话或打字补充；明确的纠正指令（“改成……”“不要……”）会立即打断当前步骤纠偏，普通闲聊不会误打断正在执行的任务。
- 说“停止”或点「■ 停止」只停当前任务，会话保留；点「协作中」则结束整个实时会话。实时聆听中可继续说话，也可在悬浮条打字按 `Enter` 补充；未开启协作时打字按 `Enter` 会进入持续会话并带上这句话，不会掉进旧版 10 轮上限的单次任务通道。
- 放宽了交互模式的输入接管判定：你在悬浮条打字、移动鼠标不再被底层键鼠钩子误判成“用户抢回控制权”而中断任务。

### 4. Skydive 式“跟随位置的临时字幕”与屏幕画屏
原版 Windows Rust 客户端明确标注未实现画屏（`TODO(draw)`），我们补齐了这条链路：
- **客户端 `draw` 能力与画线透传**：brain 下发的圈、方框、箭头、步骤编号、自由画笔和文本指令转发给悬浮条渲染。
- **全屏透明叠加层（`dsh/Overlay.cs`）**：鼠标点击穿透（不挡你点软件），通过 `SetWindowDisplayAffinity` 对模型截图隐藏（模型看不到自己的涂鸦，不会把字幕当屏幕内容去读）。
- **位置跟着目标走**：说明文字自动出现在刚圈/指的**目标旁边**，从右、下、左、上四个方向挑一个不遮挡按钮、不越出屏幕的位置，并画小引线连到目标边缘；纯问答则出现在**屏幕底部字幕带**。不再固定在左上角或右上角弹大卡片。
- **临时出现、自动消失**：字幕按字数约 5–11 秒自动消失，形状标注约 9 秒消失，新字幕替换旧字幕而不堆叠。
- **一句话改样式**：直接说“把文字改成黄色，背景改成深蓝色”“字体大一点”“清除标注”，本地即时重绘当前字幕并保留剩余消失时间。

### 5. 模型桥接修复与实测坐标/速度调优
- **模型选择跟随 DSH**：实时协作默认跟随 DSH 当前选择的模型，也可使用自定义模型，不写死具体通道名或供应商。
- **修掉“对话模型没有返回文字”**：原因有二——一是 `ctx.llm.stream` 桥接偶发空正文或把 600 token 预算全花在模型思考上导致正文被截断；二是桥接层吞掉了网关通道的真实输出。现在优先走 **DSH 本地 OpenAI 兼容网关直连透传**，拿到首块真实文字再下发，空流自动回退并放宽预算重试。
- **坐标与清晰度基准测试**：用带已知坐标的密集小按钮界面实测后，将坐标空间从像素改为 `norm1000`（0–1000 网格，模型手写小按钮命中率从 0–1/3 提升到 3/3、误差约 2–6px），`max_tokens` 上限提到 2048，截图 JPEG 质量从 0.7 提到 0.88，动作后无变化等待上限从 1.5s 降到 0.9s。
- **高风险安全锁**：控制模式下，删除、付款转账、发送消息等指令会先暂缓执行并弹出确认卡，必须明确说出确认词（如“确认执行”）才继续，说“取消”则放弃；**旁人一句“对”“可以”“嗯”不算确认，也不会被当成新任务执行**。指导模式只画屏不动键鼠。

### 6. 目前验证到什么程度（诚实说明）
- **已通过自动化验证**：Rust 客户端核心与协议测试、Node 单元测试（分拣、防误确认、字幕、桥接回退）、Python 切句与物理降噪测试、真 brain + 模拟屏幕常驻客户端的端到端测试（E2E）全部通过。
- **已通过真机模型验证**：在本机真实屏幕上跑通过模型看屏画标注 + 文字回复、多轮同会话追问、改色即时生效。
- **仍在真实用户体验中打磨**：真人长时间自由说话的误触率、复杂软件里的小按钮定位精度、多屏缩放适配，还没达到开箱即用的成熟商业产品水平——这正是下面需要社区一起做的部分。

### 目录结构

```text
dsh/        DSH Custom 插件、实时语音与协作控制器、WPF 悬浮条与全屏叠加层、模型桥接
clients/    Rust 跨平台电脑操作客户端（本分支扩展了 core 常驻会话与 windows 画屏透传）
src/        Freefall Python 服务端与规划大脑（brain / server / providers）
protocol/   brain 与客户端之间的线协议定义
tests/      Python 服务端与协议测试
```

---

## 二、还需要变什么（已知短板与下一步方向）

我们不把半成品包装成完成品。以下是目前最清楚、最值得投入的短板：

| 短板 | 具体表现与原因 | 需要的改变 |
| --- | --- | --- |
| **1. 纯视觉像素定位还不够稳** | 用户实测让模型在 DSH 里点“新建对话”，落到了按钮**左侧的相邻小图标**上；遇到自绘 UI 或密集图标容易算错坐标。`ax` 可访问性控件表在实时会话中未开启，`point #N` 拿不到控件矩形。 | 接入 **Windows UI Automation（UIA）控件树**：能拿到控件框的优先按控件矩形点击和画圈，拿不到的才退回视觉坐标。→ [Issue #1](https://github.com/Yan-W-u/freefall/issues/1) |
| **2. 端到端响应仍偏慢（约 3 秒级）** | 普通复杂指令要经过“VAD 判停 ~0.55s → 语义分拣 ~1s → 主模型看图首 token ~1.5–2s”的串行往返。 | 分拣与大脑预热/截图**并行化**，低风险短句减少一次独立分拣往返，探索本地小分类器与流式预执行。→ [Issue #3](https://github.com/Yan-W-u/freefall/issues/3) |
| **3. 分不清“说话的人是谁”** | 语义分拣能过滤话题无关的闲聊，但如果旁人也在旁边喊一句“打开微信”这种和电脑相关的指令，模型仅凭语义分不清是不是本人在说。 | 引入**本地声纹识别（Speaker Embedding）**，声纹不符的声音默认不进入执行队列。→ [Issue #2](https://github.com/Yan-W-u/freefall/issues/2) |
| **4. 多显示器与异 DPI 未系统校准** | 单屏 2560×1600（1.5x 缩放）验证过；多屏异缩放、副屏在负坐标时的叠加层缩放和点击位置未验证。 | 校准多屏坐标映射与 PerMonitorV2 DPI，覆盖副屏场景测试。→ [Issue #5](https://github.com/Yan-W-u/freefall/issues/5) |
| **5. 安装门槛高、配置耦合本机** | 仍需按仓库目录准备 Python `.venv`、模型和二进制，并手动配置 DSH Custom profile 的依赖链接、`node_modules` 目录链接以及 `cordis.patch.yml` 中的路径。默认模型已跟随 DSH 当前选择，也可用自定义模型，不写死具体通道名。 | 简化安装和路径配置，减少对固定目录布局与手动链接的依赖，同时保留 DSH 当前模型与自定义模型两种选择。→ [Issue #4](https://github.com/Yan-W-u/freefall/issues/4) |
| **6. 平台与场景覆盖单一** | 实时语音协作目前只在 Windows + DSH Custom 上打通，macOS/Linux 客户端未接入这套持续交互协议。 | 先把 Windows 体验做扎实；协议与交互层设计尽量保持跨平台可复用，欢迎各平台维护者参与适配。 |

---

## 三、希望社区帮我们做什么

如果你在使用中遇到误点、误听、延迟高，或者擅长 Rust / Windows UIA / 语音处理 / 模型评测，我们都非常需要你的帮助：

### 1. 直接认领这 5 个已建好的任务
每个任务都写明了背景、涉及代码路径和验收标准，可直接点进详情：
- [Issue #1 · 接入 Windows UIA 控件树，解决误点相邻图标](https://github.com/Yan-W-u/freefall/issues/1)（`help wanted`）
- [Issue #2 · 基于声纹识别的说话人过滤](https://github.com/Yan-W-u/freefall/issues/2)（`help wanted`）
- [Issue #3 · 端到端语音响应提速到 2 秒内](https://github.com/Yan-W-u/freefall/issues/3)（`help wanted`）
- [Issue #4 · Windows 一键安装脚本与模型路由自动发现](https://github.com/Yan-W-u/freefall/issues/4)（`help wanted` / `good first issue`）
- [Issue #5 · 多显示器与混合 DPI 缩放校准](https://github.com/Yan-W-u/freefall/issues/5)（`help wanted`）

### 2. 帮我们做真实世界的测试与反馈
- **报 bug 时带上坐标日志**：本分支已开启本地 JSONL 会话日志（`runs/` 目录，记录模型看到的帧尺寸、原始输出和解析出的点击坐标）。提 issue 时附上日志片段、目标按钮位置和你的屏幕缩放比例（如 125% / 150%），比只说一句“点歪了”有用十倍。
- **测特定软件场景**：尤其是 Electron 应用、设计软件（Photoshop、Figma）、IDE、终端、中文小字号管理软件。
- **分享演示与复现步骤**：在 [Discussions](https://github.com/Yan-W-u/freefall/discussions) 贴出好用的提示词、翻车现场或改进想法。

### 3. 怎么提交代码（PR 流程）
1. Fork `Yan-W-u/freefall`，新建功能分支，提 PR 到 **`main`** 分支。
2. 遵循 [CONTRIBUTING.md](CONTRIBUTING.md)：**测试离线跑、不动真实键鼠、不引厂商 SDK、不加遥测、密钥绝不进代码**。
3. 提交前至少跑过这三组快速测试：
   ```bash
   # Rust 客户端逻辑测试（含常驻会话与画线）
   cargo test -p freefall-client-core --lib --manifest-path clients/Cargo.toml
   # Node 协作控制与模型桥接测试
   node dsh/collab.test.mjs && node dsh/model.test.mjs
   # Python 连续切句与降噪测试
   python dsh/test_voice_continuous.py
   ```
4. 涉及定位精度或速度的 PR，请附上**实测对比数据或录屏**（改前 vs 改后），方便快速评审合并。

---

## 致谢与许可证

- 本仓库基于 **[Freefall](https://github.com/walidboulanouar/freefall)**（MIT License）二次开发，感谢原作者提供屏幕操作客户端、协议与 Python 大脑底座。
- 交互理念对标 **OpenAI Skydive**，本项目为独立开源实现，与 OpenAI 无官方关联。
- 本地语音识别使用 **SenseVoice** / **Qwen3-ASR**（经 `sherpa-onnx` 推理），静音检测使用 **Silero VAD**。
- 本项目遵循仓库根目录 [LICENSE](LICENSE)（MIT License）。欢迎 Star、提 Issue 和 PR。
