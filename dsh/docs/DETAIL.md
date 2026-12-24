# Freefall · DSH Custom

点击 DSH 左下角头像上方的 Freefall，顶部会直接弹出输入框，原对话保持不变。再点一次收起，任务运行时点此入口停止。旁边的调节图标打开设置，点击高级操作可限定应用和开启对话控制。默认使用 DSH 设置中的默认对话模型，任务启动时固定本次模型。使用支持图片输入的模型。模型与 API 中可填写兼容 OpenAI Chat Completions 的流式接口、模型 ID 和密钥。支持 HTTPS 和本机 HTTP。密钥存入 DSH 凭据记录 dsh-freefall/api，切回默认时删除。

## 运行

- 检查本地连接只验证 Windows 客户端与 Python 服务的握手，不截屏，不验证云端额度。
- 输入任务后点击运行任务，确认共享范围和接收方。默认仅指导，最多 120 秒。仅指导不发送输入。后台操作需要指定进程名。直接控制会操作真实键鼠，需逐次确认。高风险操作遇到额外确认会被拒绝。
- 开启对话控制后切回对话，要求使用 Freefall 工具。会话最多 5 分钟，一项任务完成后退出。可在面板停止或连按两次 Esc。未开启会话时，工具不会自行退回独立截屏。
- 未限定应用时共享全屏。模拟、指导也会使用截图。默认接口经 DSH 本机附件库保存截图。对话中主动调用观察工具时，截图也会进入对话上下文。避免在敏感窗口上运行。
- DSH 运行时，按 Ctrl + Alt + Space 呼出顶部悬浮条，拖动左侧图标可移动。也可以用左下角的 Freefall 按钮。点麦克风用 Windows 中文识别听写一句话，按 Enter 查看授权提示，再按 Enter 确认。默认为指导，同一模型下首次确认后 5 分钟内，在悬浮条中按 Enter 可直接发送新的指导任务。收起、切换模式或更换模型后需要重新确认。点击模式按钮切换键鼠控制，控制任务每次都要确认。悬浮条共享全屏，限定应用请使用面板。按 Esc 取消或收起。听写依赖已安装的 Windows 中文语音识别和麦克风。编译悬浮条请在退出 DSH 后运行 dsh/build-bar.ps1。

## 本机安装

DSH Custom 桌面配置通过链接加载 G:/dot/freefall/dsh。请保留仓库、.venv 和 clients/target/release/freefall-windows.exe。构建命令为 cargo build --release --manifest-path clients/windows/Cargo.toml。服务按任务启动，监听 127.0.0.1 的 8767 端口。修改端口时同步更新 cordis.patch.yml 中的 brainPort 和 FREEFALL_PORT。插件更新后从应用菜单退出再启动 DSH Custom。

在仓库根目录执行 node dsh/smoke.mjs 可检查握手和模拟凭据切换。node dsh/integration.mjs 用模拟画面和本机测试模型验证任务、MCP、默认接口和自定义接口。
# 语音期间的本地执行

在悬浮条选择控制模式并开始本机 SenseVoice 或 Qwen3-ASR 听写后，明确的打开应用或上下翻页指令会在短暂停留后执行。无需停止录音或提交。支持微信、记事本、计算器、Edge、Chrome 和 VS Code，应用需已安装。翻页作用于呼出悬浮条前的窗口。

指导模式只听写。语音修正会取消尚未执行的动作。删除、发送、付款等操作和其余任务仍需提交并确认。在线转写和录完后识别的方式无法在说话期间执行。Windows 听写在识别出高置信度语句时可触发上述动作。

修改悬浮条后运行 `dsh/build-bar.ps1`。新版输出 `FreefallBar.Live.exe`，重载 DSH 插件后生效。
