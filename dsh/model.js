import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const record = 'dsh-freefall/api'
export async function settings(ctx) {
  const saved = (await ctx.credentials.readRecord(record))?.payload
  if (saved?.key) return saved
  const { provider, model, reasoningEffort } = ctx.agentDefaultModel.currentSelection()
  return { provider, model, reasoningEffort }
}

export function publicRoute(route) {
  const { model, base, provider } = route
  return { model, base, provider, custom: Boolean(route.key) }
}

export async function configure(ctx, body) {
  if (body.source === 'default') return ctx.credentials.deleteRecord(record)
  if (body.source !== 'custom') throw Error('请选择接口')
  const url = new URL(body.base.trim())
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw Error('请使用 HTTPS 或本机 HTTP 地址，不要附带凭据或查询参数')
  }
  const base = url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
  const model = body.model.trim()
  const key = body.key.trim()
  if (!model || !key || /[\s\x00-\x1f]/.test(key)) throw Error('请填写模型名和有效的 API Key')
  await ctx.credentials.modifyRecord(record, async () => ({ kind: 'grant', payload: { base, model, key } }))
}

export async function json(req, limit = 65536) {
  const chunks = []
  let size = 0
  for await (const data of req) {
    size += data.length
    if (size > limit) throw Error('请求过大')
    chunks.push(data)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function chat(ctx, route, payload, res, signal) {
  const messages = []
  const system = []
  for (const m of payload.messages || []) {
    if (m.role === 'system') { system.push(typeof m.content === 'string' ? m.content : ''); continue }
    const content = []
    for (const part of (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content || []))) {
      if (!part) continue
      if (part.type === 'text') content.push(part)
      else if (part.type === 'image_url' && part.image_url?.url) {
        const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url.url)
        if (!match) throw Error('截图格式不支持')
        const [attachment] = await ctx.attachments.saveImages([{ mediaType: match[1], data: Buffer.from(match[2], 'base64') }])
        content.push({ type: 'image', attachment })
      }
    }
    if (content.length) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content })
  }
  // deepseek reasoning models spend tokens on reasoning before text; a 600-token
  // budget from Freefall gets exhausted by thinking alone and yields no text.
  // maxTokens is an upper bound only, so raising it never makes normal replies longer.
  const baseBudget = Math.max(Number(payload.max_tokens) || 600, 4096)

  async function runStream(maxTokens, extraHint) {
    let received = false, aborted = false, finishKind = 'stop'
    const sys = system.join('\n') + (extraHint ? '\n' + extraHint : '')
    for await (const chunk of ctx.llm.stream({ ...route, messages, system: sys,
      maxTokens, temperature: payload.temperature, signal })) {
      if (signal.aborted || controllerAborted(res)) return { received, aborted: true, finishKind: 'aborted' }
      if (chunk.type === 'finish') {
        finishKind = chunk.reason?.kind || 'stop'
        if (finishKind === 'aborted') { aborted = true; break }
        if (finishKind === 'error') {
          const detail = chunk.reason?.message || chunk.reason?.detail || ''
          throw Error('DSH 对话请求失败，请检查模型及额度' + (detail ? '：' + String(detail).slice(0, 140) : ''))
        }
        continue
      }
      if (chunk.type !== 'text-delta' || !chunk.text) continue
      received = true
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: chunk.text } }] }) + '\n\n')
    }
    return { received, aborted, finishKind }
  }

  let r = await runStream(baseBudget, '')
  if (!r.received && !r.aborted && !signal.aborted) {
    // Reasoning-only or empty completion: one automatic retry with more budget.
    r = await runStream(Math.max(baseBudget, 8192), '请直接输出简短的动作指令或回答文本，不要只输出思考过程。')
  }
  if (r.aborted || signal.aborted) { res.end(); return }
  if (!r.received) throw Error('对话模型思考后未给出指令，请直接换个说法再试一次')
  res.end('data: [DONE]\n\n')
}

function controllerAborted(res) { return res.destroyed || res.writableEnded }

// Transcribe a short microphone capture with the same route as the active
// conversation model. Custom routes call the OpenAI-compatible
// /audio/transcriptions endpoint; DSH routes use ctx.llm only when the model
// actually advertises audio input. Audio is transient and never stored.
export async function transcribe(ctx, route, audio, mediaType, language = 'zh') {
  const signal = AbortSignal.timeout(45000)
  if (route.key) {
    const form = new FormData()
    const deepseek = ['https://api.deepseek.com','https://api.deepseek.com/v1'].includes(route.base)
    if (!deepseek) form.append('model', route.model)
    if (!deepseek) form.append('language', language)
    if (!deepseek) form.append('response_format', 'json')
    form.append('file', new Blob([Buffer.from(audio)], { type: mediaType }), 'voice.wav')
    const response = await fetch(deepseek ? 'https://api.deepseek.com/v1/tools/asr' : route.base + '/audio/transcriptions', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + route.key },
      body: form,
    })
    if (!response.ok) throw Error('语音接口返回 HTTP ' + response.status)
    const body = await response.json()
    if (body.text) return String(body.text).trim()
    throw Error('语音接口没有返回转录文字')
  }
  const info = await ctx.llm.resolveModelInfo(route.provider, route.model, signal)
  if (info.inputModalities && !info.inputModalities.includes('audio')) {
    throw Error('当前对话框模型不支持音频输入；请在 Freefall 设置中填写支持 /audio/transcriptions 的语音模型 API')
  }
  const text = []
  for await (const chunk of ctx.llm.stream({ provider: route.provider, model: route.model, signal,
    system: '你是一个中文语音转写器。把输入音频逐字转成简体中文文本，只输出转写结果，不要回答、总结或添加解释。',
    messages: [{ role: 'user', content: [{ type: 'audio', mediaType, data: Buffer.from(audio) }] }],
    maxTokens: 512 })) {
    if (chunk.type === 'finish' && ['error', 'aborted'].includes(chunk.reason?.kind)) throw Error('语音识别模型请求失败')
    if (chunk.type === 'text-delta' && chunk.text) text.push(chunk.text)
  }
  const result = text.join('').trim()
  if (!result) throw Error('语音识别模型没有返回文字')
  return result
}

// Only the brain gets the ephemeral bridge token. The saved API key stays in DSH.
let cachedGateway = null, cachedGatewayAt = 0

// Discover DSH's local OpenAI-compatible gateway (loopback, key in DSH_HOME).
// Bypasses ctx.llm.stream adapter quirks (silent zero-text finishes on some
// channel-pack providers) by speaking native OpenAI SSE end-to-end.
async function resolveGateway() {
  if (cachedGateway && Date.now() - cachedGatewayAt < 5 * 60 * 1000) return cachedGateway
  const homes = [process.env.DSH_HOME, 'D:/dsh-custom/.dshhome', path.join(os.homedir(), '.dsh')].filter(Boolean)
  let apiKey = ''
  for (const h of homes) {
    try { const k = fs.readFileSync(path.join(h, 'openai-gateway', 'api-key'), 'utf8').trim(); if (k) { apiKey = k; break } } catch {}
  }
  if (!apiKey) return null
  const ports = [Number(process.env.DSH_OPENAI_GATEWAY_PORT || process.env.DSH_GATEWAY_PORT) || 8326]
  for (const p of ports) {
    try {
      const baseUrl = `http://127.0.0.1:${p}/v1`
      const r = await fetch(baseUrl + '/models', { headers: { Authorization: 'Bearer ' + apiKey }, signal: AbortSignal.timeout(2000) })
      if (r.ok) { cachedGateway = { baseUrl, apiKey }; cachedGatewayAt = Date.now(); return cachedGateway }
    } catch {}
  }
  return null
}

function hasNonEmptyContent(sseText) {
  for (const m of sseText.matchAll(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    if (m[1].length > 0) return true
  }
  return false
}

async function gatewayChat(gw, route, payload, res, signal) {
  const modelId = String(route.model || '').includes('/') ? route.model : `${route.provider}/${route.model}`
  const body = {
    model: modelId, stream: true,
    max_tokens: Math.max(Number(payload.max_tokens) || 600, 2048),
    messages: payload.messages,
  }
  if (payload.temperature !== undefined && payload.temperature !== null) body.temperature = payload.temperature
  if (payload.reasoning_effort) body.reasoning_effort = payload.reasoning_effort
  if (payload.stream_options) body.stream_options = payload.stream_options
  const response = await fetch(gw.baseUrl + '/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + gw.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) return false

  // Buffer until the first non-empty content delta so an empty/error stream can
  // fall back cleanly to ctx.llm without sending the model half a reply.
  const buffered = []
  let combined = '', flushed = false
  const decoder = new TextDecoder('utf-8')
  for await (const chunk of response.body) {
    const u8 = Buffer.from(chunk)
    if (!flushed) {
      buffered.push(u8)
      combined += decoder.decode(u8, { stream: true })
      if (hasNonEmptyContent(combined)) {
        flushed = true
        for (const b of buffered) res.write(b)
        buffered.length = 0
      } else if (combined.length > 16 * 1024 * 1024) {
        return false
      }
    } else {
      res.write(u8)
    }
  }
  if (!flushed) return false
  res.end()
  return true
}

export async function bridge(ctx, route, onError, opts = {}) {
  const token = randomBytes(32).toString('hex')
  let gatewayResolved = false, gatewayValue = opts.gateway || null
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' ||
        req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    res.setHeader('Content-Type', 'text/event-stream')
    try {
      const payload = await json(req, 32 << 20)
      if (!route.key) {
        if (!gatewayResolved) { gatewayValue = opts.gateway !== undefined ? opts.gateway : await resolveGateway(); gatewayResolved = true }
        if (gatewayValue) {
          try {
            if (await gatewayChat(gatewayValue, route, payload, res, signal)) return
          } catch (ge) { if (signal.aborted || res.writableEnded) return }
        }
        if (res.writableEnded) return
        return await chat(ctx, route, payload, res, signal)
      }
      const response = await fetch(route.base + '/chat/completions', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + route.key },
        body: JSON.stringify({ ...payload, max_tokens: Math.max(Number(payload.max_tokens) || 600, 4096), model: route.model }),
      })
      if (!response.ok) throw Error('自定义 API 返回 HTTP ' + response.status)
      if (!response.headers.get('content-type')?.includes('text/event-stream')) throw Error('自定义接口需支持流式 Chat Completions')
      for await (const chunk of response.body) res.write(chunk)
      res.end()
    } catch (e) {
      if (controller.signal.aborted) return
      const message = /^(自定义|DSH 对话|对话模型|截图格式)/.test(e.message) ? e.message : '模型调用失败，请检查网络、模型和图片支持'
      onError(message)
      res.end('data: ' + JSON.stringify({ error: { message } }) + '\n\n')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    env: { OPENAI_COMPATIBLE_API_KEY: token, FREEFALL_OPENAI_COMPATIBLE_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1' },
    close() { server.close(); server.closeAllConnections() },
  }
}

// Fast text-only intent maturity check on a partial speech transcript. Used
// to decide whether a task can start before the speaker finishes the sentence.
// It never sees screen text and never acts on its own; it returns structured
// judgement only.
export async function judgeIntent(ctx, route, text, signal = AbortSignal.timeout(6500), context = '', gatewayOverride) {
  const clean = String(text || '').trim().slice(0, 400)
  if (!clean) return null
  const system = [
    '你是实时语音助手的语义分拣器。麦克风持续开着，既收录用户本人对 AI 助手说的话，也会混进旁边其他人的聊天、打电话、电视外放或环境杂音。',
    '识别文本里可能带口语语气词（如“那个”“愣着干啥呢”“啥”），不要因为它口语化或短就误判。同时判断半句片段是否已有足够明确、可立即提前开始执行的指令。',
    '结合【当前上下文】和【这句语音】判断，只输出一行紧凑 JSON，不要 markdown 代码块：',
    '{"toAssistant":true,"kind":"task","ready":true,"confidence":0.9,"highRisk":false}',
    '规则：',
    '1. 明确让 AI 操作电脑（打开软件、点击、翻页、搜索、整理屏幕内容等），即使句首带“那个/帮我”等口语：toAssistant=true, kind="task"。句子后半句若还卡在半截缺关键对象（如“把这份文件发给”），ready=false；前半段动作对象已明确可先做则 ready=true，confidence 0.85-1。',
    '2. 用户在对 AI 提问、闲聊、回答 AI 的问题、或催促 AI（例如助手正在工作时说“愣着干啥呢”“快点”“怎么还没好”）：toAssistant=true, kind="chat", ready=false。',
    '3. 明显是旁边人对别人说的话、打电话、生活琐事商量（如“晚上吃啥”“把衣服收一下”）、电视/视频人声，和当前电脑任务无关：toAssistant=false, kind="background", ready=false。孤立无上下文关系的“嗯”“啊”等纯语气音也算 background。若句子残缺半截明显没说完（如“帮我把那个”），toAssistant=true, kind="task", ready=false。',
    '4. 涉及删除、清空、发送消息或邮件、付款转账、密码验证码、格式化、关机重启等：highRisk=true，其余 false。confidence 填 0 到 1 的小数。',
  ].join('\n')
  const userContent = context
    ? `【当前上下文】${String(context).slice(0, 300)}\n【这句语音】${clean}`
    : `【这句语音】${clean}`
  let raw = ''
  try {
    if (route.key) {
      const base = String(route.base || '').replace(/\/+$/, '')
      const response = await fetch(base + '/chat/completions', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + route.key },
        body: JSON.stringify({
          model: route.model, stream: false, max_tokens: 320, temperature: 0,
          messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
        }),
      })
      if (!response.ok) return null
      const data = await response.json()
      raw = data?.choices?.[0]?.message?.content || ''
    } else {
      const gw = gatewayOverride !== undefined ? gatewayOverride : await resolveGateway()
      let doneGateway = false
      if (gw) {
        const modelId = String(route.model || '').includes('/') ? route.model : `${route.provider}/${route.model}`
        const response = await fetch(gw.baseUrl + '/chat/completions', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + gw.apiKey },
          body: JSON.stringify({
            model: modelId, stream: false, max_tokens: 320, temperature: 0, reasoning_effort: 'low',
            messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
          }),
        })
        if (response.ok) {
          const data = await response.json()
          raw = data?.choices?.[0]?.message?.content || ''
          doneGateway = true
        }
      }
      if (!doneGateway) {
        for await (const chunk of ctx.llm.stream({
          ...route, system, maxTokens: 320, temperature: 0, signal,
          messages: [{ role: 'user', content: userContent }],
        })) {
          if (chunk.type === 'finish' && ['error', 'aborted'].includes(chunk.reason?.kind)) return null
          if (chunk.type === 'text-delta' && chunk.text) raw += chunk.text
        }
      }
    }
    const cleanRaw = raw.replace(/```json\s*|```/g, '').trim()
    const match = cleanRaw.match(/\{[\s\S]*\}/)
    if (!match) return null
    const data = JSON.parse(match[0])
    if (typeof data?.ready !== 'boolean') return null
    const toAssistant = data.toAssistant !== false
    const kind = typeof data.kind === 'string' ? data.kind : (data.ready ? 'task' : (toAssistant ? 'chat' : 'background'))
    return {
      toAssistant,
      kind,
      ready: data.ready,
      confidence: typeof data.confidence === 'number' ? Math.max(0, Math.min(1, data.confidence)) : (data.ready ? 0.85 : 0.5),
      task: typeof data.task === 'string' && data.task.trim() ? data.task.trim().slice(0, 300) : clean,
      highRisk: data.highRisk === true,
    }
  } catch {
    return null
  }
}
