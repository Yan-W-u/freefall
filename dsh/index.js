import { desktopBar, summary } from './bar.js'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { settings, publicRoute, configure, json, bridge, transcribe } from './model.js'
import { createBrainManager } from './brain.js'
import { detectFirstStep } from './prefix.js'
import { createLiveActions, isOnlyLiveStep } from './live-actions.js'

export const inject = ['webServer', 'connection', 'llm', 'credentials', 'agentDefaultModel', 'attachments']
const root = fileURLToPath(new URL('../', import.meta.url))
const alive = child => child?.pid && child.exitCode === null && !child.signalCode
export function apply(ctx, config = {}) {
  const port = Number(config.brainPort || 8767)
  const url = 'ws://127.0.0.1:' + port + '/v1/session'
  const python = config.python || path.join(root, '.venv/Scripts/python.exe')
  const exe = config.clientPath || path.join(root, 'clients/target/release/freefall-windows.exe')
  let session, busy = false, disposed = false, output = '', error = ''
  let bar, cancelled = false, preparation = 0
  const live = createLiveActions({notify: result => { void bar?.publish('live',{result}) }})
  // The native WPF bar has no browser cookie. This per-launch token authorizes
  // only its loopback voice POST; browser callers still pass connection checks.
  const voiceToken = randomBytes(32).toString('hex')
  const brains = createBrainManager({
    port, python, root,
    openBridge: (route, onError) => bridge(ctx, route, onError),
    onError: (message, entry) => { if (session?.brainRoute === entry) error = message },
    onLog: (data, entry) => { if (session?.brainRoute === entry) output = (output + data).slice(-8000) },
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
    return { ...process.env, PYTHONPATH: path.join(root,'src'), PYTHONUTF8: '1',
      FREEFALL_OWNER_TOKEN: randomBytes(32).toString('hex'), FREEFALL_OWNER_BRAIN: url,
      FREEFALL_PORT: String(port), FREEFALL_POINTER: 'off' }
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
    return { mode:session?.mode, bar:bar?.info(), result:summary({output,error}), route: session?.route || publicRoute(await settings(ctx)), state: session?.state || '空闲', output, error }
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
  if (config.desktopBar && process.platform === 'win32') bar = desktopBar(status,dispatch,{
    port:ctx.webServer.port,voiceToken,
    onVoiceEvent: body => { if (body.action === 'voice-partial') live.partial(body); else live.end() }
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
  ctx.effect(() => () => { disposed = true; preparation++; live.end(); bar?.close(); close(session); void brains.stop() })
}
