import { createInterface } from 'node:readline'
import { localOverlayCommand, wireToOverlay, DEFAULT_STYLE } from './draw-parse.js'
import {
  CORRECTION, isSteerCommand, isHighRisk, isStopCommand, isMicOffCommand, isConfirmWord, isCancelWord, isFillerText, isAmbiguousAck,
  matchInstantAction, onlyCompletedInstant, localClauseReady,
} from './instant.js'

const GUIDANCE =
  '\n\n（实时协作约定：用简体中文，像面对面教学一样说话。文字说明务必简短（一两句话），优先用一句 say 直接回答；' +
  '讲某个按钮或位置在哪时，先用 point X Y、circle X Y R、box X Y W H 或 arrow 用当前截图的像素坐标指出位置，紧跟一句简短 label 或 say 说明，文字会自动出现在位置旁边并在几秒后消失。' +
  '不要写长篇 card 或固定位置大卡片，不要反复重画同一个标注。点击按钮时点按钮文字或图标自身的中心，不要点到它左侧或右侧相邻的小图标上。叠加层上的标注不是应用内容，不要读它或点它。）'

function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i++
  return i
}

function cleanEarlyTask(text) {
  return String(text || '')
    .trim()
    .replace(/(?:然后|接着|顺便|再)\s*$/, '')
    .replace(/[，、,；\s]+$/, '')
    .trim()
}

// Continuous collaboration session manager. Keeps one persistent Rust client
// attached to one brain session, accepts overlapping voice partials/finals and
// typed text, and executes confident low-risk intent before speech ends.
export function createCollaborator(deps) {
  const {
    settings, publicRoute, ensureBrain, ownerEnv, spawn, exe, url,
    runLocal, sendOverlay = () => {}, notify = () => {},
    judge = async () => null,
    now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout,
    localDelay = 950, judgeMinInterval = 1100, seconds = 1800,
  } = deps

  let active = false, mode = 'drive', busy = false, ready = false
  let child = null, childReadyPromise = null, gen = 0
  let routeRaw = null, routePublic = null, brainEntry = null
  let queue = [], startupQueue = [], pendingRisky = '', lastUserText = '', lastReply = '', lastError = '', outputLog = ''
  let guidanceSent = false, riskyCardId = 'risky-prompt'
  let lastAnchor = null, lastCaptionText = '', lastCaptionAt = 0
  const style = { ...DEFAULT_STYLE }
  const utterances = new Map()

  function appendLog(s) { outputLog = (outputLog + s).slice(-8000) }

  function publishState() {
    notify('state', { active, busy, mode, lastReply, error: lastError, queued: queue.length })
  }

  function freshAnchor() {
    if (!lastAnchor || now() - lastAnchor.at > 12000) return null
    return lastAnchor
  }

  function trackAnchor(msg) {
    if (!msg) return
    const t = now()
    if (msg.op === 'point' || msg.op === 'label' || msg.op === 'text') {
      if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) lastAnchor = { x: msg.x, y: msg.y, w: 0, h: 0, at: t }
    } else if (msg.op === 'arrow' || msg.op === 'line') {
      if (Number.isFinite(msg.x2) && Number.isFinite(msg.y2)) lastAnchor = { x: msg.x2, y: msg.y2, w: 0, h: 0, at: t }
    } else if (msg.op === 'box' || msg.op === 'ellipse' || msg.op === 'highlight') {
      if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
        lastAnchor = { x: msg.x, y: msg.y, w: Number(msg.w) || 0, h: Number(msg.h) || 0, at: t }
      }
    } else if (msg.op === 'step') {
      if (Number.isFinite(msg.x) && Number.isFinite(msg.y)) lastAnchor = { x: msg.x, y: msg.y, w: 24, h: 24, at: t }
    }
  }

  // Skydive-style reply: a single short-lived caption placed next to the last
  // pointed/circled target (or bottom-center subtitle band if no recent target),
  // replacing the previous caption and expiring automatically. Never fixed corner cards.
  function replyToUser(text, { speak = true, bg, fg, anchor = null } = {}) {
    text = String(text || '').trim()
    if (!text) return
    const stamp = now()
    if (text === lastCaptionText && stamp - lastCaptionAt < 3000) return
    lastCaptionText = text
    lastCaptionAt = stamp
    lastReply = text

    const a = anchor || freshAnchor()
    const msg = {
      op: 'caption', id: 'caption-main', text,
      bg: bg || style.bg, fg: fg || style.fg,
      fontSize: style.fontSize, color: style.accent,
      ttl: Math.min(12000, Math.max(4800, Math.round(3800 + text.length * 115))),
      keep: false,
    }
    if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) {
      msg.x = a.x; msg.y = a.y
      if (a.w) msg.w = a.w
      if (a.h) msg.h = a.h
    }
    sendOverlay(msg)
    notify('reply', { result: text, speak })
    publishState()
  }

  function clearRisky() {
    pendingRisky = ''
    sendOverlay({ op: 'erase', targetId: riskyCardId })
  }

  function cancelUtteranceTimers(u) {
    if (!u) return
    if (u.localTimer != null) { clearTimer(u.localTimer); u.localTimer = null }
    u.localTimerText = ''
    if (u.judgeTimer != null) { clearTimer(u.judgeTimer); u.judgeTimer = null }
    u.pendingKey = ''
    u.judgeTimerAt = 0
    if (u.judgeAbort) { try { u.judgeAbort.abort() } catch {} u.judgeAbort = null }
  }

  function cancelAllTimers() {
    for (const u of utterances.values()) cancelUtteranceTimers(u)
  }

  function writeClient(obj) {
    if (!child?.stdin || child.exitCode !== null) return false
    try { child.stdin.write(JSON.stringify(obj) + '\n'); return true } catch { return false }
  }

  function sendTaskToClient(text) {
    if (!writeClient({ type: 'text', text })) return false
    busy = true
    publishState()
    return true
  }

  function deliverTask(text, { allowSteer = true, fromVoice = false, forceSteer = false } = {}) {
    text = String(text || '').trim()
    if (!active || !text) return
    lastError = ''
    if (busy) {
      const steerMatch = fromVoice ? isSteerCommand(text) : CORRECTION.test(text)
      if (allowSteer && (forceSteer || steerMatch) && !isHighRisk(text)) {
        const steer = `用户正在实时协作中调整刚才的任务。上一条需求：“${lastUserText || '见上文'}”。\n用户最新纠正：“${text}”。\n请按最新纠正立即调整执行，仍然有效的已完成步骤不要重复。`
        sendTaskToClient(steer + (guidanceSent ? '' : GUIDANCE))
        guidanceSent = true
        replyToUser('收到，按你的纠正调整中。', { speak: false })
        return
      }
      if (queue.length < 6) queue.push(text)
      else { queue.shift(); queue.push(text) }
      notify('notice', { result: `已记下后续指令（${queue.length} 条），当前步骤完成后自动接着做。` })
      publishState()
      return
    }
    if (!ready) {
      if (startupQueue.length < 8) startupQueue.push(text)
      else { startupQueue.shift(); startupQueue.push(text) }
      lastUserText = text
      notify('notice', { result: `会话还在启动（本地意图已收到），就绪后自动执行：${text.slice(0, 40)}` })
      return
    }
    const body = text + (guidanceSent ? '' : GUIDANCE)
    guidanceSent = true
    lastUserText = text
    sendTaskToClient(body)
  }

  function flushQueue() {
    if (!active || !ready || busy || !queue.length) return
    const batch = queue.splice(0, 4)
    const combined = batch.length === 1
      ? batch[0]
      : '用户在实时协作中连续补充了以下指令，请结合上文按顺序完成（已完成的步骤不要重复）：\n'
        + batch.map((t, i) => `${i + 1}. ${t}`).join('\n')
    lastUserText = batch.join('；')
    sendTaskToClient(combined + (guidanceSent ? '' : GUIDANCE))
    guidanceSent = true
  }

  function applyLocalOverlay(cmd) {
    if (!cmd) return false
    if (cmd.action === 'clear') {
      sendOverlay({ op: 'clear' })
      notify('notice', { result: cmd.label })
      return true
    }
    if (cmd.action === 'hide-marks') { sendOverlay({ op: 'hide' }); notify('notice', { result: cmd.label }); return true }
    if (cmd.action === 'show-marks') { sendOverlay({ op: 'show' }); notify('notice', { result: cmd.label }); return true }
    if (cmd.action === 'style') {
      const p = cmd.patch || {}
      if (p.bg) style.bg = p.bg
      if (p.fg) style.fg = p.fg
      if (p.fontSize) style.fontSize = Math.min(48, Math.max(12, p.fontSize))
      else if (p.fontDelta) style.fontSize = Math.min(48, Math.max(12, style.fontSize + p.fontDelta))
      sendOverlay({ op: 'style', bg: style.bg, fg: style.fg, fontSize: style.fontSize, accent: style.accent })
      notify('notice', { result: `${cmd.label}（背景已更新、文字颜色/字号生效，后续标注同步使用）` })
      return true
    }
    return false
  }

  function stopTask() {
    queue = []
    clearRisky()
    cancelAllTimers()
    writeClient({ type: 'stop' })
    busy = false
    notify('reply', { result: '已停下当前操作，实时聆听继续保持。', speak: false })
    publishState()
  }

  async function handleInstruction(text, { utterance = null, drive = true, context = {}, fromVoice = false } = {}) {
    text = String(text || '').trim()
    if (!text || !active) return { handled: false }
    if (utterance?.cancelled) return { handled: true }

    const overlayCmd = localOverlayCommand(text)
    if (overlayCmd) { applyLocalOverlay(overlayCmd); return { handled: 'overlay' } }
    if (isMicOffCommand(text)) {
      notify('mic-off', { result: '麦克风已暂停（实时协作会话还在，可直接打字或点麦克风继续说话）。' })
      return { handled: 'mic' }
    }
    if (isStopCommand(text)) { stopTask(); return { handled: 'stop' } }

    // Voice confirmation for a risky instruction held back by the safety gate.
    if (pendingRisky) {
      if (isConfirmWord(text)) {
        const confirmed = pendingRisky
        clearRisky()
        deliverTask(confirmed, { allowSteer: false })
        return { handled: 'confirmed' }
      }
      if (isCancelWord(text)) {
        clearRisky()
        replyToUser('已取消这条指令，麦克风继续听着。', { card: true, speak: false })
        return { handled: 'cancelled' }
      }
      // Ambiguous short acknowledgments ("对", "嗯", "可以") must never execute or
      // spawn a side task while a risky command is waiting for explicit approval.
      if (isAmbiguousAck(text) || isFillerText(text)) {
        notify('notice', { result: '待确认的高风险指令未执行：请明确说“确认执行”继续，或说“取消”放弃。' })
        return { handled: 'risk-unconfirmed' }
      }
    }
    if (drive && isHighRisk(text)) {
      pendingRisky = text
      sendOverlay({
        op: 'answer', id: riskyCardId, text: `高风险指令待确认\n${text}\n\n说“确认执行”继续，说“取消”放弃`,
        bg: '#E67A1F2B', fg: '#FFF8F8', fontSize: Math.max(20, style.fontSize), color: '#FF6B6B', width: 2, ttl: 0, keep: true,
      })
      notify('reply', { result: `这条指令涉及删除、发送或付款等风险，暂未执行。说“确认执行”继续，说“取消”放弃。原文：${text}`, speak: false })
      return { handled: 'risk-hold' }
    }

    // Pure single local action: run now if its partial timer has not fired yet,
    // otherwise report what was already executed during speech.
    const doneMap = utterance?.localDone || new Map()
    const pureStep = matchInstantAction(text, { drive, partial: false })
    if (pureStep && !doneMap.has(pureStep.stepKey)) {
      try {
        await runLocal(pureStep, context)
        doneMap.set(pureStep.stepKey, pureStep.phrase)
        if (utterance) utterance.localDone = doneMap
        replyToUser(`已完成：${pureStep.phrase}`, { card: false, speak: false })
        return { handled: 'instant' }
      } catch { /* fall through to model */ }
    }
    if (onlyCompletedInstant(text, new Set(doneMap.keys()))) {
      const phrase = [...doneMap.values()][0] || '指令'
      replyToUser(`已完成：${phrase}`, { card: false, speak: false })
      sendOverlay({ op: 'status', text: `已完成：${phrase}`, ttl: 3000 })
      return { handled: 'instant' }
    }

    let task = text
    if (doneMap.size) {
      const steps = [...doneMap.values()].join('、')
      task = `${text}\n（提示：说话期间本机已直接执行“${steps}”，请不要重复执行这一步，直接接着后续需求做。）`
    }

    if (utterance?.earlyStarted) {
      const early = utterance.earlyText
      const norm = s => s.replace(/[\s。！!，,]/g, '')
      if (norm(text) === norm(early)) {
        notify('notice', { result: '已在提前执行这条指令，继续听你说…' })
        return { handled: 'already-early' }
      }
      // The rest of the sentence (or a wording correction) completed after
      // early start. Queue the full context so no spoken tail is lost.
      const continuation = `用户前面那句话在还没说完时就已提前开始执行（当时片段为“${early}”）。用户随后完整说的是：“${text}”。\n`
        + '请以完整说法为准，结合当前屏幕和上文完成剩余或修正的部分；已经做过的第一步和已输入的内容不要重复。'
      const steerMatch = fromVoice ? isSteerCommand(text) : CORRECTION.test(text)
      if (steerMatch && commonPrefix(text, early) < Math.min(4, early.length / 2)) {
        deliverTask(continuation, { allowSteer: true, fromVoice })
      } else {
        queue.push(continuation)
        setTimer(() => flushQueue(), 120)
      }
      publishState()
      return { handled: 'early-continued' }
    }

    deliverTask(task, { fromVoice })
    return { handled: 'task' }
  }

  function scheduleJudge(u, bodyContext) {
    if (!active || u.cancelled || u.ended || u.earlyStarted) return
    const t = u.text.trim()
    if (t.length < 4 || isHighRisk(t) || isStopCommand(t) || localOverlayCommand(t)) return
    // Instant-only clauses are already handled locally; no need to burn model calls.
    const nowMs = now()
    const sinceJudge = nowMs - (u.lastJudgeAt || 0)
    const grewEnough = u.lastJudgeText && t.length - u.lastJudgeText.length >= 7
    if (sinceJudge < judgeMinInterval && !grewEnough && !/[，。；,;]/.test(t.slice(Math.max(0, (u.lastJudgeText || '').length - 1)))) {
      return
    }
    const targetAt = nowMs + (u.lastJudgeAt ? Math.max(150, judgeMinInterval - sinceJudge) : 380)
    if (u.judgeTimer != null && u.judgeTimerAt && u.judgeTimerAt <= targetAt) return
    if (u.judgeTimer != null) { clearTimer(u.judgeTimer); u.judgeTimer = null }
    u.judgeTimerAt = targetAt
    u.judgeTimer = setTimer(() => {
      u.judgeTimer = null
      u.judgeTimerAt = 0
      runJudge(u, bodyContext)
    }, Math.max(10, targetAt - now()))
  }

  async function runJudge(u, bodyContext) {
    if (!active || u.cancelled || u.ended || u.earlyStarted || busy || !ready) return
    const inputText = cleanEarlyTask(u.text)
    if (inputText.length < 4) return
    if (u.judgeAbort) { try { u.judgeAbort.abort() } catch {} }
    const ac = new AbortController()
    u.judgeAbort = ac
    u.lastJudgeAt = now()
    u.lastJudgeText = u.text
    let result = null
    try { result = await judge(inputText, ac.signal, convoContext()) } catch { result = null }
    if (ac.signal.aborted || !active || u.cancelled || u.ended || u.earlyStarted) return
    // Guard against speech recognition revising the earlier words while judging.
    const latest = cleanEarlyTask(u.text)
    const prefix = commonPrefix(latest, inputText)
    if (prefix < Math.min(4, Math.floor(inputText.length * 0.5)) || isHighRisk(latest) || NEGATIVE.test(latest)) return

    const confidentModel = result && result.toAssistant !== false && result.ready && result.confidence >= 0.78 && !result.highRisk
    const fallbackReady = !result && localClauseReady(latest) && (now() - u.firstSeenAt >= 1200)
    if (!confidentModel && !fallbackReady) return
    if (busy || !active || u.cancelled) return

    const chosen = cleanEarlyTask(u.text)
    if (chosen.length < 4) return
    u.earlyStarted = true
    u.earlyText = chosen
    u.earlyAt = now()
    const note = u.localDone?.size
      ? `\n（提示：以下“${[...u.localDone.values()].join('、')}”已在本机直接完成，不要重复；继续做剩余部分。）` : ''
    lastUserText = chosen
    guidanceSent = true
    notify('notice', { result: `提前理解意图，已开始：${chosen}` })
    sendTaskToClient(chosen + note + GUIDANCE)
  }
  const NEGATIVE = /(不要|别打开|别做|算了|取消)/

  function getUtterance(id) {
    let u = utterances.get(id)
    if (!u) {
      u = {
        id, text: '', firstSeenAt: now(), localDone: new Map(), localTimer: null, pendingKey: '',
        judgeTimer: null, judgeTimerAt: 0, judgeAbort: null, lastJudgeAt: 0, lastJudgeText: '',
        earlyStarted: false, earlyText: '', cancelled: false, ended: false,
      }
      utterances.set(id, u)
      if (utterances.size > 40) {
        const firstKey = utterances.keys().next().value
        const old = utterances.get(firstKey)
        cancelUtteranceTimers(old)
        utterances.delete(firstKey)
      }
    }
    return u
  }

  function partial(body, bodyContext = {}) {
    if (!active) return
    const id = Number(body?.id)
    const text = String(body?.text || '').trim()
    if (!Number.isSafeInteger(id) || id < 1 || !text) return
    // A new utterance beginning supersedes timers of older unfinished partials.
    if (lastPartialId && lastPartialId !== id) {
      const prev = utterances.get(lastPartialId)
      if (prev && !prev.ended) { prev.ended = true; cancelUtteranceTimers(prev) }
    }
    lastPartialId = id
    const u = getUtterance(id)
    if (u.cancelled || u.ended) return
    u.text = text

    if (isStopCommand(text)) {
      u.cancelled = true
      cancelUtteranceTimers(u)
      stopTask()
      return
    }
    if (isMicOffCommand(text)) return

    const drive = body.drive !== undefined ? !!body.drive : mode === 'drive'
    const step = matchInstantAction(text, { drive, partial: true })
    if (step) {
      // Stability window: any change in partial transcript resets the timer, so
      // noisy shifting fragments never fire an app/scroll action mid-sentence.
      if (u.localTimerText !== text) {
        if (u.localTimer != null) clearTimer(u.localTimer)
        u.localTimer = null
        u.localTimerText = text
      }
      if (!u.localDone.has(step.stepKey) && u.localTimer == null) {
        const snapshot = text, stepKey = step.stepKey
        u.localTimer = setTimer(async () => {
          u.localTimer = null
          u.localTimerText = ''
          if (!active || u.cancelled || u.ended || u.text !== snapshot) return
          const current = matchInstantAction(u.text, { drive, partial: true })
          if (!current || current.stepKey !== stepKey || u.localDone.has(current.stepKey)) return
          u.localDone.set(current.stepKey, current.phrase)
          try {
            await runLocal(current, bodyContext)
            notify('notice', { result: `已直接执行：${current.phrase} · 继续说…` })
          } catch {
            notify('notice', { result: `本机未能直接完成“${current.phrase}”，说完后会交给模型处理。` })
          }
        }, localDelay)
      }
      // Pure single local step is fully handled locally; never also early-start
      // a model run for it. Later clauses ("打开微信然后...") may still use judge.
      if (onlyCompletedInstant(text, new Set([step.stepKey]))) return
    }
    scheduleJudge(u, bodyContext)
  }

  function convoContext() {
    const parts = [busy
      ? `助手当前正在执行任务：“${String(lastUserText || '').slice(0, 60)}”。`
      : '助手当前空闲，没有正在执行的任务。']
    if (lastReply) parts.push(`助手上一轮说过：“${String(lastReply).slice(0, 90)}”。`)
    if (pendingRisky) parts.push('屏幕当前有一条待确认的高风险操作提示卡。')
    return parts.join(' ')
  }

  function isImmediateVoiceControl(text, drive) {
    if (isStopCommand(text) || isMicOffCommand(text) || localOverlayCommand(text)) return true
    if (drive && isHighRisk(text)) return true
    if (pendingRisky && (isConfirmWord(text) || isCancelWord(text))) return true
    return false
  }

  // Model-based semantic gate instead of keyword blacklists: keeps colloquial
  // words ("愣着干啥呢", "那个...") intact, ignores speech from nearby people.
  async function routeVoiceByMeaning(text, u, drive, bodyContext) {
    const ac = new AbortController()
    const t = setTimer(() => ac.abort(), 4800)
    let j = null
    try { j = await judge(text, ac.signal, convoContext()) } catch { j = null }
    finally { clearTimer(t) }
    if (!active) return { handled: false }

    if (j && j.toAssistant === false) {
      notify('notice', { result: `已忽略背景人声（未执行）：“${text.slice(0, 32)}${text.length > 32 ? '…' : ''}”` })
      return { handled: 'ignored-background' }
    }
    if (j && j.kind !== 'task' && j.ready === false) {
      // Directed at assistant (question / urge / answering a question). Forward
      // with explicit context note and verbatim text; never strip words.
      const wrapped = `（实时语音对话输入：下面一句是麦克风听到的语音原文，结合当前对话上下文理解用户意图并回应。`
        + `如果用户在回答你刚才的问题或让你做选择，请正常执行对应操作；如果是催你干活（如“愣着干啥呢”），请继续推进正在做的事并用一句简短 say 回应；`
        + `如果是普通提问或闲聊，只用一句简短 say 回答，不要乱点屏幕；只有当你判断它其实是周围旁人互相对话、和助手完全无关时，才直接 done 不执行任何操作。）\n`
        + `语音原文：“${text}”`
      deliverTask(wrapped, { allowSteer: true, forceSteer: busy, fromVoice: false })
      return { handled: 'conversational' }
    }
    // Task directed at assistant, or judge timed out (fail-open): pass original text untouched.
    return handleInstruction(text, { utterance: u, drive, context: bodyContext, fromVoice: true })
  }

  async function final(body, bodyContext = {}) {
    if (!active) return { handled: false }
    const id = Number(body?.id)
    const text = String(body?.text || '').trim()
    if (!Number.isSafeInteger(id) || id < 1 || !text) return { handled: false }
    const u = getUtterance(id)
    cancelUtteranceTimers(u)
    u.ended = true
    if (lastPartialId === id) lastPartialId = 0
    if (u.cancelled) return { handled: 'cancelled' }
    u.text = text
    const drive = body?.drive !== undefined ? !!body.drive : mode === 'drive'
    if (u.earlyStarted || isImmediateVoiceControl(text, drive) || matchInstantAction(text, { drive, partial: false })) {
      return handleInstruction(text, { utterance: u, drive, context: body || {}, fromVoice: true })
    }
    return routeVoiceByMeaning(text, u, drive, body || {})
  }

  function handleClientLine(line, myGen) {
    if (myGen !== gen || !active) return
    appendLog(line + '\n')
    if (line === 'FFSTATE ready') {
      ready = true
      readyResolve?.()
      readyResolve = null
      busy = false
      publishState()
      if (startupQueue.length) {
        const batch = startupQueue.splice(0, 4)
        const combined = batch.length === 1 ? batch[0]
          : '用户在实时协作启动期间说了以下指令，请按顺序完成：\n' + batch.map((t, i) => `${i + 1}. ${t}`).join('\n')
        lastUserText = batch.join('；')
        sendTaskToClient(combined + (guidanceSent ? '' : GUIDANCE))
        guidanceSent = true
      }
      return
    }
    if (line === 'FFSTATE busy') { busy = true; publishState(); return }
    if (line === 'FFSTATE idle') {
      busy = false
      publishState()
      setTimer(() => flushQueue(), 220)
      return
    }
    if (line === 'FFRESULT done') { setTimer(() => flushQueue(), 200); return }
    if (line === 'FFRESULT stopped') { setTimer(() => flushQueue(), 200); return }
    if (line.startsWith('say: ')) {
      const text = line.slice(5).trim()
      if (text) replyToUser(text, { card: false, speak: true })
      return
    }
    if (line.startsWith('FFOVERLAY ')) {
      try {
        const msg = wireToOverlay(JSON.parse(line.slice(10)), style)
        if (msg) {
          if (msg.op === 'caption') {
            // Model's own caption/answer/card: attach recent target anchor when no explicit coords.
            replyToUser(msg.text, {
              speak: false,
              anchor: Number.isFinite(msg.x) && Number.isFinite(msg.y) ? { x: msg.x, y: msg.y, w: 0, h: 0 } : null,
            })
          } else {
            trackAnchor(msg)
            sendOverlay(msg)
          }
        }
      } catch { /* malformed overlay payload: ignore */ }
      return
    }
    if (line.startsWith('FFERROR ')) {
      lastError = line.slice(8).trim()
      notify('notice', { result: '模型提示：' + lastError })
      publishState()
    }
  }
  let readyResolve = null, lastPartialId = 0

  async function start(body) {
    const m = body.mode === 'guide' ? 'guide' : 'drive'
    const r = await settings()
    const pub = publicRoute(r)
    if (body.consent !== true || body.destination !== JSON.stringify(pub)) {
      throw Error('请先确认实时协作的模型与共享范围')
    }
    if (active) {
      if (mode === m && routePublic && JSON.stringify(routePublic) === JSON.stringify(pub) && child && child.exitCode === null) {
        return { active: true, mode, reused: true }
      }
      await end('切换实时协作配置')
    }
    const myGen = ++gen
    active = true; mode = m; busy = false; ready = false
    queue = []; startupQueue = []; pendingRisky = ''; lastReply = ''; lastError = ''; outputLog = ''
    lastAnchor = null; lastCaptionText = ''; lastCaptionAt = 0
    guidanceSent = false; lastPartialId = 0
    routeRaw = r; routePublic = pub
    utterances.clear()
    publishState()

    try {
      brainEntry = await ensureBrain(routeRaw)
      if (!active || myGen !== gen) throw Error('实时协作已取消')
      const args = ['--brain', url, '--mode', mode, '--yes', '--interactive', '--seconds', String(seconds)]
      if (body.app && String(body.app).trim()) args.push('--private', String(body.app).trim())
      const env = { ...ownerEnv(), FREEFALL_OWNER_TOKEN: brainEntry.ownerToken }
      const proc = child = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env })
      proc.stdin?.on?.('error', () => {})
      proc.stderr?.on?.('data', data => { if (myGen === gen) appendLog(String(data)) })
      proc.on?.('error', err => {
        if (myGen !== gen) return
        lastError = '无法启动 Windows 客户端：' + (err?.message || err)
        readyResolve?.(); readyResolve = null
      })
      proc.on('close', (code, signal) => {
        if (myGen !== gen || !active) return
        const wasBusy = busy
        active = false; busy = false; ready = false
        lastPartialId = 0
        cancelAllTimers()
        if (code !== 0 && code !== null && !signal) {
          lastError = lastError || `实时协作会话已断开（code ${code}）`
        }
        publishState()
        notify('ended', { result: lastError || (wasBusy ? '实时协作已结束' : '实时协作已结束，再点麦克风可重新开启。') })
      })
      createInterface({ input: proc.stdout }).on('line', line => handleClientLine(line, myGen))

      let readyTimer
      childReadyPromise = new Promise((resolve, reject) => {
        readyResolve = resolve
        readyTimer = setTimer(() => reject(Error('实时协作客户端启动超时：' + outputLog.slice(-400))), 20000)
        proc.on('exit', code => { clearTimer(readyTimer); reject(Error('客户端提前退出 code ' + code)) })
      })
      await childReadyPromise
      clearTimer(readyTimer)
      if (!active || myGen !== gen) throw Error('实时协作已取消')
      notify('notice', { result: '实时协作已开启：直接说话即可执行，也可打字补充。说“停止”停下当前操作。' })
      return { active: true, mode }
    } catch (e) {
      if (myGen === gen) await end(e.message)
      throw e
    }
  }

  async function end(reason = '已结束实时协作') {
    if (!active && !child) return
    active = false; busy = false; ready = false; lastPartialId = 0
    cancelAllTimers()
    queue = []; startupQueue = []; pendingRisky = ''
    const proc = child
    child = null
    gen++ // invalidate callbacks from the old child immediately
    if (proc) {
      try { writeClientTo(proc, { type: 'quit' }) } catch {}
      try { proc.stdin?.end() } catch {}
      setTimer(() => { try { if (proc.exitCode === null) proc.kill() } catch {} }, 700)
    }
    publishState()
    notify('ended', { result: reason })
  }

  function writeClientTo(proc, obj) {
    try { proc.stdin?.write(JSON.stringify(obj) + '\n') } catch {}
  }

  async function typed(text, { drive, context } = {}) {
    if (!active) return { handled: false }
    return handleInstruction(text, { drive: drive !== undefined ? !!drive : mode === 'drive', context, fromVoice: false })
  }

  return {
    start, end, partial, final, typed, stopTask, flushQueue,
    get active() { return active },
    get busy() { return busy },
    get mode() { return mode },
    get child() { return child },
    status: () => ({
      active, mode, busy, ready, route: routePublic,
      result: lastError || lastReply, error: lastError, queued: queue.length, output: outputLog,
    }),
  }
}
