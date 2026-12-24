window.__ModuleLoader__.load({
  id: 'dsh-freefall-adapter',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef, Fragment } = require('react')
    const css = `.ff-dsh{height:100%;overflow:auto;position:relative;background:radial-gradient(ellipse at 50% 42%,#1b2338 0%,#10141ff7 55%,#0e1018fa);backdrop-filter:blur(24px);color:#f4f6ff;font:14px/1.6 "Segoe UI","Microsoft YaHei UI",sans-serif;color-scheme:dark}
.ff-dsh *{box-sizing:border-box}
.ff-dsh article{min-height:100%;display:flex;flex-direction:column;padding:22px 30px 26px}
.ff-dsh header,.ff-dsh nav,.ff-dsh button,.ff-dsh footer,.ff-dsh .brand{display:flex;align-items:center;gap:9px}
.ff-dsh header,.ff-dsh footer{justify-content:space-between;flex-wrap:wrap}
.ff-dsh .brand{font:600 18px "Segoe UI";letter-spacing:-.6px}
.ff-dsh .dot{width:9px;height:9px;border-radius:50%;background:#8ae4ce;box-shadow:0 0 14px #6de6ca87}
.ff-dsh button,.ff-dsh input,.ff-dsh textarea,.ff-dsh select{color:inherit;font:inherit;border:none;background:none}
.ff-dsh button,.ff-dsh select{padding:8px 12px;border-radius:20px;cursor:pointer;font-size:13px;justify-content:center;white-space:nowrap}
.ff-dsh button:hover,.ff-dsh select:hover{background:#ffffff15}
.ff-dsh button:disabled,.ff-dsh select:disabled{opacity:.45;cursor:default}
.ff-dsh button:focus-visible,.ff-dsh input:focus,.ff-dsh select:focus-visible{outline:2px solid #95c9ff;outline-offset:2px}
.ff-dsh option{color:#eee;background:#222a3b}
.ff-dsh .center{width:min(100%,670px);margin:auto;padding:32px 0;position:relative}
.ff-dsh .halo{display:block;width:min(100%,460px);margin:0 auto -5px}
.ff-dsh h1{font-size:clamp(22px,3vw,31px);text-align:center;letter-spacing:.6px;font-weight:500;margin:0 0 28px}
.ff-dsh .box{border-radius:26px;background:linear-gradient(120deg,#282e3f,#202532);border:1px solid #ffffff26;padding:16px;box-shadow:0 20px 48px #05070d45,inset 0 1px 0 #ffffff08}
.ff-dsh .box:focus-within{border-color:#aabff578}
.ff-dsh textarea{width:100%;padding:4px 7px;resize:none;outline:0;font-size:16px}
.ff-dsh ::placeholder{color:#a7afc3}
.ff-dsh nav{flex-wrap:wrap;gap:6px}
.ff-dsh .spacer{flex:1}
.ff-dsh .soft,.ff-dsh select{background:#ffffff0d;color:#dce4f9}
.ff-dsh .round{border-radius:50%;width:38px;height:38px;padding:0}
.ff-dsh .send,.ff-dsh .send:hover{background:#eff5ff;color:#182138;font-weight:600}
.ff-dsh .stop{background:#ae4056;color:white;padding:8px 18px}
.ff-dsh .sub,.ff-dsh footer{color:#acb7d0;font-size:12px}
.ff-dsh .sub{display:flex;gap:4px;align-items:center;justify-content:center;flex-wrap:wrap;margin:20px auto 0}
.ff-dsh kbd{font:12px "Segoe UI";color:#ccd6ea;background:#ffffff0b;border:1px solid #ffffff21;border-radius:6px;padding:1px 6px}
.ff-dsh .sheet{display:grid;gap:14px;padding:22px;border:1px solid #ffffff24;background:#202633;border-radius:24px;overflow-wrap:anywhere}
.ff-dsh label{display:grid;gap:6px;color:#c9d4e9}
.ff-dsh input{padding:10px 12px;border-radius:11px;background:#121722;border:1px solid #ffffff14;min-width:0;width:100%}
.ff-dsh .notice{margin-top:14px;white-space:pre-wrap;overflow-wrap:anywhere;padding:13px 18px;border-radius:16px;background:#ffffff09;color:#d8e4ff}
.ff-dsh summary{cursor:pointer;color:#acb7d0;font-size:12px;margin-top:10px}
.ff-dsh pre{white-space:pre-wrap;font-size:12px;overflow-wrap:anywhere;max-height:200px;overflow:auto}
.ff-dsh footer{gap:10px;justify-content:flex-start;padding-right:100px}.ff-dsh footer button+button{color:#c8d7f4;background:#ffffff09}
.ff-dsh footer button{max-width:100%;overflow:hidden;text-overflow:ellipsis;display:block}
@media(max-width:620px){.ff-dsh article{padding:14px}.ff-dsh .box{padding:12px}.ff-dsh button,.ff-dsh select{padding:7px}.ff-dsh .center{padding:18px 0}}`
    function icon(name,size=18) {
      const paths={
        mic:'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4',
        send:'M12 20V4m-7 7 7-7 7 7', close:'M6 6l12 12M6 18 18 6',
        screen:'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2zM9 21h6M12 18v3',
        bar:'M6 6h12a6 6 0 1 1 0 12H6A6 6 0 1 1 6 6zM6 11v2m3-4v6m3-4v2',
        tune:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
      }
      return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:paths[name]}))
    }
    function freefallMark(size) {
      return h('svg',{width:size,height:size,viewBox:'0 0 38 38','aria-hidden':true},
        h('path',{fill:'#F0FAF6',d:'M5,21 C7.8,12.4 14,5 23.7,5 L35,5 C31.3,9.9 27.6,12.2 21.6,12.2 L17.5,12.2 C12.1,12.2 8.3,16.2 5,21 Z'}),
        h('path',{fill:'#72DCC2',d:'M3,34 C6.1,25.8 10.3,15.5 19.4,15.5 L28.9,15.5 C26.2,19.5 23,21.8 18.6,21.8 L17.4,21.8 C14.7,21.8 12.9,23.7 10.6,26.7 C8.2,29.9 5.9,32.3 3,34 Z'}))
    }
    function Wave(){
      return h('svg',{className:'halo',viewBox:'0 0 460 128','aria-hidden':true},
        h('defs',null,h('linearGradient',{id:'ff-glass'},['#70efef','#88e5fa','#7897ff','#c49aff','#f2a8fa'].map((c,i)=>h('stop',{key:i,offset:i/4,stopColor:c,stopOpacity:i===0||i===4?0:1})))),
        h('g',{fill:'none',stroke:'url(#ff-glass)',strokeWidth:1.05},Array.from({length:38},(_,i)=>{
          const t=i/37
          return h('path',{key:i,opacity:.32+.45*t,d:'M0 68 C98 68 128 '+(42+50*t)+' 175 '+(50+38*t)+' S230 '+(145-146*t)+' 277 '+(65-20*t)+' S340 '+(45+72*t)+' 460 60'})
        })))
    }
    function Panel() {
      const [snap,set] = useState({})
      const [busy,lock] = useState(false)
      const [problem,warn] = useState('')
      const [form,edit] = useState({mode:'drive',app:'',text:'',key:'',base:'https://api.openai.com/v1',model:''})
      const seq = useRef(0)
      const field = key => ({value:form[key],onChange:e=>edit({...form,[key]:e.target.value})})
      const route = snap.route
      const collab = !!snap.collab
      const running = route && (collab || snap.state !== '空闲')
      const disabled = !collab && !!running || busy || !route
      async function api(body) {
        const id = ++seq.current
        if (body) { lock(true); warn('') }
        try {
          const r = await fetch('/api/dsh-freefall/control', { cache:'no-store', credentials:'same-origin',
            ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}) })
          const v = await r.json()
          if (!r.ok) throw Error(v.problem || '请求失败 ' + r.status)
          if (id !== seq.current) return
          if (!v.route) throw Error('请完全退出并重新启动 DSH Custom 以加载新版 Freefall')
          set(v)
          if (body?.action==='save') show('')
          if (body?.action === 'save' || (!route && v.route.custom)) {
            edit(old=>({...old,key:'',base:v.route.base || 'https://api.openai.com/v1',model:v.route.custom?v.route.model:''}))
          }
        } catch(e) { if (id === seq.current) { warn(e.message); if (!body) set(old=>({...old})) } }
        finally { if (body) lock(false) }
      }
      useEffect(()=>{
        if (busy) return
        const timer = setTimeout(()=>api(), !route ? (problem?3500:500) : running ? 800 : 2200)
        return ()=>clearTimeout(timer)
      },[snap,busy,problem])
      const name = route ? (route.custom ? route.base : 'DSH 默认对话 · ' + route.provider) + ' / ' + route.model : '读取模型中…'
      const modes = {'dry-run':'模拟操作',guide:'仅指导',background:'后台操作',drive:'直接控制'}
      const [view,show] = useState('settings')
      const [appOpen,limit] = useState(false)
      const button = (label,click,style='',off=disabled)=>h('button',{onClick:click,disabled:off,className:style},label)
      const start = wait => {
        const drive = form.mode === 'drive'
        if (collab && !wait) {
          const text = form.text.trim()
          if (!text) return
          edit({ ...form, text: '' })
          api({ action: 'collab-typed', text, drive })
          return
        }
        const prompt = [modes[form.mode] + ' · ' + (form.app.trim() || '整个屏幕'),name,
          '任务和截图将提交给上述模型。' + (!route.custom ? 'DSH 会将截图保存在本机附件库。':''),
          wait ? '对话工具可读取画面并按所选模式操作，最多 5 分钟或一项任务。' : '最长运行 2 分钟。',
          drive ? '允许操作真实鼠标和键盘。' : form.mode==='background'?'允许操作指定应用。':'不会操作键鼠。',
          '确认开始？'].join('\n')
        if (window.confirm(prompt)) api({action:'run',wait,mode:form.mode,app:form.app,text:form.text,drive,consent:true,destination:JSON.stringify(route)})
      }
      const open = voice=>api({action:'bar',voice,hide:!voice&&snap.bar?.visible&&!running,draft:form.text || undefined})
      const toggle = ()=>show(view?'':'settings')
      const iconButton=(symbol,title,click,off=false,style='')=>h('button',{className:'round '+style,disabled:off,title,'aria-label':title,onClick:click},icon(symbol,20))
      const settings = h('div',{className:'sheet'},
        h('header',null,h('strong',null,'模型与 API'),button('高级操作',toggle,'soft',false)),
        h('span',null,name),
        h('small',null,'默认跟随 DSH 对话。自定义接口需支持图片和流式 Chat Completions。'),
        h('label',null,'API 地址',h('input',{...field('base'),disabled})),
        h('label',null,'模型名',h('input',{...field('model'),disabled,placeholder:'服务商提供的模型 ID'})),
        h('label',null,'API Key',h('input',{...field('key'),disabled,type:'password',autoComplete:'new-password',placeholder:route?.custom?'已保存，修改时请重新输入':'保存在 DSH 凭据库'})),
        h('nav',null,button('保存并使用',()=>api({action:'save',source:'custom',base:form.base,model:form.model,key:form.key}),'send',disabled||!form.key||!form.model),
          route?.custom&&button('删除密钥并跟随默认',()=>api({action:'save',source:'default'})),
          button('检查本地连接',()=>{show('');api({action:'check'})})))
      const controls=h('div',{className:'box'},
        h('textarea',{...field('text'),rows:2,disabled,placeholder:'输入任务，或点麦克风说话…','aria-label':'桌面任务',
          onKeyDown:e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&form.text.trim()&&!disabled){e.preventDefault();start(false)}}}),
        h('nav',null,
          h('select',{...field('mode'),disabled,'aria-label':'操作模式'},Object.entries(modes).map(([k,v])=>h('option',{key:k,value:k},v))),
          h('button',{className:'soft',disabled,onClick:()=>limit(!appOpen),title:'选择共享范围'},icon('screen',16),form.app|| (form.mode==='background'?'指定应用':'全屏')),
          h('span',{className:'spacer'}),
          running?button('■  停止',()=>api({action:'stop'}),'stop',false):h(Fragment,null,
            iconButton('mic','开启实时语音协作（说完自动执行，无需发送）',()=>open(true),disabled),
            iconButton('send','发送 · Enter',()=>start(false),disabled||!form.text.trim(),'send'))),
        (appOpen||form.mode==='background')&&h('label',{style:{marginTop:14}},'限定应用',h('input',{...field('app'),disabled,placeholder:'进程名，例如 notepad。留空共享全屏'})))
      return h('div',{className:'ff-dsh'},h('style',null,css),h('article',null,
        h('header',null,h('div',{className:'brand'},freefallMark(25),'Freefall'),
          h('nav',null,h('button',{className:'soft',onClick:()=>open(false),disabled:busy||!route},icon('bar'),snap.bar?.visible&&!running?'收起悬浮条':'悬浮条'),iconButton('tune','模型与 API',toggle))),
        h('div',{className:'center'},
          view?settings:h(Fragment,null,h(Wave),h('h1',null,running?snap.state+'…':'想在屏幕上做什么？'),controls,
            h('div',{className:'sub'},collab?'实时协作中：这里输入文字按 Enter 会追加到同一会话，也可以用悬浮条继续说话':running?'说“停止”或连按两次 Esc 停下当前操作':snap.bar?.hotkeyText?h('span',null,h('kbd',null,snap.bar.hotkeyText),'　随时呼出实时悬浮条'):'点右上角按钮呼出悬浮条开始实时协作')),
          (problem||snap.error||(!running&&snap.result))&&h('div',{className:'notice',role:'status'},problem||snap.error||snap.result),
          snap.output&&h('details',null,h('summary',null,'运行详情'),h('pre',null,snap.output))),
        h('footer',null,h('button',{onClick:toggle,title:name},route?(route.custom?'自定义':'默认对话')+'  ·  '+route.model:'正在连接…'),
          running?button('停止任务',()=>api({action:'stop'}),'',false):button('开启对话控制 ↗',()=>start(true)) )))
    }
    function Launcher({wide,settings}) {
      const [info,setInfo]=useState({})
      const [issue,report]=useState('')
      const [waiting,lock]=useState(false)
      const generation=useRef(0)
      const endpoint='/api/dsh-freefall/control'
      const running=!!info.running
      const label=running?'停止 Freefall':info.visible?'收起 Freefall':'Freefall'
      useEffect(()=>{
        let closed=false,timer
        async function refresh(){
          const id=generation.current
          if(!document.hidden&&!waiting) try {
            const response=await fetch(endpoint+'?launcher=1',{cache:'no-store'})
            const next=await response.json()
            if(!closed && id===generation.current && response.ok) setInfo(next.bar ? {...next.bar,running:next.state!=='空闲'} : next)
          } catch { /* Ignore transient host reloads. */ }
          if(!closed)timer=setTimeout(refresh,950)
        }
        refresh()
        return ()=>{closed=true;clearTimeout(timer)}
      },[waiting])
      async function toggle(){
        if(waiting)return
        lock(true);report('');generation.current++
        try{
          const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:running?'stop':'bar',toggle:true,hide:!!info.visible})})
          const data=await r.json()
          if(!r.ok)throw Error(data.problem||'启动失败')
          setInfo({...data.bar,running:data.state!=='空闲'})
        }catch(e){report(e.message)}
        finally{lock(false)}
      }
      return h('div',{className:'ff-launch '+(wide?'wide':'rail')},
        h('style',null,`
          .ff-launch{flex:1;min-width:0;display:flex;align-items:center;position:relative;gap:2px;margin:3px 8px 5px;-webkit-app-region:no-drag}
          .ff-launch.wide{margin:4px 14px 6px;border-radius:13px;background:linear-gradient(110deg,#699bff21,#977ff716);border:1px solid #93b6ff31}
          .ff-launch button{font:inherit;font-size:13px;color:inherit;cursor:pointer;display:flex;align-items:center;gap:9px;padding:8px;border:0;background:none;border-radius:11px;white-space:nowrap}
          .ff-launch button:first-of-type{flex:1;min-width:0}
          .ff-launch button:hover,.ff-launch button:focus-visible{background:#97aff528}
          .ff-launch .ff-mark{display:grid;flex:none;place-items:center;border-radius:7px;width:23px;height:23px;color:white;background:#172B2A}
          .ff-launch .ff-live{box-shadow:0 0 0 2px #72dcc270}
          .ff-launch .ff-stop{background:#d74457}
          .ff-launch .ff-warn{position:absolute;bottom:100%;left:0;width:195px;font-size:12px;padding:9px;border-radius:9px;background:#291d2a;color:#ffdbe0;z-index:10}
        `),
        h('button',{type:'button',disabled:waiting,onClick:toggle,title:label+(info.hotkeyText?' · '+info.hotkeyText:''),'aria-label':label,'aria-pressed':!!info.visible},
          h('span',{className:'ff-mark '+(running?'ff-stop':info.visible?'ff-live':'')},running?'■':freefallMark(22)),wide&&label),
        wide&&h('button',{type:'button',onClick:settings,title:'Freefall 设置与高级操作','aria-label':'Freefall 设置'},icon('tune',16)),
        issue&&h('span',{className:'ff-warn',role:'alert'},issue))
    }
    return {inject:['slots','layout'],apply(ctx){
      ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'freefall-dsh'},Panel))
      ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({
        name:'sidebar.footer.action',id:'freefall-launch',order:30,
        inject:()=>({settings:()=>ctx.layout.selectPanel('freefall-dsh')})
      },Launcher))
    }}
  }
})

