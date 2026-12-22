import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'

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
  for (const m of payload.messages) {
    if (m.role === 'system') { system.push(m.content); continue }
    const content = []
    for (const part of typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content) {
      if (part.type === 'text') content.push(part)
      else {
        const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url.url)
        if (!match) throw Error('截图格式不支持')
        const [attachment] = await ctx.attachments.saveImages([{ mediaType: match[1], data: Buffer.from(match[2], 'base64') }])
        content.push({ type: 'image', attachment })
      }
    }
    messages.push({ role: m.role, content })
  }
  let received = false
  for await (const chunk of ctx.llm.stream({ ...route, messages, system: system.join('\n'),
    maxTokens: payload.max_tokens, temperature: payload.temperature, signal })) {
    if (chunk.type === 'finish' && ['error','aborted'].includes(chunk.reason?.kind)) throw Error('DSH 对话请求失败，请检查模型及额度')
    if (chunk.type !== 'text-delta' || !chunk.text) continue
    received = true
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: chunk.text } }] }) + '\n\n')
  }
  if (!received) throw Error('对话模型没有返回文字')
  res.end('data: [DONE]\n\n')
}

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
export async function bridge(ctx, route, onError) {
  const token = randomBytes(32).toString('hex')
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' ||
        req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    res.setHeader('Content-Type', 'text/event-stream')
    try {
      const payload = await json(req, 32 << 20)
      if (!route.key) return await chat(ctx, route, payload, res, signal)
      const response = await fetch(route.base + '/chat/completions', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + route.key },
        body: JSON.stringify({ ...payload, model: route.model }),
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
