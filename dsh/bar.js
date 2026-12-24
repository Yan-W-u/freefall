import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export function needsRetry({output='',error=''}) {
  return !!error || /interrupted by the user|off_target_window|hooks are lost|task stopped|timed out|ok=false/i.test(output)
}

export function summary({output='',error=''}) {
  if (error) return error === '已停止' ? error : error + '；原文已保留，可手动重试'
  const interrupted = output.split(/\r?\n/).find(line => /interrupted by the user|off_target_window|hooks are lost|task stopped|timed out/i.test(line))
  if (interrupted) return interrupted.trim() + '；原文已保留，可手动重试'
  if (output.includes('ok=false')) return '有操作未完成，请在 Freefall 中查看详情；原文已保留，可手动重试'
  if (output.includes('no screen sent')) return '本地连接正常'
  const replies = [...output.matchAll(/^say: (.+)$/gm)].map(m=>m[1])
  if (replies.length) return replies.join('\n')
  if (output.includes('stopped:')) return '已停止'
  return output ? '任务已完成' : ''
}

export function desktopBar(status, dispatch, options = {}) {
  let child, visible = false, hotkey = false, ready = false, disposed = false
  let serial=0
  const requests=new Map()
  async function publish(action='sync', extra={}) {
    const target = child
    if (!target || !ready) return
    try {
      const v = await status()
      if (target !== child || disposed || !target.stdin.writable) return
      const route = v.route
      const model = (route.base || 'DSH · '+route.provider)+' / '+route.model+(route.custom?'':'（本机保留截图）')
      target.stdin.write(JSON.stringify({action, state:v.state, mode:v.mode, result:summary(v), retry:needsRetry(v), destination:JSON.stringify(route),model,...extra})+'\n')
    } catch { /* DSH is unloading */ }
  }
  function boot() {
    if (child || disposed) return
    // Pass the DSH web port and the loopback voice token to the native bar;
    // 8767 is the Freefall brain port and is not the control HTTP endpoint.
    const p = child = spawn(fileURLToPath(new URL('./FreefallBar.Live.exe',import.meta.url)),[],{
      windowsHide:true,stdio:['pipe','pipe','ignore'],
      env:{...process.env, FREEFALL_DSH_CONTROL_PORT:String(options.port || 8767), FREEFALL_DSH_VOICE_TOKEN:options.voiceToken || ''}
    })
    p.stdin.on('error',()=>{})
    const clear = () => {if (child === p) { child=null; visible=hotkey=ready=false }}
    p.on('exit',clear)
    p.on('error',clear)
    createInterface({input:p.stdout}).on('line',async line=>{
      if (child!==p || disposed) return
      try {
        const body=JSON.parse(line)
        if(body.action==='shown'){
          visible=body.visible
          requests.get(body.id)?.(body)
        }
        else if (body.action==='visibility') visible=body.visible
        else if (body.action==='ready') {hotkey=body.hotkey;ready=true;await publish()}
        else if (['voice-partial','voice-end'].includes(body.action)) options.onVoiceEvent?.(body)
        else if (body.action==='run'||body.action==='stop'||body.action==='prewarm') await dispatch(body)
      } catch (e) { await publish('result',{result:e.message}) }
    })
  }
  boot()
  return {
    info:()=>({ready,hotkey,visible}),publish,
    async show(body) {
      boot()
      for(let i=0; i<40 && !ready; i++) await new Promise(r=>setTimeout(r,75))
      if(!ready) throw Error('悬浮条未启动，请检查 FreefallBar.Live.exe')
      const id=++serial
      let timer
      try {
        await new Promise((resolve,reject)=>{
          timer=setTimeout(()=>reject(Error('悬浮条没有响应，请重试')),2500)
          requests.set(id,resolve)
          void publish(body.toggle?'toggle':body.hide?'hide':'show',{id,draft:body.draft,voice:body.voice===true})
        })
      } finally {clearTimeout(timer);requests.delete(id)}
    },
    close(){disposed=true;child?.stdin.end()}
  }
}
