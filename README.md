<div align="center">
  <img src="assets/live-collab-logo.png" alt="Freefall Live · 实时语音协作" width="840">
  <br><br>
  <a href="https://github.com/Yan-W-u/freefall"><img src="https://img.shields.io/badge/repo-Yan--W--u%2Ffreefall-2563EB?logo=github" alt="repo"></a>
  <a href="https://github.com/Yan-W-u/freefall/releases/latest"><img src="https://img.shields.io/github/v/release/Yan-W-u/freefall?label=release&color=0EA5E9" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?logo=windows" alt="Windows 10/11">
  <img src="https://img.shields.io/badge/host-DSH%20Custom-0F172A" alt="DSH Custom">
  <a href="https://github.com/Yan-W-u/freefall/issues"><img src="https://img.shields.io/badge/issues-welcome-22D3EE" alt="Issues welcome"></a>
</div>

<br>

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
- **智能选麦**：自动跳过全零的死麦（如没插耳麦的耳机插孔）和驱动报错的蓝牙免提设备，优先用真正有信号的麦克风，并在悬浮条上显示当前用的是哪个麦。

### 3. 同一上下文里的语音 + 打字持续会话
- 给 Rust 客户端新增了 `--interactive` 常驻模式（`clients/core/src/runner.rs`）：做完一件任务**不退出进程**，回到聆听状态等待下一句，保留同一模型上下文。
- 任务运行时可以继续说话或打字补充；明确的纠正指令（“改成……”“不要……”）会立即打断当前步骤纠偏，普通闲聊不会误打断正在执行的任务。
- 说“停止”或点停止键只停当前任务，会话和麦克风继续保持；在悬浮条打字按 Enter 会自动进入实时会话，不会掉进旧版 10 轮上限的单次任务通道。
- 放宽了交互模式的输入接管判定：你在悬浮条打字、移动鼠标不再被底层键鼠钩子误判成“用户抢回控制权”而中断任务。

### 4. Skydive 式“跟随位置的临时字幕”与屏幕画屏
原版 Windows Rust 客户端明确标注未实现画屏（`TODO(draw)`），我们补齐了这条链路：
- **客户端 `draw` 能力与画线透传**：brain 下发的圈、方框、箭头、步骤编号、自由画笔和文本指令转发给悬浮条渲染。
- **全屏透明叠加层（`dsh/Overlay.cs`）**：鼠标点击穿透（不挡你点软件），通过 `SetWindowDisplayAffinity` 对模型截图隐藏（模型看不到自己的涂鸦，不会把字幕当屏幕内容去读）。
- **位置跟着目标走**：说明文字自动出现在刚圈/指的**目标旁边**，从右、下、左、上四个方向挑一个不遮挡按钮、不越出屏幕的位置，并画小引线连到目标边缘；纯问答则出现在**屏幕底部字幕带**。不再固定在左上角或右上角弹大卡片。
- **临时出现、自动消失**：字幕按字数约 5–11 秒自动消失，形状标注约 9 秒消失，新字幕替换旧字幕而不堆叠。
- **一句话改样式**：直接说“把文字改成黄色，背景改成深蓝色”“字体大一点”“清除标注”，本地即时重绘当前字幕并保留剩余消失时间。

### 5. 模型桥接修复与实测坐标/速度调优
- **修掉“对话模型没有返回文字”**：原因有二——一是 `ctx.llm.stream` 桥接偶发空正文或把 600 token 预算全花在模型思考上导致正文被截断；二是桥接层吞掉了网关通道的真实输出。现在优先走 **DSH 本地 OpenAI 兼容网关直连透传**，拿到首块真实文字再下发，空流自动回退并放宽预算重试。
- **坐标与清晰度基准测试**：用带已知坐标的密集小按钮界面实测后，将坐标空间从像素改为 `norm1000`（0–1000 网格，模型手写小按钮命中率从 0–1/3 提升到 3/3、误差约 2–6px），`max_tokens` 上限提到 2048，截图 JPEG 质量从 0.7 提到 0.88，动作后无变化等待上限从 1.5s 降到 0.9s。
- **高风险安全锁**：删除、付款转账、发送消息等指令必须明确说“确认执行”（或“确认/确定执行/执行吧”）才会继续，**旁人一句“对”“可以”“嗯”既不能确认、也不会被当成新任务执行**。指导模式只画屏不动键鼠。

### 6. 目前验证到什么程度（诚实说明）
- **已通过自动化验证**：Rust 客户端核心与协议测试、Node 单元测试（分拣、防误确认、字幕、桥接回退）、Python 切句与物理降噪测试、真 brain + 模拟屏幕常驻客户端的端到端测试（E2E）全部通过。
- **已通过真机模型验证**：在本机真实屏幕上跑通过模型看屏画标注 + 文字回复、多轮同会话追问、改色即时生效。
- **仍在真实用户体验中打磨**：真人长时间自由说话的误触率、复杂软件里的小按钮定位精度、多屏缩放适配，还没达到开箱即用的成熟商业产品水平——这正是下面需要社区一起做的部分。

---

## 二、还需要变什么（已知短板与下一步方向）

我们不把半成品包装成完成品。以下是目前最清楚、最值得投入的短板：

| 短板 | 具体表现与原因 | 需要的改变 |
| --- | --- | --- |
| **1. 纯视觉像素定位还不够稳** | 用户实测让模型在 DSH 里点“新建对话”，落到了按钮**左侧的相邻小图标**上；遇到自绘 UI 或密集图标容易算错坐标。`ax` 可访问性控件表在实时会话中未开启，`point #N` 拿不到控件矩形。 | 接入 **Windows UI Automation（UIA）控件树**：能拿到控件框的优先按控件矩形点击和画圈，拿不到的才退回视觉坐标。→ [Issue #1](https://github.com/Yan-W-u/freefall/issues/1) |
| **2. 端到端响应仍偏慢（约 3 秒级）** | 普通复杂指令要经过“VAD 判停 ~0.55s → 语义分拣 ~1s → 主模型看图首 token ~1.5–2s”的串行往返。 | 分拣与大脑预热/截图**并行化**，低风险短句减少一次独立分拣往返，探索本地小分类器与流式预执行。→ [Issue #3](https://github.com/Yan-W-u/freefall/issues/3) |
| **3. 分不清“说话的人是谁”** | 语义分拣能过滤话题无关的闲聊，但如果旁人也在旁边喊一句“打开微信”这种和电脑相关的指令，模型仅凭语义分不清是不是本人在说。 | 引入**本地声纹识别（Speaker Embedding）**，声纹不符的声音默认不进入执行队列。→ [Issue #2](https://github.com/Yan-W-u/freefall/issues/2) |
| **4. 多显示器与异 DPI 未系统校准** | 单屏 2560×1600（1.5x 缩放）验证过；多屏异缩放、副屏在负坐标时的叠加层缩放和点击位置未验证。 | 校准多屏坐标映射与 PerMonitorV2 DPI，覆盖副屏场景测试。→ [Issue #5](https://github.com/Yan-W-u/freefall/issues/5) |
| **5. 安装门槛高、配置耦合本机** | 目前依赖特定目录布局、Python `.venv` 路径、DSH profile 手动软链接，且默认模型写死了本机通道名 `meiya-experience/deepseek-v4.1-flash-1214`。 | 提供一键安装脚本，模型路由自动读取 DSH 默认视觉模型或让用户选择，不写死供应商名。→ [Issue #4](https://github.com/Yan-W-u/freefall/issues/4) |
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

## 四、快速开始与文档

### 方式 A：直接下载预编译版本（推荐）
前往 **[GitHub Releases](https://github.com/Yan-W-u/freefall/releases/latest)** 下载：
- **`freefall-live-windows-x64-0.3.0-dsh.4.zip`**：一体化包（含 `dsh/` 插件、已编译的 `bin/freefall-windows.exe`、`bin/FreefallBar.Collab.exe` 与文档）。
- **`dsh-freefall-adapter-0.3.0-dsh.4.zip`**：单独的 DSH Custom 插件包（已内置编译好的 `FreefallBar.Collab.exe`）。
- **`freefall-windows-x64.exe`** / **`FreefallBar.Collab.exe`**：单独的 Windows 可执行文件（附 `SHA256SUMS.txt` 校验）。

### 方式 B：从源码构建

#### 环境要求
- Windows 10 / 11，已安装 **DSH Custom** 桌面版
- Rust 工具链（`cargo`）、Python 3.11+（依赖 `sherpa_onnx`、`sounddevice`、`numpy`）、.NET Framework 4.x 或 .NET SDK
- SenseVoice 模型与 Silero VAD（放入 `.venv/sensevoice/`），以及一个支持图片输入的视觉模型

### 构建
```powershell
# 1. 编译 Windows 常驻客户端（输出 clients/target/release/freefall-windows.exe）
cargo build --release --manifest-path clients/windows/Cargo.toml

# 2. 编译 WPF 悬浮条 FreefallBar.Collab.exe
powershell -ExecutionPolicy Bypass -File dsh/build-bar.ps1
```

### 运行要点
- 在 DSH Custom profile 的 `package.json` 中用软链接加载 `dsh/`（`"dsh-freefall-adapter": "link:<你的仓库路径>/dsh"`），并在 `dsh.profile.bundles` 中声明该包名。
- **从桌面图标双击启动 DSH Custom**，点悬浮条上的「实时」按钮（首次确认一次屏幕共享范围）后直接说话。
- **快捷键**：优先注册 `Ctrl + Alt + Space`；若被其他软件占用，自动回退到 **`Ctrl + Shift + Space`**。

📖 完整安装、右键菜单、参数表与 FAQ 见 **[`dsh/README.md`](dsh/README.md)**；实现细节与协议说明见 **[`dsh/docs/DETAIL.md`](dsh/docs/DETAIL.md)**。

### 目录结构
```text
dsh/        DSH Custom 插件、实时语音与协作控制器、WPF 悬浮条与全屏叠加层、模型桥接
clients/    Rust 跨平台电脑操作客户端（本分支扩展了 core 常驻会话与 windows 画屏透传）
src/        Freefall Python 服务端与规划大脑（brain / server / providers）
protocol/   brain 与客户端之间的线协议定义
tests/      Python 服务端与协议测试
```

---

## 致谢与许可证

- 本仓库基于 **[Freefall](https://github.com/walidboulanouar/freefall)**（MIT License）二次开发，感谢原作者提供屏幕操作客户端、协议与 Python 大脑底座。
- 交互理念对标 **OpenAI Skydive**，本项目为独立开源实现，与 OpenAI 无官方关联。
- 本地语音识别使用 **SenseVoice** / **Qwen3-ASR**（经 `sherpa-onnx` 推理），静音检测使用 **Silero VAD**。
- 本项目遵循仓库根目录 [LICENSE](LICENSE)（MIT License）。欢迎 Star、提 Issue 和 PR。
