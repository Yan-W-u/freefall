import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { detectFirstStep } from './prefix.js'

// Only these application identities can be launched from unfinished speech.
const apps = new Map([
  ['微信','wechat'], ['wechat','wechat'], ['weixin','wechat'],
  ['记事本','notepad'], ['notepad','notepad'], ['计算器','calc'], ['calculator','calc'],
  ['edge','edge'], ['微软edge','edge'], ['chrome','chrome'], ['谷歌浏览器','chrome'],
  ['vs code','code'], ['vscode','code'], ['visual studio code','code'],
])
export function liveCandidate(text) {
  const step = detectFirstStep(text)
  if (!step) return null
  if (step.kind === 'scroll') return { kind: 'scroll', target: step.target === '上' ? 'up' : 'down', phrase: step.phrase }
  const target = apps.get(step.target.toLowerCase())
  return target ? { kind: 'open', target, phrase: step.phrase } : null
}

export function isOnlyLiveStep(text, phrase) {
  const clean=String(text).trim().replace(/[。！!]+$/, '').trim()
  const open=clean.match(/^(?:帮我|请|麻烦)?(?:打开|启动|切到|切换到|进入)(.+)$/)
  if (open) return ('打开'+open[1].trim()).toLowerCase() === String(phrase).toLowerCase()
  const scroll=clean.match(/^(?:帮我|请)?(?:往|向)?(上|下)(?:翻|滚动|滑)(?:一页|一下|一点)?$/)
  return !!scroll && phrase === '往'+scroll[1]+'翻'
}

export function runLiveAction(step, context) {
  const exe = fileURLToPath(new URL('./FreefallBar.Live.exe', import.meta.url))
  const args = step.kind === 'open'
    ? ['--live-action', 'open', step.target]
    : ['--live-action', 'scroll', step.target, context.window, context.pid, context.bar]
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(Error('无法执行第一步')))
  })
}

// One action per utterance. A correction, stop, or a new utterance cancels the timer.
export function createLiveActions({ execute = runLiveAction, notify = () => {}, delay = 700,
  setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let active, timer, pending, completed
  const cancelTimer = () => { if (timer != null) clearTimer(timer); timer = undefined; pending = undefined }
  function end() { cancelTimer(); active = undefined }
  function partial(body) {
    if (!Number.isSafeInteger(body.id) || body.id < 1 || typeof body.text !== 'string') return
    if (active !== body.id) { end(); active = body.id; completed = undefined }
    if (!body.drive || completed) { cancelTimer(); return }
    const step = liveCandidate(body.text)
    const key = step && step.kind + ':' + step.target
    if (!step || (step.kind === 'scroll' && ![body.window,body.pid,body.bar].every(v => /^\d+$/.test(String(v))))) {
      cancelTimer(); return
    }
    if (pending === key) return
    cancelTimer()
    pending = key
    const id = active
    timer = setTimer(() => {
      timer = undefined; pending = undefined
      if (active !== id || completed) return
      // Reserve the utterance before starting the asynchronous OS action.
      const record = completed = { id, step, ok: false }
      record.promise = Promise.resolve().then(() => execute(step, body)).then(() => {
        record.ok = true
        if (active === id) notify('已执行第一步：' + step.phrase + ' · 继续说…')
      }, () => {
        if (active === id) notify('第一步未执行，请继续输入或手动提交。')
      })
    }, delay)
  }
  async function take(id, text) {
    const record = completed
    if (!record || record.id !== id) return null
    // Later clauses still require the normal confirmation.
    const step = liveCandidate(String(text).split(/然后|接着|再|[，。；、,.!?！？]/, 1)[0])
    if (!step || step.kind !== record.step.kind || step.target !== record.step.target) return null
    await record.promise
    if (!record.ok) return null
    const phrase = record.step.phrase
    return phrase
  }
  return { partial, end, take, dispose: end }
}
