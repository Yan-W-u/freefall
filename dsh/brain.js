import { spawn as spawnProcess } from 'node:child_process'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const alive = child => child?.pid && child.exitCode === null && !child.signalCode

export function listening(port) {
  return new Promise(resolve => {
    const socket = createConnection(port, '127.0.0.1')
    const done = value => { socket.destroy(); resolve(value) }
    socket.once('connect', () => done(true)).once('error', () => done(false)).setTimeout(300, () => done(false))
  })
}

// Serialize startup and shutdown so prewarm and a confirmed launch share a brain.
export function createBrainManager({ port, python, root, openBridge, spawn = spawnProcess,
  isListening = listening, wait = delay, onExit = () => {}, onLog = () => {}, onError = () => {} }) {
  let current, generation = 0, queue = Promise.resolve()
  const enqueue = fn => {
    const result = queue.then(fn)
    queue = result.catch(() => {})
    return result
  }
  function release(entry) {
    if (!entry || entry.released) return
    entry.released = true
    entry.proxy?.close()
  }
  async function retire(entry) {
    if (!entry) return
    entry.retiring = true
    if (current === entry) current = undefined
    release(entry)
    if (alive(entry.brain)) {
      const exited = once(entry.brain, 'exit').catch(() => {})
      try { entry.brain.stdin?.end(); entry.brain.kill() } catch {}
      await Promise.race([exited, delay(3000, undefined, { ref: false })])
    }
  }
  function ensure(route, env) {
    const ticket = generation, key = JSON.stringify(route)
    const check = () => { if (ticket !== generation) throw Error('启动已取消') }
    return enqueue(async () => {
      check()
      if (current?.key === key && current.ready && alive(current.brain)) return current
      await retire(current)
      check()
      if (await isListening(port)) throw Error('端口 ' + port + ' 被占用，请稍后重试')
      check()
      const entry = current = { key, ownerToken: env.FREEFALL_OWNER_TOKEN, errTail: '' }
      try {
        entry.proxy = await openBridge(route, message => { if (current === entry) onError(message, entry) })
        check()
        entry.brain = spawn(python, ['-m','freefall.cli','serve','--host','127.0.0.1','--port',String(port),
          '--provider','openai-compatible:' + route.model,'--decider','local','--only-named-hosted'], {
          cwd: root, windowsHide: true, env: { ...env, ...entry.proxy.env, FREEFALL_EXIT_WITH_APP: '1' }
        })
        entry.brain.stdin.on('error', () => {})
        entry.brain.stdout.on('data', data => { entry.errTail = (entry.errTail + String(data)).slice(-4000) })
        entry.brain.stderr.on('data', data => {
          entry.errTail = (entry.errTail + String(data)).slice(-4000)
          onLog(data, entry)
        })
        entry.brain.on('exit', (code, signal) => {
          entry.exitInfo = `code=${code} signal=${signal}`
        })
        entry.brain.on('error', () => {})
        entry.brain.on('exit', () => {
          release(entry)
          if (current === entry) current = undefined
          if (entry.ready && !entry.retiring) onExit(entry)
        })
        for (let i = 0; i < 120; i++) {
          check()
          const detail = () => entry.errTail.trim().split(/\r?\n/).filter(Boolean).slice(-5).join(' | ')
          if (!alive(entry.brain)) throw Error('Freefall 服务意外退出（' + (entry.exitInfo || '') + '）：' + (detail() || '无输出'))
          if (await isListening(port)) {
            check()
            if (!alive(entry.brain)) throw Error('Freefall 服务意外退出（' + (entry.exitInfo || '') + '）：' + (detail() || '无输出'))
            entry.ready = true
            return entry
          }
          await wait(120)
        }
        throw Error('Freefall 启动超时')
      } catch (error) { await retire(entry); throw error }
    })
  }
  function stop() {
    generation++
    return enqueue(() => retire(current))
  }
  return { ensure, stop }
}
