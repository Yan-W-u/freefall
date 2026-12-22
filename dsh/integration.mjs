import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { json } from './model.js'

const cwd = fileURLToPath(new URL('../',import.meta.url))
process.env.USERPROFILE = cwd + '.pytest_cache/dsh-test'
mkdirSync(process.env.USERPROFILE,{ recursive:true })
const spawn = cp.spawn
cp.spawn = (file,args,options) => {
 if (file.endsWith('freefall-windows.exe')) args.unshift('--fake')
 else assert(file.endsWith('python.exe'))
 return spawn(file,args,options)
}
syncBuiltinESMExports()
const {apply} = await import('./index.js')
let handler,record,received=0,images=0,custom=0
const clean=[]
const reply='say "fixture OK"\ndone "complete"\n'
const ctx={
 effect(fn){ clean.push(fn()) }, webServer:{register(o){handler=o.handler}},
 connection:{requestRejection:()=>undefined},
 credentials:{readRecord:()=>record,modifyRecord:async(_,fn)=>{record=await fn()}},
 agentDefaultModel:{currentSelection:()=>({provider:'test',model:'vision'})},
 attachments:{saveImages:async inputs=>{images+=inputs.length;return [{}]}},
 llm:{resolveModelInfo:async()=>({inputModalities:['image','text']}),async *stream(input){
  assert.equal(input.provider,'test')
  received++
  yield {type:'text-delta',text:reply}
 }}
}
apply(ctx,{brainPort:18769})
const server=createServer(handler).listen(0,'127.0.0.1')
const model=createServer(async(req,res)=>{
 const data=await json(req,32<<20)
 assert.equal(req.headers.authorization,'Bearer mock-api-key')
 assert.equal(data.model,'my-vision')
 custom++
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 res.end('data: '+JSON.stringify({choices:[{delta:{content:reply}}]})+'\n\ndata: [DONE]\n\n')
}).listen(0,'127.0.0.1')
await Promise.all([once(model,'listening'),once(server,'listening')])
async function api(body){
 const r=await fetch('http://127.0.0.1:'+server.address().port,body&&{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
 const v=await r.json()
 if(v.problem)throw Error(v.problem)
 return v
}
try {
 for(const wait of [false,true]){
  const {route}=wait?await api({action:'save',source:'custom',model:'my-vision',base:'http://127.0.0.1:'+model.address().port+'/v1',key:'mock-api-key'}):await api()
  await api({action:'run',wait,consent:true,text:'test',destination:JSON.stringify(route)})
  if(wait){
   await delay(700)
   const proc=spawn(cwd+'.venv/Scripts/python.exe',['-c',[
    'import asyncio','from freefall.mcp import Bridge,build','async def test():',
    '    tools=await build().list_tools()','    print(len(tools))','    assert len(tools)==9',
    '    b=Bridge()','    print(await b.call("run_task",text="test"))','asyncio.run(test())'
   ].join('\n')],{cwd,env:{...process.env,FREEFALL_DSH_SESSION:'1',FREEFALL_PORT:'18769'},stdio:'inherit'})
   assert.equal((await once(proc,'exit'))[0],0)
  }
  let v
  for(let i=0;i<55;i++){await delay(200);v=await api();if(v.state==='空闲')break}
  console.log(v)
  assert.equal(v.error,'')
  assert.match(v.output,/fixture OK/)
 }
 assert(received && images && custom)
 console.log({received,images,custom})
} finally {clean.forEach(fn=>fn?.());server.close();model.close()}
