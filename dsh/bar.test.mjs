import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { needsRetry, summary, desktopBar } from './bar.js'

assert.equal(summary({ output: 'say: done' }), 'done')
assert.equal(summary({ output: 'no screen sent' }), '本地连接正常')
for (const output of ['say: done\nok=false', 'say: done\ntimed out', 'say: done\ntask stopped', 'input hooks are lost']) {
  assert.match(summary({ output }), /可手动重试/)
  assert.equal(needsRetry({ output }), true)
}

// Regression: a failing collab dispatch or voice callback must never escape
// the line handler (previously `body` was out of scope in catch -> host crash).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-bar-test-'))
const script = path.join(tmp, 'fake-bar.mjs')
fs.writeFileSync(script, `
process.stdout.write(JSON.stringify({action:'ready',hotkey:true}) + '\\n')
setTimeout(() => {
  process.stdout.write('not json\\n')
  process.stdout.write(JSON.stringify({action:'collab-typed',text:'hello'}) + '\\n')
  process.stdout.write(JSON.stringify({action:'voice-final',text:'hi'}) + '\\n')
  process.stdout.write(JSON.stringify({action:'stop'}) + '\\n')
}, 150)
process.stdin.resume()
`)
const unhandled = []
const onUnhandled = e => unhandled.push(e)
process.on('unhandledRejection', onUnhandled)
process.on('uncaughtException', onUnhandled)
const bar = desktopBar(
  async () => ({ state: '空闲', route: { provider: 'p', model: 'm' }, output: '' }),
  async body => { throw Error('dispatch failed: ' + body.action) },
  {
    barPath: process.execPath,
    barArgs: [script],
    onVoiceEvent: async () => { throw Error('voice handler failed') },
  },
)
await new Promise(r => setTimeout(r, 1200))
bar.close()
process.off('unhandledRejection', onUnhandled)
process.off('uncaughtException', onUnhandled)
fs.rmSync(tmp, { recursive: true, force: true })
assert.deepEqual(unhandled, [], 'line handler errors must never crash the DSH host')
console.log('bar ok')
