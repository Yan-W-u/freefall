# DSH Custom 插件与实时协作详细说明

面向使用者和维护者的行为细则。快速上手、构建命令与排错索引见 [`../README.md`](../README.md)。

## 1. 入口与运行模式

DSH 左下角头像上方的 **Freefall** 按钮会呼出顶部悬浮条并展开主对话旁的 Freefall 面板；调节图标打开模型与高级设置。模型默认使用 DSH 设置的默认对话模型，也支持在面板「模型与 API」里配置兼容 OpenAI Chat Completions 的流式自定义接口（HTTPS 或本机 HTTP），密钥存放在 DSH 凭据记录 `dsh-freefall/api`。默认路由要求模型声明支持 `image` 输入。

悬浮条有两种工作状态：

- **实时协作（推荐默认路径）**：点「实时」、点麦克风图标，或在未开启协作时直接在输入框打字按 Enter（会自动携带文字草稿进入实时会话）。确认一次当前模型与共享范围后开启，同一模型与模式下 30 分钟内不再弹确认。会话持续驻留：做完一件事回到“实时聆听”，麦克风保持连续收音，打字和语音在同一会话中混用。
- **面板单次任务（`run`）**：DSH 左侧 Freefall 面板里的传统任务表单仍走单次任务流程，适合一次性后台任务或调试。悬浮条的 Enter 输入已统一走实时会话，不再进入旧的一次性 10 轮客户端。

## 2. 实时会话生命周期

- **启动**：`collab-start` → `collab.start()` 校验 `consent` 与 `destination` → 通过 `ensureBrain` 拉起本地 Python brain（`127.0.0.1:8767`）→ 启动常驻 Windows 客户端 `freefall-windows.exe --interactive --yes` → 收到 `FFSTATE ready` 后进入就绪态。启动尚未就绪的几秒内收到的语音与打字会先进入 `startupQueue`，就绪后合并按顺序下发，不会丢句。
- **执行状态**：`FFSTATE busy` / `TaskUpdated` 更新 `taskBusy`，界面提示“执行中”；完成后回到 `实时聆听`。
- **停止当前步骤**：说「停止 / 停下 / 暂停 / 别做了 / stop」、点停止按钮、双击 Esc、或发 `collab-task-stop`：调用客户端 `interrupt_task()`，仅中断当前执行并释放按键，保留会话与收音。
- **结束会话**：点「实时」（变为「协作中」时）收起、或按 Esc 收起悬浮条、或 `collab-end`：停止收音、退出常驻客户端、关闭本地模型桥接并停止插件拉起的 brain。屏幕上的临时标注保留至其自身 TTL 到期（也可右键麦克风菜单「清除屏幕上的标注与文字」立即清除）。

## 3. 语音链路细节

### 3.1 连续收音与物理降噪（`voice.py --continuous`）

- 常驻 Python 子进程由 `Bar.cs` 按需拉起，模型只加载一次。stdin 命令：空行（默认自动选麦）或设备名开始，`pause`/`stop` 暂停收音但保留模型，`quit` 退出。
- 输出协议：`ready`、`mic-device <名称>`、`level N`（0–10 电平条）、`partial <id> <文本>`、`utterance <id> <文本>`、`mic-stopped`、`error <信息>`。
- **选麦策略**：用户显式指定设备名时优先锁定该设备；未指定（默认）时按“系统默认设备 → 麦克风阵列 → 其他硬件输入”顺序短探测，遇到全零死麦（未插耳麦的耳机口）或打不开的蓝牙免提设备会自动跳过，选中首个有真实信号的麦（或环境底噪最强且非纯零者），并通过 `mic-device` 让状态栏显示当前实际使用的麦。
- **信号处理**：120 Hz 一极高通滤波去低频嗡鸣，全局不做增益放大；VAD 阈值 `0.5`、`min_speech_duration` `0.28s`、`min_silence_duration` `0.55s`；维护非语音窗口 RMS 的指数滑动平均作为底噪，句段解码要求 RMS ≥ max(0.0035, 底噪×2.2)（partial 为 ×2.4），时长 ≥ 0.25s。只有通过物理筛选的句段才做峰值归一化（最多 3 倍）送入 SenseVoice/Qwen 解码。
- **文本层**：只丢弃空文本或纯标点。**不使用任何中文词表屏蔽语气词**；`愣着干啥呢`、`那个帮我把…` 等口语原话原样进入语义分拣层。VAD 停顿切分不会在句与句之间断开麦克风或重载模型。

### 3.2 语义分拣（`model.js` `judgeIntent` + `collab.js` `routeVoiceByMeaning`）

除即时控制指令外的最终语音先经上下文分拣器判断（网关直连优先，约 1 秒，超时上限 4.8 秒）：

- **即时控制（零延迟，不分拣）**：停止词、关麦词、本地样式/清除标注指令、高风险指令、待确认状态下的明确确认/取消、已在 partial 阶段提前启动的句段续尾、本地即时动作（打开应用/翻页等）。
- **背景人声（`toAssistant === false`）**：判为旁人聊天、打电话、电视外放或无上下文的孤立语气音时，**不发送给执行引擎、不进入队列**，仅向悬浮条发送 `notice` 显示“已忽略背景人声（未执行）：…”。
- **对话/催促（`kind !== 'task'` 且 `ready === false`）**：属于用户在对助手提问、闲聊、回答助手问题或催促进度（如“愣着干啥呢”）。将**原封不动的原句**包在 `语音原文：“…”` 中并附对话上下文说明发给主模型：正在忙时以 `forceSteer` 立即响应；闲时作为一轮会话任务处理，提示模型只在必要时用一句简短 `say` 回应、不要对无关屏幕乱点。
- **明确任务（`ready === true`）或分拣超时/异常（`null`）**：把用户**原始文本不做删改**送入 `handleInstruction`。分拣器失败采用 fail-open，绝不静默吞掉用户指令。

partial 阶段的提前意图判断（`runJudge`）同样把 `convoContext()` 传给 `judgeIntent`：只有 `toAssistant !== false` 且 `ready`、置信度 ≥ 0.78、非 `highRisk` 才会提前启动；缺上下文提前判 null 时不依赖激进本地规则提前动复杂任务（原有 `localClauseReady` 兜底逻辑保留在 `runJudge`）。

## 4. 本机极速动作稳定窗口与防重

`partial` 命中 `matchInstantAction` 时不会立即执行，而是进入 **950ms 稳定窗口**：

- 任何 partial 文本变化都会清掉原定时器重新计时；定时器回调还会核对当前 `u.text` 是否与排定时快照一致。识别结果持续跳动变化时绝不执行本地动作。
- 稳定窗口内未变化则本机直接执行（`LiveAction` 打开应用/翻页/快捷键/媒体键），不走模型。最终句到达时若该动作已完成（`u.localDone`）则只提示完成结果，不重复执行；若语音包含后续从句（“打开微信然后…”），已完成第一步会写入提示告知模型不要重复。
- 语音与文字同时进入时，`u.ended` 后不再接受同一识别段 ID 的迟到 partial；每次暂停再恢复收音清空段映射，避免跨会话 ID 碰撞。

## 5. 文字语音混用、纠偏与接管保护

- **常驻客户端协议**：Rust `--interactive` 通过 stdin 收 JSON `{type:"text",text}`、`{type:"stop"}`、`{type:"quit"}`；stdout 实时输出 `FFSTATE`、`FFRESULT`、`FFOVERLAY`、`say:`。客户端声明 `draw` 能力后把模型 `draw` 行转成 `FFOVERLAY` JSON 事件并跳过真实输入注入。
- **队列与纠偏**：普通后续任务在当前步骤完成后按序续做；打字输入命中 `CORRECTION` 或语音命中 `isSteerCommand`（去空白后 ≥4 字、句首为否定/改换动作词且排除“不是吧”等日常语气）时，会立即打断当前步骤并把“最新纠正”交给同一会话模型继续。开启 `collab` 的会话不因为普通打字或鼠标移动触发低层键鼠接管中断，只有双击 Esc 或显式停止会停。
- **为什么打字 Enter 不直接运行旧版 `run`**：旧版 `run` 每次新起客户端会话、10 轮即停且没有持续上下文。悬浮条 `Submit()` 在未开协作时会缓存 `pendingCollabDraft` 并启动实时协作，在 `collab-started` 回传后自动以 `collab-typed` 发送该草稿。

## 6. Skydive 式临时字幕与画屏（`Overlay.cs` / `draw-parse.js`）

- **坐标转换**：`wireToOverlay` 使用客户端传来的 `region`、`frame`（以及元素 `rect`）把帧坐标映射到物理屏幕像素。元素引用（`#N`）在 `rect` 缺失时直接返回 `null`，绝不画在左上角 `(0,0)`。
- **文字回复统一为临时字幕**：`collab.js` 的 `replyToUser` 只发送一条 `op:'caption', id:'caption-main'` 的字幕消息，`Bar.cs` 收到 `reply` 时只更新悬浮条文字与可选 TTS，不再额外画右上角固定卡片。模型输出的 `answer` 和 `card` 也转换为 `caption`。
- **跟随位置**：`collab.js` 持续记录最近 12 秒内 `point`、`arrow`、`box`、`ellipse`、`step`、`label` 的目标坐标（`lastAnchor`）。字幕有锚点时优先放在目标右侧，其次下方、左侧、上方（打分避让：不遮挡目标框及内部文字、不压悬浮条、不越出屏幕边缘），并画一条 2px 引线连到目标最近边缘。无锚点时放在底部居中字幕带（距底约 136px）。
- **自动消失与替换**：字幕 TTL 按字数在 4.8–12 秒之间计算（默认 `caption` 8 秒），到期由 500ms 定时器自动移除。字幕默认共用 `caption-main` ID，新字幕替换旧字幕；3 秒内完全相同的重复文本会被去重，不会重复画屏或重复朗读。
- **标注寿命**：`point`、`box`、`ellipse`、`arrow`、`step`、`label` 等默认 9 秒自动消失。模型主动用 `keep` 指定的或安全确认卡（`risky-prompt`）保持常驻。修改样式（`op:'style'`）时保留每条标注剩余 TTL，不再把临时标注改成永久。

## 7. 安全与隐私

- **高风险确认门**：控制模式下 `isHighRisk` 命中的删除、发送、付款、转账、密码等指令只生成一张居中的常驻确认卡，不执行。`isConfirmWord` 严格限定为 `确认 / 确认执行 / 确定执行 / 确认操作 / 确认继续执行 / 执行吧`。待确认期间收到“对”“可以”“嗯”等含糊词既不确认也不当成新任务，只提示需要明确指令；`isCancelWord` 或用户新下的其他明确任务按原逻辑处理。
- **叠加层隔离**：`Overlay.cs` 开启 `WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW`（鼠标点击穿透、不出现在任务栏），并对模型截图设置 `WDA_EXCLUDEFROMCAPTURE`（演示截屏环境变量 `FREEFALL_OVERLAY_CAPTURE_SHOT=1` 除外），用户看得到但模型截图里看不到。
- **子进程最小环境**：`ownerEnv()` 与 `bar.js` 只向 Python、Rust 客户端和 WPF 悬浮条传递白名单 Windows 环境变量并过滤非绝对路径的 PATH 项（规避 `ELECTRON_RUN_AS_NODE`、`NODE_OPTIONS`、外部 `PYTHONPATH` 等宿主环境污染）。
- **宿主稳定性**：`bar.js` 的 `readline` 行处理把所有 JSON 解析放在独立 try 中，`catch` 外不引用块内局部变量，且 `catch` 自身再包 try——任何协作指令或语音回调异常只会变成悬浮条提示，绝不会以未处理 Promise 拒绝的形式导致 DSH 宿主进程退出（有 `bar.test.mjs` 回归测试覆盖）。

## 8. 构建与调试补充

- 悬浮条二进制名：`FreefallBar.Collab.exe`（`build-bar.ps1` 默认输出；编译源为 `Bar.cs`、`LiveAction.cs`、`Overlay.cs`，引用 `System.Speech.dll` 用于可选朗读）。该二进制被 `.gitignore` 忽略，不提交到仓库。
- 调试模式：`FreefallBar.Collab.exe --overlay-demo` 可独立显示一组示例叠加层（15 秒后自动关闭），配合环境变量 `FREEFALL_OVERLAY_CAPTURE_SHOT=1` 可在本机截图中检查叠加层渲染效果（正常模式叠加层对截图隐藏）。
- 运行日志：JSONL 会话日志位于仓库 `runs/` 目录（被 `.gitignore` 忽略）。悬浮条启动失败诊断写入 `dsh/bar-launch.log`（被 `*.log` 忽略）。
