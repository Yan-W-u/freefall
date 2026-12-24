import assert from 'node:assert/strict'
import { createLiveActions, liveCandidate, isOnlyLiveStep } from './live-actions.js'

assert.deepEqual(liveCandidate('帮我打开微信，然后'), {kind:'open',target:'wechat',phrase:'打开微信'})
assert.deepEqual(liveCandidate('打开VS Code'), {kind:'open',target:'code',phrase:'打开VS Code'})
assert.deepEqual(liveCandidate('往下翻一页'), {kind:'scroll',target:'down',phrase:'往下翻'})
for (const text of ['打开未知程序','打开微信，然后发送消息','不要打开微信','删除文件','帮我打开'])
  assert.equal(liveCandidate(text), null, text)
assert.equal(isOnlyLiveStep('帮我打开微信。','打开微信'),true)
assert.equal(isOnlyLiveStep('打开微信，然后查看消息','打开微信'),false)
assert.equal(isOnlyLiveStep('往下翻一页','往下翻'),true)
assert.equal(isOnlyLiveStep('往下翻一页看看消息','往下翻'),false)

let next=0
const timers=new Map(), calls=[], notices=[]
const live=createLiveActions({
  setTimer(fn) { const id=next++; timers.set(id,fn); return id },
  clearTimer(id) { timers.delete(id) },
  async execute(step) { calls.push(step) },
  notify(text) { notices.push(text) },
})
const partial=(id,text,extra={})=>live.partial({id,text,drive:true,...extra})
async function fire() {
  const pending=[...timers.values()]
  timers.clear()
  for (const fn of pending) fn()
  await new Promise(resolve=>setImmediate(resolve))
}
partial(1,'打开微信')
assert.equal(calls.length,0)
partial(1,'不要打开微信')
await fire()
assert.equal(calls.length,0)
partial(2,'打开微信',{drive:false})
await fire()
assert.equal(calls.length,0)
partial(3,'打开微信')
await fire()
assert.equal(calls.length,1)
assert.match(notices[0],/已执行第一步/)
partial(3,'打开微信，然后')
await fire()
assert.equal(calls.length,1)
live.end()
assert.equal(await live.take(3,'打开微信，然后发送消息'),'打开微信')
assert.equal(await live.take(3,'打开微信'),'打开微信')
assert.equal(await live.take(99,'打开微信'),null)
partial(4,'往下翻一页')
live.end()
await fire()
assert.equal(calls.length,1)
partial(5,'往下翻一页',{window:'42',pid:'7',bar:'9'})
await fire()
assert.equal(calls.length,2)
assert.equal(await live.take(5,'往下翻一页，然后打开微信'),'往下翻')
console.log('live actions ok')
