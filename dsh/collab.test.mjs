import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { parseDrawLine, wireToOverlay, localOverlayCommand, DEFAULT_STYLE } from './draw-parse.js'
import { matchInstantAction, isHighRisk, localClauseReady, isConfirmWord, isFillerText, isSteerCommand } from './instant.js'
import { createCollaborator } from './collab.js'

// ---- draw parsing and coordinate mapping ----
assert.equal(parseDrawLine('circle 100 200 50 "图层蒙版" color=red keep')?.verb, 'circle')
assert.equal(parseDrawLine('rect 10 20 30 40 蓝色').verb, 'box')
assert.equal(parseDrawLine('ink arrow 0 10 40 80 "点这里"').x2, 40)
assert.equal(parseDrawLine('point #3 "按钮"')?.elementPoint, true)
assert.equal(parseDrawLine('pen 10 10 20 0 0 15')?.points.join(','), '10,10,30,10,30,25')

const mapped = wireToOverlay({
  line: 'circle 100 100 20 "这里"',
  region: [0, 0, 1920, 1080],
  frame: [1280, 720],
}, DEFAULT_STYLE)
assert.equal(mapped.op, 'ellipse')
assert.equal(Math.round(mapped.x), Math.round((100 - 20) * 1.5))
assert.equal(Math.round(mapped.w), 40 * 1.5)
assert.equal(mapped.text, '这里')

const elBox = wireToOverlay({ line: 'box #2 " Apply "', rect: [100, 200, 80, 30], region: [0, 0, 1920, 1080], frame: [1280, 720] }, DEFAULT_STYLE)
assert.equal(elBox.w, 120)
assert.equal(elBox.h, 45)

assert.deepEqual(localOverlayCommand('清除标注')?.action, 'clear')
assert.equal(localOverlayCommand('把背景颜色改成深蓝色')?.patch.bg, '#E62563EB')
assert.equal(localOverlayCommand('把文字改成黄色')?.patch.fg, '#FFD84D')
assert.equal(localOverlayCommand('字体大一点')?.patch.fontDelta, 4)
assert.equal(localOverlayCommand('把桌面背景换成蓝色'), null, 'wallpaper requests go to the model')

assert.equal(matchInstantAction('打开微信然后', { drive: true, partial: true })?.kind, 'open')
assert.equal(matchInstantAction('不要打开微信', { drive: true, partial: true }), null)
assert.equal(matchInstantAction('往下翻', { drive: false, partial: true }), null)
assert.equal(isHighRisk('把文件发给老板'), false)
assert.equal(isHighRisk('删除桌面上的所有文件'), true)
assert.equal(localClauseReady('总结一下当前屏幕上的内容'), true)
assert.equal(localClauseReady('帮我把那个'), false)

// ---- collaboration controller with fake client & timers ----
const sleep = ms => new Promise(r => setTimeout(r, ms))

function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  const written = []
  child.stdin = new Writable({ write(chunk, _enc, cb) { written.push(String(chunk)); cb() } })
  child.exitCode = null
  child.killed = false
  child.kill = () => { child.killed = true; child.exitCode = 0; child.emit('exit', 0); child.emit('close', 0); return true }
  child.line = l => child.stdout.write(l + '\n')
  child.tasks = () => written.map(s => JSON.parse(s)).filter(o => o.type === 'text').map(o => o.text)
  return child
}

function fixture(overrides = {}) {
  const children = [], overlays = [], notices = [], localCalls = []
  let judgeImpl = overrides.judge || (async () => null)
  const spawn = () => { const c = fakeChild(); children.push(c); return c }
  const publicRoute = r => ({ provider: r.provider, model: r.model })
  const settings = async () => ({ provider: 'test', model: 'vision' })
  const collab = createCollaborator({
    settings, publicRoute,
    ensureBrain: async () => ({ ownerToken: 'tok' }),
    ownerEnv: () => ({}),
    spawn, exe: 'fake-client.exe', url: 'ws://127.0.0.1:18770/v1/session',
    runLocal: async (step, ctx) => { localCalls.push({ step, ctx }) },
    sendOverlay: msg => overlays.push(msg),
    notify: (kind, data) => notices.push({ kind, ...data }),
    judge: (text, signal, ctxStr) => judgeImpl(text, signal, ctxStr),
    localDelay: 25, judgeMinInterval: 60,
    ...overrides.deps,
  })
  return {
    collab, children, overlays, notices, localCalls,
    setJudge(fn) { judgeImpl = fn },
    async boot(mode = 'drive') {
      const p = collab.start({ mode, consent: true, destination: JSON.stringify(publicRoute({ provider: 'test', model: 'vision' })) })
      await sleep(10)
      children.at(-1).line('FFSTATE ready')
      await p
      return children.at(-1)
    },
  }
}

// 1. Overlay-only voice commands never call the model or spawn tasks.
{
  const f = fixture()
  const c = await f.boot()
  const r1 = await f.collab.final({ id: 1, text: '把背景颜色改成深蓝色' })
  const r2 = await f.collab.final({ id: 2, text: '清除标注' })
  assert.equal(r1.handled, 'overlay')
  assert.equal(r2.handled, 'overlay')
  assert.equal(c.tasks().length, 0)
  assert.ok(f.overlays.some(o => o.op === 'style'))
  assert.ok(f.overlays.some(o => o.op === 'clear'))
  await f.collab.end('done')
}

// 2. Early instant app open during partial is NOT repeated on final or by model judge.
{
  const f = fixture()
  const c = await f.boot()
  f.collab.partial({ id: 1, text: '打开微信', drive: true }, { window: '10', pid: '20', bar: '30' })
  await sleep(60)
  assert.equal(f.localCalls.length, 1, 'local open executed during speech')
  assert.equal(c.tasks().length, 0, 'model did not start for pure instant open')
  await f.collab.final({ id: 1, text: '打开微信', drive: true })
  await sleep(20)
  assert.equal(f.localCalls.length, 1, 'no duplicate local open on final')
  assert.equal(c.tasks().length, 0, 'final pure instant step never sent to model')
  await f.collab.end()
}

// 3. Model early intent starts before speech ends; final tail is appended, not lost or duplicated.
{
  const f = fixture({
    judge: async text => ({ ready: true, confidence: 0.95, task: text, highRisk: false }),
  })
  const c = await f.boot()
  f.collab.partial({ id: 7, text: '总结一下当前窗口里的主要内容', drive: true })
  await sleep(520) // initial 380ms stability window + judge round trip
  assert.equal(c.tasks().length, 1, 'early task started while user was still speaking')
  assert.match(c.tasks()[0], /总结一下当前窗口里的主要内容/)
  assert.equal(f.collab.busy, true)

  // User finishes with more detail on the same utterance.
  await f.collab.final({ id: 7, text: '总结一下当前窗口里的主要内容并保存成一条笔记', drive: true })
  assert.equal(c.tasks().length, 1, 'continuation waits for the early task instead of restarting blindly')
  c.line('FFSTATE idle')
  await sleep(320)
  assert.equal(c.tasks().length, 2, 'queued continuation flushed when early task went idle')
  assert.match(c.tasks()[1], /保存成一条笔记/)
  assert.match(c.tasks()[1], /不要重复/)
  assert.equal(f.children.length, 1, 'same persistent client across early start and continuation')
  await f.collab.end()
}

// 4. High-risk voice instruction holds until explicit confirmation.
{
  const f = fixture()
  const c = await f.boot()
  await f.collab.final({ id: 1, text: '删除桌面上的所有文件' })
  assert.equal(c.tasks().length, 0, 'high-risk partial never auto-executes')
  await f.collab.final({ id: 2, text: '取消' })
  assert.equal(c.tasks().length, 0)
  await f.collab.final({ id: 3, text: '删除桌面上的所有文件' })
  await f.collab.final({ id: 4, text: '确认执行' })
  await sleep(10)
  assert.equal(c.tasks().length, 1)
  assert.match(c.tasks()[0], /删除桌面上的所有文件/)
  await f.collab.end()
}

// 5. Mixed text & voice in one session: typed follow-up queues while busy, correction steers immediately.
{
  const f = fixture()
  const c = await f.boot('drive')
  await f.collab.typed('整理当前页面内容')
  assert.equal(c.tasks().length, 1)
  await f.collab.final({ id: 10, text: '顺便把结果翻译成英文' })
  assert.equal(c.tasks().length, 1, 'non-correction voice while busy is queued')
  await f.collab.typed('改成只保留标题')
  await sleep(10)
  assert.equal(c.tasks().length, 2, 'correction steers immediately via persistent stdin')
  assert.match(c.tasks()[1], /改成只保留标题/)
  // Stop cancels the queued follow-up too.
  f.collab.stopTask()
  c.line('FFSTATE idle')
  await sleep(300)
  assert.equal(c.tasks().length, 2, 'no stale queued task after stop')
  await f.collab.end()
}

// 6. Skydive-style transient captions: unresolved element refs never draw at (0,0),
// replies follow the last pointed target, expire quickly and dedupe.
{
  assert.equal(wireToOverlay({ line: 'point #3 "按钮"', rect: null, region: [0, 0, 1500, 900], frame: [1000, 600] }), null)
  assert.equal(wireToOverlay({ line: 'arrow #2 "这里"', rect: null, region: [0, 0, 1500, 900], frame: [1000, 600] }), null)
  assert.equal(wireToOverlay({ line: 'label #5 "标签"', rect: null, region: [0, 0, 1500, 900], frame: [1000, 600] }), null)
  const ans = wireToOverlay({ line: 'answer 这是说明', rect: null, region: [0, 0, 1500, 900], frame: [1000, 600] })
  assert.equal(ans.op, 'caption')
  assert.equal('x' in ans, false, 'answer without pos omits x so Overlay uses subtitle band, not corner')
  assert.ok(ans.ttl <= 10000 && ans.keep === false)

  const f = fixture()
  await f.boot('guide')
  const c = f.children.at(-1)
  c.line('FFOVERLAY ' + JSON.stringify({ line: 'point 333 200 "蒙版按钮"', rect: null, region: [0, 0, 1500, 900], frame: [1000, 600] }))
  c.line('say: 先点图层蒙版按钮')
  await sleep(10)
  const caps = f.overlays.filter(o => o.op === 'caption')
  assert.equal(caps.length, 1)
  assert.ok(Math.abs(caps[0].x - 499.5) < 2 && Math.abs(caps[0].y - 300) < 2, 'caption anchors at pointed target')
  assert.ok(caps[0].ttl >= 4000 && caps[0].ttl <= 13000 && !caps[0].keep, 'caption expires shortly')
  assert.ok(!f.overlays.some(o => o.op === 'answer' || o.id === 'reply-card'), 'no fixed reply-card drawn')

  // Identical immediate repeat is deduped (no double caption, no double TTS notify).
  c.line('say: 先点图层蒙版按钮')
  await sleep(10)
  assert.equal(f.overlays.filter(o => o.op === 'caption').length, 1)
  assert.equal(f.notices.filter(n => n.kind === 'reply').length, 1)

  // Different reply after target pointer still follows target (smart offset in Overlay).
  c.line('say: 点完之后会出现黑色遮罩')
  await sleep(10)
  const caps2 = f.overlays.filter(o => o.op === 'caption')
  assert.equal(caps2.length, 2)
  assert.ok(Number.isFinite(caps2[1].x))
  await f.collab.end()
}

// 7. Noise resistance: strict confirm words, filler gating (voice only), partial stability timer.
{
  assert.equal(isConfirmWord('对'), false)
  assert.equal(isConfirmWord('可以'), false)
  assert.equal(isConfirmWord('是的'), false)
  assert.equal(isConfirmWord('继续'), false)
  assert.equal(isConfirmWord('确认执行'), true)
  assert.equal(isConfirmWord('确认'), true)
  assert.equal(isFillerText('嗯'), true)
  assert.equal(isFillerText('谢谢'), true)
  assert.equal(isFillerText('停止'), false)
  assert.equal(isFillerText('取消'), false)
  assert.equal(isFillerText('打开记事本'), false)

  // Risky voice command holds; surrounding speech "对" / "嗯" must NOT confirm it.
  const f = fixture({ localDelay: 80 })
  const c = await f.boot('drive')
  const risk = await f.collab.final({ id: 1, text: '删除桌面上的所有文件' })
  assert.equal(risk.handled, 'risk-hold')
  const rNo1 = await f.collab.final({ id: 2, text: '对' })
  assert.notEqual(rNo1.handled, 'confirmed')
  const rNo2 = await f.collab.final({ id: 3, text: '嗯' })
  assert.equal(rNo2.handled, 'risk-unconfirmed')
  assert.equal(c.tasks().length, 0, 'ambient speech must never execute held risky command')
  const rOk = await f.collab.final({ id: 4, text: '确认执行' })
  assert.equal(rOk.handled, 'confirmed', 'explicit 确认执行 still works')

  // Semantic model gate (no keyword blocking):
  // - background speech from others is ignored without model task
  // - colloquial urge "愣着干啥呢" is KEPT verbatim and routed with context
  // - colloquial task "那个..." keeps every word
  const f2 = fixture({
    judge: async (t, signal, ctxStr) => {
      assert.ok(typeof ctxStr === 'string' && ctxStr.includes('助手当前'), 'judge receives conversation context')
      if (t === '晚上吃啥去啊') return { toAssistant: false, kind: 'background', ready: false, confidence: 0.95, highRisk: false }
      if (t === '愣着干啥呢') return { toAssistant: true, kind: 'chat', ready: false, confidence: 0.9, highRisk: false }
      return { toAssistant: true, kind: 'task', ready: true, confidence: 0.95, highRisk: false }
    },
  })
  await f2.boot('guide')
  const bg = await f2.collab.final({ id: 10, text: '晚上吃啥去啊' })
  assert.equal(bg.handled, 'ignored-background')
  assert.equal(f2.children.at(-1).tasks().length, 0, 'background speech never reaches executor')

  const urge = await f2.collab.final({ id: 11, text: '愣着干啥呢' })
  assert.equal(urge.handled, 'conversational')
  const tasksAfterUrge = f2.children.at(-1).tasks()
  assert.equal(tasksAfterUrge.length, 1)
  assert.ok(tasksAfterUrge[0].includes('语音原文：“愣着干啥呢”'), 'colloquial words kept verbatim')

  f2.children.at(-1).line('FFSTATE idle')
  await sleep(300)
  const cmd = await f2.collab.final({ id: 12, text: '那个帮我把当前窗口总结一下' })
  assert.equal(cmd.handled, 'task')
  assert.ok(f2.children.at(-1).tasks()[1].includes('那个帮我把当前窗口总结一下'))

  // Judge timeout/failure fails open to original text (never silently eats commands).
  const fOpen = fixture({ judge: async () => null })
  await fOpen.boot('guide')
  const fo = await fOpen.collab.final({ id: 20, text: '嗯那个随便帮我看看屏幕' })
  assert.equal(fo.handled, 'task')
  assert.ok(fOpen.children.at(-1).tasks()[0].includes('嗯那个随便帮我看看屏幕'))
  await f2.collab.end(); await fOpen.collab.end()

  // Local partial instant stability: changing partial text resets the timer.
  const f3 = fixture({ deps: { localDelay: 100 } })
  await f3.boot('drive')
  f3.collab.partial({ id: 1, text: '打开记事本', drive: true })
  await sleep(50)
  f3.collab.partial({ id: 1, text: '打开记事本然后', drive: true }) // extends/changes -> resets timer
  await sleep(70) // >50ms from first but <100ms from change -> must NOT have fired yet
  assert.equal(f3.localCalls.length, 0, 'partial local action does not fire while transcript is still changing')
  f3.collab.partial({ id: 1, text: '打开记事本', drive: true })
  await sleep(150) // now stable for full localDelay
  assert.equal(f3.localCalls.length, 1, 'stable partial executes after settle window')
  await f3.collab.end()
}

// 8. Background chatter ("不是吧", "别怕") must not interrupt a running task; deliberate voice correction does.
{
  assert.equal(isSteerCommand('不是吧'), false)
  assert.equal(isSteerCommand('别'), false)
  assert.equal(isSteerCommand('别怕'), false)
  assert.equal(isSteerCommand('不要点确定，改成点取消'), true)
  assert.equal(isSteerCommand('改成只保留标题'), true)

  const f = fixture()
  const c = await f.boot('drive')
  await f.collab.typed('帮我在当前页面搜索资料')
  assert.equal(c.tasks().length, 1)
  await f.collab.final({ id: 30, text: '不是吧' })
  await f.collab.final({ id: 31, text: '别怕' })
  await sleep(20)
  assert.equal(c.tasks().length, 1, 'background chatter while busy is queued, never interrupts/steers the running task')
  await f.collab.final({ id: 32, text: '不要点确定，改成点取消' })
  await sleep(20)
  assert.equal(c.tasks().length, 2, 'deliberate voice correction steers immediately')
  assert.match(c.tasks()[1], /最新纠正：“不要点确定，改成点取消”/)
  await f.collab.end()
}

console.log('collab and overlay tests ok')
