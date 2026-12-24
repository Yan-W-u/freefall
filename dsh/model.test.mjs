import assert from 'node:assert/strict'
import { bridge, judgeIntent } from './model.js'

async function callBridge(route, streamImpl, body = {}, opts = {}) {
  const calls = []
  const errors = []
  const ctx = {
    llm: {
      stream(opts) {
        calls.push(opts)
        return streamImpl(opts, calls.length)
      },
    },
    attachments: { saveImages: async () => [{ id: 'img' }] },
  }
  const b = await bridge(ctx, route, msg => errors.push(msg), opts)
  try {
    const res = await fetch(b.env.FREEFALL_OPENAI_COMPATIBLE_BASE_URL + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + b.env.OPENAI_COMPATIBLE_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }], max_tokens: 600, ...body }),
    })
    const text = await res.text()
    return { status: res.status, text, calls, errors }
  } finally {
    b.close()
  }
}

// 1. Reasoning model burns initial 600-token budget on reasoning only -> bridge retries with larger budget and succeeds.
{
  const r = await callBridge({ provider: 'p', model: 'deepseek-v4.1-flash-1214' }, async function* (opts, n) {
    if (n === 1) {
      yield { type: 'reasoning-delta', text: '让我想一想这个界面……'.repeat(30) }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    } else {
      yield { type: 'reasoning-delta', text: '已想好' }
      yield { type: 'text-delta', text: 'say: 我来了\n' }
      yield { type: 'text-delta', text: 'done' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
  assert.equal(r.status, 200)
  assert.equal(r.calls.length, 2, 'retries once when reasoning-only stream yields no text')
  assert.equal(r.calls[0].maxTokens, 4096, 'first budget raised from 600 to at least 4096')
  assert.equal(r.calls[1].maxTokens, 8192, 'retry budget raised further')
  assert.ok(!r.text.includes('"error"'), 'no provider error emitted: ' + r.text)
  assert.ok(r.text.includes('say: 我来了') && r.text.includes('data: [DONE]'))
  assert.deepEqual(r.errors, [])
}

// 2. User-initiated abort (stop task) finishes cleanly without a scary provider error.
{
  const r = await callBridge({ provider: 'p', model: 'm' }, async function* () {
    yield { type: 'text-delta', text: 'click 1 1' }
    yield { type: 'finish', reason: { kind: 'aborted' } }
  })
  assert.equal(r.status, 200)
  assert.ok(!r.text.includes('"error"'))
  assert.equal(r.calls.length, 1, 'no retry after abort')
  assert.deepEqual(r.errors, [])
}

// 3. Normal short reply finishes on first pass without retry and passes upper budget.
{
  const r = await callBridge({ provider: 'p', model: 'm' }, async function* () {
    yield { type: 'text-delta', text: 'done 已完成' }
  })
  assert.equal(r.calls.length, 1)
  assert.ok(r.text.includes('done 已完成') && r.text.includes('data: [DONE]'))
}

// 4. Built-in route prefers local OpenAI gateway passthrough (never touches ctx.llm.stream when gateway works).
import { createServer } from 'node:http'
import { once } from 'node:events'
{
  let gwCalls = 0, lastGwBody = null
  const gwServer = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    gwCalls++
    lastGwBody = JSON.parse(raw)
    res.setHeader('Content-Type', 'text/event-stream')
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '' } }] }) + '\n\n')
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'done 网关直达' } }] }) + '\n\n')
    res.end('data: [DONE]\n\n')
  })
  gwServer.listen(0, '127.0.0.1')
  await once(gwServer, 'listening')
  try {
    const r = await callBridge(
      { provider: 'meiya-experience', model: 'deepseek-v4.1-flash-1214' },
      async function* () { throw Error('ctx.llm.stream should not be called when gateway works') },
      { max_tokens: 600 },
      { gateway: { baseUrl: `http://127.0.0.1:${gwServer.address().port}/v1`, apiKey: 'local-key' } },
    )
    assert.equal(r.calls.length, 0, 'gateway passthrough bypasses ctx.llm.stream')
    assert.equal(gwCalls, 1)
    assert.equal(lastGwBody.model, 'meiya-experience/deepseek-v4.1-flash-1214', 'gateway model id is provider/model')
    assert.equal(lastGwBody.max_tokens, 2048, 'gateway max_tokens raised to safe upper bound')
    assert.ok(r.text.includes('done 网关直达') && !r.text.includes('"error"'))
  } finally {
    gwServer.close(); gwServer.closeAllConnections()
  }

  // 5. Gateway returns stream with zero text -> seamlessly falls back to ctx.llm.stream.
  const emptyGw = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.end('data: ' + JSON.stringify({ choices: [{ delta: {} }] }) + '\n\ndata: [DONE]\n\n')
  })
  emptyGw.listen(0, '127.0.0.1')
  await once(emptyGw, 'listening')
  try {
    const r = await callBridge(
      { provider: 'meiya-experience', model: 'deepseek-v4.1-flash-1214' },
      async function* () {
        yield { type: 'text-delta', text: 'done 回退成功' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
      {},
      { gateway: { baseUrl: `http://127.0.0.1:${emptyGw.address().port}/v1`, apiKey: 'local-key' } },
    )
    assert.equal(r.calls.length, 1, 'empty gateway stream falls back once to ctx.llm.stream')
    assert.ok(r.text.includes('done 回退成功') && !r.text.includes('"error"'))
    assert.deepEqual(r.errors, [])
  } finally {
    emptyGw.close(); emptyGw.closeAllConnections()
  }
}

// 6. judgeIntent semantic gate via gateway: context-aware background vs verbatim task, low reasoning effort.
{
  let lastReq = null, mode = 'bg'
  const jServer = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    lastReq = JSON.parse(raw)
    const content = mode === 'bg'
      ? '{"toAssistant":false,"kind":"background","ready":false,"confidence":0.95,"highRisk":false}'
      : '{"toAssistant":true,"kind":"task","ready":true,"confidence":0.92,"highRisk":false}'
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  jServer.listen(0, '127.0.0.1')
  await once(jServer, 'listening')
  try {
    const gw = { baseUrl: `http://127.0.0.1:${jServer.address().port}/v1`, apiKey: 'k' }
    const j1 = await judgeIntent({}, { provider: 'meiya-experience', model: 'deepseek-v4.1-flash-1214' }, '晚上吃啥去啊', AbortSignal.timeout(3000), '助手正在整理网页', gw)
    assert.equal(j1.toAssistant, false)
    assert.equal(j1.kind, 'background')
    assert.equal(lastReq.reasoning_effort, 'low', 'text gate uses low reasoning effort for ~1s latency')
    assert.ok(lastReq.messages[1].content.includes('晚上吃啥去啊') && lastReq.messages[1].content.includes('助手正在整理网页'), 'context and utterance both passed')

    mode = 'task'
    const j2 = await judgeIntent({}, { provider: 'meiya-experience', model: 'deepseek-v4.1-flash-1214' }, '那个帮我把窗口放大', AbortSignal.timeout(3000), '助手空闲', gw)
    assert.equal(j2.toAssistant, true)
    assert.equal(j2.ready, true)
  } finally {
    jServer.close(); jServer.closeAllConnections()
  }
}

console.log('model bridge tests ok')
