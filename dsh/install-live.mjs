import fs from 'node:fs'
const file=process.argv[2]
const original=fs.readFileSync(file,'utf8')
if(original.includes('function localPreview('))process.exit(0)
function localPreview(active, show) {
  const {context,stream,lifetime}=active.capture
  if(!context || !stream)return
  const source=context.createMediaStreamSource(stream)
  const tap=context.createScriptProcessor(4096,1,1)
  const chunks=[]
  let busy=false, next=0
  const valid=()=>active.phase==='recording' && !active.abort.signal.aborted && !lifetime.signal.aborted
  lifetime.signal.addEventListener('abort',()=>{
    tap.onaudioprocess=null
    tap.disconnect()
    source.disconnect()
  },{once:true})
  tap.onaudioprocess=async event=>{
    if(!valid())return
    chunks.push(event.inputBuffer.getChannelData(0).slice())
    if(chunks.length*4096>context.sampleRate*10)chunks.shift()
    if(busy || performance.now()<next || chunks.length*4096<context.sampleRate*.75)return
    busy=true
    try {
      const length=chunks.length*4096
      const offline=new OfflineAudioContext(1,Math.floor(length*16000/context.sampleRate),16000)
      const buffer=offline.createBuffer(1,length,context.sampleRate)
      chunks.forEach((chunk,i)=>buffer.copyToChannel(chunk,0,i*4096))
      const player=offline.createBufferSource()
      player.buffer=buffer
      player.connect(offline.destination)
      player.start()
      const rendered=await offline.startRendering()
      if(!valid())return
      const audio=encodeWave(rendered.getChannelData(0))
      const result=await transcribe({audioBase64:audioBase64(audio),...active.selection},active.abort.signal)
      if(valid() && result.ok && result.value.text)show(result.value.text.slice(-36))
    } catch {} finally {busy=false;next=performance.now()+650}
  }
  source.connect(tap)
  tap.connect(context.destination)
}
let updated=original
function edit(from,to){
 if(updated.split(from).length!==2)throw Error('Unsupported DSH client '+from)
 updated=updated.replace(from,()=>to)
}
const key='active.phase=`recording`;setPhase(`recording`);'
edit(key,key+'if(provider?.location==="host-local" && provider.id==="sensevoice-local"){try{('+localPreview.toString()+')(active,setMessage)}catch{}}')
const wave='phase===`recording`?(0,react_jsx_runtime.jsx)(Waveform,'
edit(wave,'phase==="recording" && message?(0,react_jsx_runtime.jsx)("span",{role:"status",title:message,style:{flex:1,minWidth:0,overflow:"hidden",whiteSpace:"nowrap",textAlign:"right"},children:message.slice(-18)}):'+wave)
fs.copyFileSync(file,file+'.before-live',fs.constants.COPYFILE_EXCL)
fs.writeFileSync(file,updated)
