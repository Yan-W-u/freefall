import { desktopBar, summary } from './bar.js'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { settings, publicRoute, configure, json, bridge, transcribe, judgeIntent } from './model.js'
import { createBrainManager } from './brain.js'
import { detectFirstStep } from './prefix.js'
import { createLiveActions, isOnlyLiveStep } from './live-actions.js'
import { createCollaborator } from './collab.js'

export const inject = ['webServer', 'connection', 'llm', 'credentials', 'agentDefaultModel', 'attachments']
const root = fileURLToPath(new URL('../', import.meta.url))
const alive = child => child?.pid && child.exitCode === null && !child.signalCode
export function apply(ctx, config = {}) {
  const port = Number(config.brainPort || 8767)
  const url = 'ws://127.0.0.1:' + port + '/v1/session'
  const python = config.python || path.join(root, '.venv/Scripts/python.exe')
  const exe = config.clientPath || path.join(root, 'clients/target/release/freefall-windows.exe')
  let session, busy = false, disposed = false, output = '', error = ''
  let bar, collab, cancelled = false, preparation = 0
  const dshDir = fileURLToPath(new URL('.', import.meta.url))
  const barExe = path.join(dshDir, 'FreefallBar.Collab.exe')
  const live = createLiveActions({notify: result => { void bar?.publish('live',{result}) }})
  // The native WPF bar has no browser cookie. This per-launch token authorizes
  // only its loopback voice POST; browser callers still pass connection checks.
  const voiceToken = randomBytes(32).toString('hex')
  const brains = createBrainManager({
    port, python, root,
    openBridge: (route, onError) => bridge(ctx, route, onError),
    onError: (message, entry) => { if (session?.brainRoute === entry) error = message },
    onLog: (data, entry) => { output = (output + data).slice(-8000) },
    onExit: entry => {
      if (session?.brainRoute === entry) { error ||= 'Freefall 服务意外退出'; close(session) }
    },
  })
  function close(s) {
    if (!s || session !== s) return
    session = undefined
    if (alive(s.client)) s.client.kill()
    void bar?.publish('result')
  }

  function ownerEnv() {
    // Only pass a clean Windows environment to native child processes. DSH's
    // host process carries Electron Node-mode and shell sandbox variables that
    // otherwise cause native children to exit early (code 5).
    const clean = {}
    for (const key of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','PATHEXT','COMSPEC','APPDATA','LOCALAPPDATA','USERPROFILE','USERDOMAIN','USERNAME','HOMEDRIVE','HOMEPATH','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','PUBLIC','LANG','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','PROCESSOR_LEVEL','PROCESSOR_REVISION','OS']) {
      if (process.env[key] !== undefined) clean[key] = process.env[key]
    }
    const rawPath = String(process.env.Path || process.env.PATH || '')
      .split(';')
      .filter(p => /^[A-Za-z]:\\/.test(p) && !/workbuddy|sandbox-center/i.test(p))
    clean.PATH = rawPath.length ? rawPath.join(';') : 'C:\\Windows\\System32;C:\\Windows'
    if (!clean.PATH.toLowerCase().includes('c:\\windows\\system32')) clean.PATH = 'C:\\Windows\\System32;C:\\Windows;' + clean.PATH
    clean.HOME = clean.USERPROFILE || process.env.USERPROFILE || ''
    clean.NO_PROXY = '127.0.0.1,localhost'
    return { ...clean, PYTHONPATH: path.join(root,'src'), PYTHONUTF8: '1',
      FREEFALL_OWNER_TOKEN: randomBytes(32).toString('hex'), FREEFALL_OWNER_BRAIN: url,
      FREEFALL_PORT: String(port), FREEFALL_POINTER: 'off',
      // Measured on this machine: DeepSeek hits small targets 3/3 within ~2-6px
      // on norm1000 grid vs 0-1/3 with 35-115px error on raw pixel coordinates.
      FREEFALL_COORDINATE_SPACE: 'norm1000',
      // 600 max_tokens starved DeepSeek's reasoning on complex tasks (empty or
      // half-cut replies). Upper bound only: normal short replies stay fast.
      FREEFALL_MAX_TOKENS: '2048',
      // Dead-wait cap after clicks with no visible screen reaction (was 1.5s).
      FREEFALL_APP_RESPONSE_TIMEOUT_S: '0.9',
      // Interactive real-time tasks get more turns before giving up (default was 10).
      FREEFALL_MAX_TURNS: '24',
      // Keep per-session JSONL logs so misclicks and model replies can be audited.
      FREEFALL_LOG_SESSIONS: '1', FREEFALL_RUNS_DIR: path.join(root, 'runs') }
  }

  async function launch(body, route) {
    if (session) throw Error('已有任务，请先停止')
    const check = body.action === 'check'
    const mode = body.mode || 'dry-run'
    if (!['dry-run','background','guide','drive'].includes(mode)) throw Error('模式无效')
    const app = String(body.app || '').trim()
    const text = String(body.text || '').trim()
    if (!check) {
      if (body.consent !== true || body.destination !== JSON.stringify(publicRoute(route))) throw Error('请确认当前模型和共享范围')
      if (mode === 'drive' && body.drive !== true) throw Error('请确认授权键鼠操作')
      if (mode === 'background' && !app) throw Error('后台模式需要指定进程名')
      if (!body.wait && !text) throw Error('请填写任务')
      if (text.length > 6000 || app.length > 160) throw Error('任务或应用名过长')
      if (!route.key) {
        const info = await ctx.llm.resolveModelInfo(route.provider, route.model)
        if (info.inputModalities && !info.inputModalities.includes('image')) throw Error('默认模型只支持文字，请换用视觉模型或填写自定义 API')
      }
    }
    if (cancelled) return
    if (disposed) throw Error('插件已退出')
    const performed = !check && mode === 'drive' ? await live.take(body.voiceId,text) : null
    if (cancelled || disposed) return
    if (performed && isOnlyLiveStep(text,performed)) {
      output = 'say: 已完成：' + performed
      error = ''
      await bar?.publish('result')
      return
    }
    const s = session = { state: '启动中', mode:check?'dry-run':mode, route: publicRoute(route) }
    output = error = ''
    void bar?.publish()
    const log = data => { if (session === s) output = (output + data).slice(-8000) }
    try {
      const env = ownerEnv()
      const w = await brains.ensure(route, env)
      if (session !== s) return
      s.brainRoute = w
      const args = ['--brain', url, '--mode', check ? 'dry-run' : mode]
      if (!check) {
        args.push('--yes','--seconds',body.wait ? '300' : '120')
        if (app) args.push('--private',app)
        if (body.wait) args.push('--wait-mcp')
        else {
          args.push('--text',performed ? text + '\n语音期间已执行第一步：' + performed + '。请继续后续步骤，避免重复执行已完成的步骤。' : text)
        }
      }
      s.client = spawn(exe, args, { cwd: root, windowsHide: true, env: { ...env, FREEFALL_OWNER_TOKEN: w.ownerToken }, stdio: ['ignore','pipe','pipe'] })
      s.client.stdout.on('data', log)
      s.client.stderr.on('data', log)
      s.client.on('error', () => { if (session === s) { error = '无法启动 Windows 客户端'; close(s) } })
      s.client.on('close', code => {
        if (session !== s) return
        if (code !== 0) error ||= '客户端退出（code ' + code + '）：' + (output.trim().split(/\r?\n/).filter(Boolean).slice(-6).join(' | ') || '详见运行记录')
        else if (check) log('\n本地连接正常，未截屏。\n')
        close(s)
      })
      await once(s.client, 'spawn')
      s.state = check ? '检查中' : body.wait ? '对话控制中' : '执行中'
    } catch (e) { if (session !== s) return; close(s); throw e }
  }

  async function status() {
    const c = collab?.status()
    if (c?.active) {
      return {
        mode: c.mode, collab: true, taskBusy: c.busy, bar: bar?.info(),
        result: c.result, output: c.output || c.result || '', error: c.error,
        route: c.route || publicRoute(await settings(ctx)), state: c.busy ? '执行中' : '实时聆听',
      }
    }
    return { mode:session?.mode, collab:false, taskBusy:!!session, bar:bar?.info(), result:summary({output,error}), route: session?.route || publicRoute(await settings(ctx)), state: session?.state || '空闲', output, error }
  }
  // The bar records a WAV and posts it here. Use the same route as the chat
  // panel; custom routes call /audio/transcriptions, DSH routes use ctx.llm.
  async function transcribeVoice(body) {
    if (typeof body.audio !== 'string' || !body.audio || body.audio.length > 5_200_000) throw Error('语音录音为空或过长')
    const mediaType = body.mediaType || 'audio/wav'
    if (!/^audio\/(wav|webm|mpeg|mp4|ogg)$/.test(mediaType)) throw Error('语音格式不支持')
    const route = await settings(ctx)
    return { text: await transcribe(ctx, route, Buffer.from(body.audio, 'base64'), mediaType, body.language || 'zh'), route: publicRoute(route) }
  }
  async function dispatch(body) {
    if (body.action === 'collab-start') {
      if (!bar) throw Error('桌面实时协作需要悬浮条已启用')
      if (disposed) throw Error('插件已退出')
      if (session) close(session)
      live.end()
      const route = await settings(ctx)
      if (!route.key) {
        const info = await ctx.llm.resolveModelInfo(route.provider, route.model)
        if (info.inputModalities && !info.inputModalities.includes('image'))
          throw Error('当前模型不支持图片输入，实时看屏执行需要视觉模型；或在 Freefall 面板配置支持图片的自定义 API')
      }
      return await collab.start(body)
    }
    if (body.action === 'collab-typed') return await collab.typed(String(body.text || ''), { drive: body.drive !== false, context: body })
    if (body.action === 'collab-task-stop') { collab?.stopTask(); return }
    if (body.action === 'collab-end') { await collab?.end('已结束实时协作'); return }
    if (body.action === 'prewarm') {
      const firstStep = detectFirstStep(body.text)?.phrase ?? null
      const ticket = preparation
      if (!session && !busy && !disposed) {
        try {
          const route = await settings(ctx)
          if (ticket === preparation && !session && !busy && !disposed)
            await brains.ensure(route, ownerEnv())
        } catch { return { warm: false, firstStep } }
      }
      return { warm: !disposed && ticket === preparation, firstStep }
    }
    if (body.action === 'transcribe') return transcribeVoice(body)
    if (body.action === 'bar') {
      if (!bar) throw Error('桌面悬浮条未启用')
      return bar.show(body)
    }
    if (body.action === 'stop') {
      await collab?.end('已停止实时协作')
      live.end()
      cancelled = true
      preparation++
      if (session) { error = '已停止'; close(session) }
      else await bar?.publish('result',{result:'已停止'})
      await brains.stop()
      return
    }
    if (busy || session) throw Error('请先停止当前任务')
    busy = true
    cancelled = false
    try {
      if (body.action === 'save') { preparation++; await brains.stop(); await configure(ctx,body) }
      else if (['check','run'].includes(body.action)) await launch(body,await settings(ctx))
      else throw Error('未知请求')
      await bar?.publish()
    } finally { busy = false }
  }
  collab = createCollaborator({
    settings: () => settings(ctx),
    publicRoute,
    url,
    exe,
    ensureBrain: async route => brains.ensure(route, ownerEnv()),
    ownerEnv,
    spawn,
    runLocal: (step, context) => new Promise((resolve, reject) => {
      let args
      if (step.kind === 'open') args = ['--live-action', 'open-name', step.name]
      else if (step.kind === 'scroll') args = ['--live-action', 'scroll', step.target, String(context.window || ''), String(context.pid || ''), String(context.bar || '')]
      else if (step.kind === 'hotkey') args = ['--live-action', 'hotkey', step.keys]
      else if (step.kind === 'media') args = ['--live-action', 'media', step.keys]
      else return reject(Error('不支持的即时动作'))
      const proc = spawn(barExe, args, { windowsHide: true, stdio: 'ignore' })
      proc.once('error', reject)
      proc.once('close', code => code === 0 ? resolve() : reject(Error('即时动作未能执行')))
    }),
    judge: async (text, signal, context) => judgeIntent(ctx, await settings(ctx), text, signal, context),
    sendOverlay: msg => { void bar?.publish('overlay', { overlay: msg }) },
    notify: (kind, data) => {
      if (kind === 'state') void bar?.publish('collab-state', { collab: data.active, taskBusy: data.busy, state: data.busy ? '执行中' : data.active ? '实时聆听' : '空闲' })
      else if (kind === 'reply') void bar?.publish('reply', { result: data.result, speak: data.speak !== false })
      else if (kind === 'notice') void bar?.publish('notice', { result: data.result })
      else if (kind === 'ended') void bar?.publish('collab-ended', { result: data.result })
      else if (kind === 'mic-off') void bar?.publish('mic-off', { result: data.result })
    },
  })
  const makeBar = config.barFactory || desktopBar
  if ((config.desktopBar && process.platform === 'win32') || config.barFactory) bar = makeBar(status,dispatch,{
    port:ctx.webServer.port,voiceToken,
    onVoiceEvent: body => {
      if (body.continuous && body.action === 'voice-partial') { collab?.partial(body, body); return }
      if (body.continuous && body.action === 'voice-final') { void collab?.final(body, body); return }
      if (body.continuous && body.action === 'voice-end') return
      if (body.action === 'voice-partial') live.partial(body); else live.end()
    }
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/dsh-freefall/control',
    async handler(req,res) {
      const voiceRequest = req.method === 'POST' && req.headers['x-freefall-voice-token'] === voiceToken
      const rejected = voiceRequest ? undefined : ctx.connection.requestRejection(req)
      if (rejected) return res.writeHead(rejected).end()
      res.setHeader('Content-Type','application/json; charset=utf-8')
      res.setHeader('Cache-Control','no-store')
      try {
        if (req.method === 'GET' && req.url?.endsWith('?launcher=1')) {
          return res.end(JSON.stringify({...bar?.info(),running:!!session}))
        }
        if (req.method === 'POST') {
          if (req.headers['content-type']?.split(';')[0] !== 'application/json') return res.writeHead(415).end()
          const body = await json(req, voiceRequest ? 5_300_000 : undefined)
          if (voiceRequest && body.action !== 'transcribe') return res.writeHead(403).end()
          const result = await dispatch(body)
        if (result?.text !== undefined) return res.end(JSON.stringify(result))
        if (result !== undefined) return res.end(JSON.stringify(result))
        } else if (req.method !== 'GET') return res.writeHead(405).end()
        res.end(JSON.stringify(await status()))
      } catch (e) {
        res.statusCode = 400
        res.end(JSON.stringify({ problem: e.message }))
      }
    }
  }))
  ctx.effect(() => () => { disposed = true; preparation++; live.end(); void collab?.end('插件已退出'); bar?.close(); close(session); void brains.stop() })
}
