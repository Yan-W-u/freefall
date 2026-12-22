import { apply } from './index.js'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
let handler, record
const cleanup = []
const ctx = {
 effect(fn) { cleanup.push(fn()) },
 connection:{ requestRejection:()=>undefined }, webServer:{register(o){handler=o.handler}},
 credentials:{ readRecord:()=>record, modifyRecord:async (_,fn)=>{record=await fn()},deleteRecord(){record=null}},
 agentDefaultModel:{currentSelection:()=>({provider:'test',model:'test-vision'})}
}
apply(ctx,{brainPort:18767})
const server = createServer(handler).listen(0,'127.0.0.1')
await once(server,'listening')
async function request(body){
 const r=await fetch('http://127.0.0.1:'+server.address().port,body&&{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
 return r.json()
}
try {
 let r=await request({action:'save',source:'custom',base:'https://example.com/v1/chat/completions',model:'vision',key:'test-credential'})
 assert.equal(r.route.base,'https://example.com/v1')
 assert(!JSON.stringify(r).includes('test-credential'))
 assert.equal((await request({action:'save',source:'default'})).route.provider,'test')
 assert((await request({action:'run',text:'test'})).problem)
 r=await request({action:'check'})
 for(let i=0;r.state && r.state!=='空闲' && i<60;i++){await new Promise(f=>setTimeout(f,200));r=await request()}
 console.log(r)
 assert.match(r.output,/brain verified/)
 assert.match(r.output,/no screen sent/)
} finally {cleanup.forEach(fn=>fn?.());server.closeAllConnections();server.close()}
