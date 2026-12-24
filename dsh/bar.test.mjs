import assert from 'node:assert/strict'
import { needsRetry, summary } from './bar.js'

assert.equal(summary({ output: 'say: done' }), 'done')
assert.equal(summary({ output: 'no screen sent' }), '本地连接正常')
for (const output of ['say: done\nok=false', 'say: done\ntimed out', 'say: done\ntask stopped', 'input hooks are lost']) {
  assert.match(summary({ output }), /可手动重试/)
  assert.equal(needsRetry({ output }), true)
}
console.log('bar ok')
