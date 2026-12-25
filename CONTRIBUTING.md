# 参与贡献（Contributing）

欢迎一起把 **Freefall Live（实时语音协作）** 做扎实。这个仓库的代码能看你的屏幕、操作你的鼠标键盘和运行程序，所以安全与可测试性是合并的底线。

## 从哪里入手

- 优先看仓库里带 [`help wanted`](https://github.com/Yan-W-u/freefall/issues?q=label%3A%22help+wanted%22) 标签的 issue（当前 #1–#5 对应 UIA 控件定位、声纹过滤、延迟优化、一键安装、多屏 DPI 校准）。
- 动手前先在对应 issue 下回复一句你的思路，避免两个人重复做同一件事。
- 报定位偏差问题时，尽量附上 `runs/` 里的 JSONL 会话日志片段（模型输出与 `click X Y`）、屏幕分辨率和缩放比例。

## 开发环境搭建

### Windows（实时语音协作主战场）

在仓库根目录的 PowerShell 中：

```powershell
# 1. Python 环境与测试依赖
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m pip install sherpa-onnx sounddevice numpy

# 2. Rust 客户端测试与 Windows release 构建
cargo test -p freefall-client-core --lib --manifest-path clients/Cargo.toml
cargo build --release --manifest-path clients/windows/Cargo.toml

# 3. 编译悬浮条（FreefallBar.Collab.exe）
powershell -ExecutionPolicy Bypass -File dsh/build-bar.ps1
```

语音模型文件（`model.int8.onnx`、`tokens.txt`、`silero_vad.onnx`）放在 `.venv/sensevoice/` 下。插件加载方式见 [`dsh/README.md`](dsh/README.md)。

### dsh 插件常用测试命令

```bash
node dsh/collab.test.mjs          # 协作控制器：提前执行、语义分拣、安全确认、临时字幕
node dsh/model.test.mjs           # 模型桥接：网关直连、空流回退、重试与分拣请求格式
node dsh/bar.test.mjs             # 悬浮条子进程通信与错误隔离（子进程报错不能打挂宿主）
node dsh/prewarm.test.mjs         # brain 预热与生命周期
node dsh/live-actions.test.mjs    # 本地即时动作识别
python dsh/test_voice_continuous.py   # 连续收音切句与物理降噪/信噪比门限
python dsh/test_voice_long.py         # 长句旧逻辑回归
node dsh/collab-e2e.test.mjs          # 真 brain + 假屏幕客户端的端到端实时会话
```

## 不可违背的安全规则

以下规则继承并保留自原项目，所有 PR 都必须遵守：

1. **测试保持离线**。测试代码里不得联网、不得向真实屏幕注入键鼠。使用 `providers/fake.py`、`decide/fake.py`、`httpx.MockTransport`、合成帧和 `--fake` 客户端后端。
2. **Dry-run / 安全门禁不可绕过**。任何真实键鼠注入必须经过执行器、安全门禁和停止开关。高风险动作（发消息/邮件、删除、购买支付、输入凭证）必须显式确认。
3. **不引模型厂商官方 SDK**。Provider 适配器用 `httpx` 直连，遵循 `providers/base.py` 接口，错误信息中绝不带出 API Key。
4. **绝不加远程遥测或数据统计**。诊断日志只写本地文件（如 `runs/` 下的 JSONL）。
5. **新依赖必须锁定版本号**并说明用途，优先使用成熟、维护活跃且许可证兼容的包。
6. **代码、测试、fixture 和 git 历史中绝不包含密钥、Cookie、个人路径隐私或截图里的敏感信息**。推送前自查 staged diff。
7. **Win32 调用放在平台守卫之后**，单元测试使用假 dispatcher 和 loopback 本地测试服务。
8. **不要用中文词表黑名单过滤用户语音**：语音过滤只允许做物理信号降噪（VAD/能量/信噪比），语义层面的取舍必须交给带上下文的分拣逻辑并默认 fail-open，不能误吞“愣着干啥呢”这类口语。

## 协议与 Rust 客户端修改规范

- Rust 客户端位于 `clients/`（共享核心 `clients/core` + 各系统 crate）；共享逻辑单测在任何系统上跑：
  `cargo test -p freefall-client-core --lib --manifest-path clients/Cargo.toml`
- 线协议定义在 `protocol/freefall-protocol.v1.json`。**改动顺序：先改协议 schema，再改 brain，最后改客户端**，并跑 `make test-protocol`（或对应的 pytest 协议测试）。
- 画屏指令（`circle`、`box`、`arrow`、`point`、`caption` 等）属于“不发送键鼠输入”的安全指令族，不要改变它们无输入副作用的性质。

## PR 提交流程

1. Fork 本仓库（`Yan-W-u/freefall`），从最新 `main` 切出分支（如 `feat/uia-grounding` 或 `fix/caption-ttl`）。
2. 写代码和对应测试，运行上面的测试命令及 Python 服务端测试（`pytest`）。
3. Commit message 写清楚做了什么和为什么；涉及速度或定位精度的改动在 PR 描述里附**基准数据表或实测录屏**（改前 vs 改后）。
4. 提交 PR 到 `Yan-W-u/freefall` 的 `main` 分支，维护者会逐行审查并合并。你也可以主动提供同测试的协作修改，署名保留。

Python 代码风格：Python 3.11+、类型标注、小模块、说明“为什么这么做”的简洁 docstring；Rust 改动请跑 `cargo fmt` 和 `cargo clippy`。
