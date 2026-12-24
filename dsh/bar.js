import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'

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
  let child, visible = false, hotkey = false, hotkeyText = '', ready = false, disposed = false
  let lastError = '', serial = 0
  const requests=new Map()
  async function publish(action='sync', extra={}) {
    const target = child
    if (!target || !ready) return
    try {
      const v = await status()
      if (target !== child || disposed || !target.stdin.writable) return
      const route = v.route
      const model = (route.base || 'DSH · '+route.provider)+' / '+route.model+(route.custom?'':'（本机保留截图）')
      target.stdin.write(JSON.stringify({action, state:v.state, mode:v.mode, result:extra.result !== undefined ? extra.result : summary(v), retry:needsRetry(v), destination:JSON.stringify(route),model,collab:!!v.collab,taskBusy:!!v.taskBusy,...extra})+'\n')
    } catch { /* DSH is unloading */ }
  }
  function boot() {
    if (child || disposed) return
    // Pass the DSH web port and the loopback voice token to the native bar;
    // 8767 is the Freefall brain port and is not the control HTTP endpoint.
    const barPath = options.barPath || fileURLToPath(new URL('./FreefallBar.Collab.exe',import.meta.url))
    const cleanEnv = {}
    for (const key of ['SystemRoot','WINDIR','SystemDrive','windir','TEMP','TMP','PATHEXT','COMSPEC','APPDATA','LOCALAPPDATA','USERPROFILE','USERDOMAIN','USERNAME','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','PUBLIC','LANG','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','PROCESSOR_LEVEL','PROCESSOR_REVISION','OS']) {
      if (process.env[key] !== undefined) cleanEnv[key] = process.env[key]
    }
    const barPathList = String(process.env.Path || process.env.PATH || '')
      .split(';')
      .filter(p => /^[A-Za-z]:\\/.test(p) && !/workbuddy|sandbox-center/i.test(p))
    cleanEnv.PATH = (barPathList.length ? barPathList.join(';') : 'C:\\Windows\\System32;C:\\Windows')
    if (!cleanEnv.PATH.toLowerCase().includes('c:\\windows\\system32')) cleanEnv.PATH = 'C:\\Windows\\System32;C:\\Windows;' + cleanEnv.PATH
    cleanEnv.FREEFALL_DSH_CONTROL_PORT = String(options.port || 8767)
    cleanEnv.FREEFALL_DSH_VOICE_TOKEN = options.voiceToken || ''
    const barCwd = fileURLToPath(new URL('.', import.meta.url))
    const p = child = spawn(barPath,options.barArgs || [],{
      cwd:barCwd,windowsHide:true,stdio:['pipe','pipe','pipe'],env:cleanEnv
    })
    p.stdin.on('error',()=>{})
    let errTail = ''
    p.stderr?.on('data', d => { errTail = (errTail + String(d)).slice(-3000) })
    const logFailure = text => {
      lastError = text
      try { fs.appendFileSync(fileURLToPath(new URL('./bar-launch.log', import.meta.url)), new Date().toISOString() + ' ' + text + '\n') } catch {}
    }
    const clear = () => {if (child === p) { child=null; visible=hotkey=ready=false }}
    p.on('error', err => logFailure('spawn error: ' + (err?.message || err)))
    p.on('exit', (code, signal) => { if (!ready) logFailure('exit before ready code=' + code + ' signal=' + signal + ' hostCwd=' + process.cwd() + ' stderr=' + errTail.trim()); clear() })
    p.on('error',clear)
    createInterface({input:p.stdout}).on('line',async line=>{
      if (child!==p || disposed) return
      let body = null
      try { body = JSON.parse(line) } catch { return }
      try {
        if(body.action==='shown'){
          visible=body.visible
          requests.get(body.id)?.(body)
        }
        else if (body.action==='visibility') visible=body.visible
        else if (body.action==='ready') {hotkey=body.hotkey;hotkeyText=body.hotkeyText || (hotkey ? 'Ctrl + Alt + Space' : '');ready=true;await publish()}
        else if (['voice-partial','voice-final','voice-end'].includes(body.action)) await options.onVoiceEvent?.(body)
        else if (['run','stop','prewarm','collab-start','collab-typed','collab-task-stop','collab-end'].includes(body.action)) await dispatch(body)
      } catch (e) {
        const msg = String(e?.message || e || '操作失败')
        try {
          if (body?.action?.startsWith?.('collab-') || body?.action?.startsWith?.('voice-')) await publish('collab-error',{result:msg})
          else await publish('result',{result:msg})
        } catch {}
      }
    })
  }
  boot()
  return {
    info:()=>({ready,hotkey,hotkeyText,visible,lastError}),publish,
    async show(body) {
      boot()
      for(let i=0; i<40 && !ready; i++) await new Promise(r=>setTimeout(r,75))
      if(!ready) throw Error('悬浮条未启动，请检查 FreefallBar.Collab.exe')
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
