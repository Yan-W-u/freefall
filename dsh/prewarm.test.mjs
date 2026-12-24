import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createBrainManager } from './brain.js'
import { detectFirstStep } from './prefix.js'

function fixture() {
  const children = [], proxies = [], errors = [], exits = []
  let occupied = false, fail = false, gate
  const manager = createBrainManager({
    port: 8767, python: 'python', root: '.',
    isListening: async () => occupied,
    wait: async () => {},
    openBridge: async (route, onError) => {
      if (gate) await gate
      if (fail) throw Error('bridge failed')
      const proxy = { route, env: {}, closed: 0, close() { this.closed++ }, onError }
      proxies.push(proxy)
      return proxy
    },
    spawn: (_file, _args, options) => {
      const child = new EventEmitter()
      Object.assign(child, { pid: children.length + 1, exitCode: null, signalCode: null,
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), env: options.env })
      child.kill = () => { occupied = false; child.exitCode = 0; child.emit('exit', 0); return true }
      occupied = true
      children.push(child)
      return child
    },
    onError: e => errors.push(e), onExit: e => exits.push(e),
  })
  return { manager, children, proxies, errors, exits,
    fail(value) { fail = value }, gate(value) { gate = value }, occupy(value) { occupied = value } }
}

assert.deepEqual(detectFirstStep('帮我打开微信，然后'), { kind: 'open', target: '微信', phrase: '打开微信' })
assert.equal(detectFirstStep('往下翻一页').phrase, '往下翻')
for (const text of ['帮我打开', '打开微信然后删除文件', '不要打开微信', '打开微信并付款', '算了', '今天天气怎么样'])
  assert.equal(detectFirstStep(text), null, text)

const f = fixture()
const route = { provider: 'test', model: 'one' }
const [first, second] = await Promise.all([
  f.manager.ensure(route, { FREEFALL_OWNER_TOKEN: 'first' }),
  f.manager.ensure(route, { FREEFALL_OWNER_TOKEN: 'second' }),
])
assert.equal(first, second)
assert.equal(first.ownerToken, 'first')
assert.equal(f.children.length, 1)
assert.equal(f.proxies.length, 1)
assert.equal(f.proxies[0].closed, 0)
const next = await f.manager.ensure({ ...route, model: 'two' }, { FREEFALL_OWNER_TOKEN: 'next' })
assert.notEqual(next, first)
assert.equal(f.children.length, 2)
assert.equal(f.proxies[0].closed, 1)
assert.equal(next.ownerToken, 'next')
await f.manager.stop()
assert.equal(f.proxies[1].closed, 1)
assert.equal(f.exits.length, 0)
f.fail(true)
await assert.rejects(f.manager.ensure(route, {}), /bridge failed/)
f.fail(false)
await f.manager.ensure(route, {})
await f.manager.stop()
f.occupy(true)
await assert.rejects(f.manager.ensure(route, {}), /被占用/)
f.occupy(false)
let release
f.gate(new Promise(resolve => { release = resolve }))
const pending = f.manager.ensure(route, {})
// Let the queued startup enter openBridge before canceling it.
await new Promise(resolve => setImmediate(resolve))
const stopped = f.manager.stop()
release()
await assert.rejects(pending, /取消/)
await stopped
assert.equal(f.proxies.at(-1).closed, 1)
console.log('prewarm ok')
