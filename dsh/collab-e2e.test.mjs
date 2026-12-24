import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
process.env.USERPROFILE = cwd + '.pytest_cache/dsh-collab-e2e'

// Run the real release binary against fake screen/input backends so nothing on
// this machine is captured or clicked. Also intercept the voice process if any.
const realSpawn = cp.spawn
let clientSpawns = 0, brainSpawns = 0
cp.spawn = (file, args, options) => {
  if (file.endsWith('freefall-windows.exe')) {
    clientSpawns++
    return realSpawn(file, ['--fake', ...args], options)
  }
  if (file.endsWith('python.exe')) brainSpawns++
  return realSpawn(file, args, options)
}
syncBuiltinESMExports()

const { apply } = await import('./index.js')
const { json } = await import('./model.js')

let handler, record
const clean = []
const barEvents = []
let voiceHandler = null
const barStub = {
  publish(action = 'sync', extra = {}) { barEvents.push({ action, ...extra }); return Promise.resolve() },
  info: () => ({ ready: true, hotkey: true, visible: true }),
  close() {},
  show() {},
}

const replies = [
  'say "先看屏幕右上角的说明"\nanswer "图层蒙版步骤：先选中图层，再点添加蒙版"\ncircle 120 140 40 "图层面板" color=blue\narrow 60 50 110 130 "点这里"\ndone "ok"\n',
  'say "第二步也完成了"\ndone "ok2"\n',
]
let plannerCalls = 0, judgeCalls = 0, sawDrawPrompt = false

const ctx = {
  effect(fn) { clean.push(fn()) },
  webServer: { port: 51830, register(o) { handler = o.handler } },
  connection: { requestRejection: () => undefined },
  credentials: {
    readRecord: () => record,
    modifyRecord: async (_, fn) => { record = await fn() },
    deleteRecord() { record = null },
  },
  agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'vision' }) },
  attachments: { saveImages: async inputs => inputs.map(() => ({})) },
  llm: {
    resolveModelInfo: async () => ({ inputModalities: ['image', 'text'] }),
    async *stream(input) {
      if (input.maxTokens === 320) {
        judgeCalls++
        yield { type: 'text-delta', text: '{"ready":false,"confidence":0.1}' }
        return
      }
      const idx = plannerCalls++
      if (typeof input.system === 'string' && input.system.includes('circle') && input.system.includes('answer')) sawDrawPrompt = true
      const text = replies[Math.min(idx, replies.length - 1)]
      const cut = text.indexOf('\n') + 1
      yield { type: 'text-delta', text: text.slice(0, cut) }
      yield { type: 'text-delta', text: text.slice(cut) }
    },
  },
}

apply(ctx, { brainPort: 18774, desktopBar: false, barFactory: (status, dispatch, opts) => { voiceHandler = opts.onVoiceEvent; return barStub } })

const server = createServer(handler).listen(0, '127.0.0.1')
await once(server, 'listening')
const baseUrl = 'http://127.0.0.1:' + server.address().port

async function api(body) {
  const r = await fetch(baseUrl, body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : undefined)
  const v = await r.json()
  if (!r.ok || v.problem) throw Error(v.problem || 'HTTP ' + r.status)
  return v
}

async function waitFor(cond, label, ms = 25000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (cond()) return
    await delay(150)
  }
  throw Error('timeout waiting for ' + label + '\nbar events: ' + JSON.stringify(barEvents.slice(-12), null, 2))
}

try {
  const s0 = await api()
  await api({
    action: 'collab-start', mode: 'guide', consent: true,
    destination: JSON.stringify(s0.route),
  })
  assert.equal(clientSpawns, 1, 'persistent client spawned once')
  assert.equal(brainSpawns >= 1, true, 'brain started')

  await api({ action: 'collab-typed', text: '教我怎么用图层蒙版', drive: false })

  await waitFor(() =>
    barEvents.some(e => e.action === 'overlay' && e.overlay?.op === 'ellipse')
    && barEvents.some(e => e.action === 'overlay' && e.overlay?.op === 'arrow')
    && barEvents.some(e => e.action === 'overlay' && e.overlay?.op === 'caption' && e.overlay?.text?.includes('图层蒙版步骤'))
    && !barEvents.some(e => e.action === 'overlay' && e.overlay?.id === 'reply-card')
    && barEvents.some(e => e.action === 'reply' && e.result?.includes('先看屏幕右上角')),
    'draw overlays and screen text reply after first task',
  )
  await waitFor(async () => true, 'noop', 1)
  const startWait = Date.now()
  while (Date.now() - startWait < 15000) {
    const st = await api()
    if (st.collab && st.taskBusy === false) break
    await delay(150)
  }
  const st1 = await api()
  assert.equal(st1.collab, true, 'collaboration session stays active after task 1')
  assert.equal(st1.taskBusy, false, 'session idle after task 1')
  assert.equal(sawDrawPrompt, true, 'model prompt included draw capability instructions')

  await api({ action: 'collab-typed', text: '下一步该做什么', drive: false })
  await waitFor(() => barEvents.filter(e => e.action === 'reply' && e.result?.includes('第二步也完成了')).length >= 1, 'second reply')
  const startWait2 = Date.now()
  while (Date.now() - startWait2 < 15000) {
    const st = await api()
    if (st.taskBusy === false) break
    await delay(150)
  }
  assert.equal(clientSpawns, 1, 'second task reused the SAME persistent client (mixed turns in one session)')
  assert.equal(plannerCalls, 2)

  await api({ action: 'collab-end' })
  const sEnd = await api()
  assert.equal(sEnd.collab, false)
  assert.equal(sEnd.state, '空闲')
  console.log('collab e2e ok', { clientSpawns, plannerCalls, judgeCalls })
} finally {
  for (const fn of clean.reverse()) { try { fn?.() } catch {} }
  await delay(300)
  server.closeAllConnections(); server.close()
}
