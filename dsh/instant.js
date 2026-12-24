// Deterministic local actions and safety gates for continuous collaboration.
// These run without model round-trips so simple spoken instructions execute
// immediately, and risky phrases never auto-start from half-heard speech.

export const HIGH_RISK = /(删除|删掉|清空|清空回收站|格式化|卸载|付款|支付|转账|打款|汇款|发红包|密码|验证码|发送|发出去|发邮件|发布|提交订单|下单|购买|下单付款|关机|重启电脑|重置|覆盖保存)/i

// Cues that the speaker is retracting or correcting an earlier instruction.
export const CORRECTION = /(不要|别|不用|取消|算了|不对|不是|改一下|改成|换成|重新|重来|停一下|停下|停止)/

// Voice correction while a task is running interrupts the current run immediately,
// so it needs a deliberate phrase (>=4 chars, corrective verb at start), not a
// stray "别" or background TV saying "不是吧". Typed corrections stay permissive.
export function isSteerCommand(text) {
  const t = String(text || '').trim().replace(/\s/g, '')
  if (t.length < 4) return false
  return /^(?:不要|别|不是|不对，|不对,|改成|换成|改为|重新做|重来|只保留|只需要|别打开|别点)/.test(t) && !/^(?:不是吧|不是啊|不是呢|不是啊)/.test(t)
}

export function isHighRisk(text) {
  const t = String(text || '').trim()
  if (!t) return false
  // Asking how to do something (or about layer deletion in an editor) is not a
  // command to perform a destructive action.
  if (/^(?:教我|告诉我|解释|讲讲|怎么|如何|为什么|什么是)/.test(t)) return false
  return HIGH_RISK.test(t)
}

export function isStopCommand(text) {
  const t = String(text || '').trim().replace(/[。！!]+$/, '')
  return /^(?:请)?(?:停止|停下|停下来|别做了|停止执行|取消当前任务|暂停|停一下|stop)(?:吧|了)?$/i.test(t)
}

export function isMicOffCommand(text) {
  const t = String(text || '').trim().replace(/[。！!]+$/, '')
  return /^(?:关闭|关掉|停止)(?:麦克风|语音|收音|听写|语音输入)(?:吧)?$|^别听了$/i.test(t)
}

export function isConfirmWord(text) {
  // Explicit confirmation phrases only. Ambient speech / ASR noise very often
  // produces "对", "可以", "是的", "继续" — these must NEVER approve risky actions.
  return /^(?:确认|确认执行|确定执行|确认操作|确认继续执行|执行吧)$/i.test(String(text || '').trim().replace(/[。！!\s]+$/, ''))
}

const FILLER_NORM = new Set([
  '嗯', '恩', '嗯嗯', '啊', '啊啊', '哦', '噢', '喔', '呃', '额', '诶', '欸', '哎', '唉', '喂', '唔', '哼',
  '哈', '哈哈', '呵呵', '咦', '哟', '嘶', '嗯哼', '啊哈', '那个', '这个', '就是', '然后',
  '谢谢', '谢谢你', '谢谢观看', '感谢观看', '感谢收看', '字幕', '字幕组',
  'um', 'uh', 'hmm', 'ah', 'oh', 'eh', 'the', 'ok', 'okay',
])

export function isFillerText(text) {
  const raw = String(text || '').trim()
  if (!raw) return true
  if (isStopCommand(raw) || isMicOffCommand(raw) || isConfirmWord(raw) || isCancelWord(raw)) return false
  const norm = raw.replace(/[\s，。！？、,.!?；;：:…—\-·~～'"“”‘’（）()\[\]【】]/g, '').toLowerCase()
  if (!norm) return true
  if (FILLER_NORM.has(norm)) return true
  // Repeated single character ("嗯嗯嗯", "啊啊啊", "===") is noise.
  if (/^(.)\1+$/.test(norm)) return true
  const cjk = (norm.match(/[一-鿿]/g) || []).length
  // Non-control speech with fewer than 2 Chinese characters (or <3 ASCII letters) carries no reliable command.
  if (cjk < 2 && norm.replace(/[a-z0-9]/g, '').length === 0 && norm.length < 3) return true
  if (cjk === 0 && norm.length < 3) return true
  return false
}

export function isAmbiguousAck(text) {
  const t = String(text || '').trim().replace(/[。！!\s]+$/, '')
  return /^(?:对|可以|是的|好|好吧|行|是|继续|恩)$/i.test(t)
}

export function isCancelWord(text) {
  return /^(?:取消|算了|不用了|别做了|取消操作|不要执行)$/i.test(String(text || '').trim())
}

// Broader app-name vocabulary for quick recognition; C# LiveAction resolves
// App Paths, installed executables and Start Menu shortcuts for any safe name.
const KNOWN_APPS = [
  '微信', '企业微信', 'wechat', 'weixin', 'qq', 'tim', '飞书', 'feishu', 'lark', '钉钉', '腾讯会议', 'zoom',
  '记事本', 'notepad', '计算器', 'calculator', '画图', '小画家', 'paint', '写字板', '截图工具',
  'edge', '微软edge', 'chrome', '谷歌浏览器', '火狐', 'firefox', '浏览器',
  'vs code', 'vscode', 'visual studio code', 'code', '终端', 'windows terminal', 'powershell', '命令提示符', 'cmd',
  '资源管理器', '文件资源管理器', '我的电脑', '文件管理器', 'explorer', '任务管理器',
  '设置', '控制面板', '注册表', '记事本', '日历', '便笺', '便签', '相机',
  'word', 'excel', 'powerpoint', 'ppt', 'outlook', 'wps', 'onenote', 'pdf',
  '网易云音乐', 'qq音乐', '酷狗音乐', 'spotify', 'b站', '哔哩哔哩', 'steam',
]

const NEGATIVE_BEFORE = /(不要|别|不准|不要帮我|不想|能否不|先别|无需)/

export function matchInstantAction(text, { drive = true, partial = false } = {}) {
  const raw = String(text || '').trim().replace(/\s+/g, ' ')
  const clean = raw.replace(/[。！!]+$/, '').trim()
  if (!clean || clean.length > 80) return null
  if (NEGATIVE_BEFORE.test(clean) || /(?:然后|接着|再|同时)(?:删除|发送|付款|支付|清空)/.test(clean)) return null
  if (isStopCommand(clean) || isMicOffCommand(clean) || isHighRisk(clean)) return null

  // Open an application by spoken name. Only the first clause is considered,
  // so "打开微信然后..." can execute its first step before the sentence ends.
  const openMatch = clean.match(/^(?:帮我|麻烦|请|给我)?(?:打开|启动|开一下|打开一下|拉起)([^，。；、,.!?！？]{1,24}?)(?:然后|接着|再|[，。；、,.!?！？]|$)/)
  if (openMatch) {
    let target = openMatch[1].trim()
    target = target.replace(/(?:这个|那个)(?:软件|应用|程序)$/, '').replace(/(?:软件|应用)$/, '').trim()
    // Guard against unfinished targets like "打开微" or dangling connectors.
    if (target.length < 2 || /^(?:一个|一下|那个|这个)$/.test(target)) return null
    const known = KNOWN_APPS.some(k => target.toLowerCase() === k || target.toLowerCase().includes(k))
    if (!known && partial) {
      // Unknown app names from partial speech may still be a real installed app,
      // but only fire once at least 2 chars look settled and no risky tail follows.
      if (target.length < 2 || /[的了和跟与用去把被]$/.test(target)) return null
    }
    if (!/^[A-Za-z0-9\u4e00-\u9fff ._+()-]+$/.test(target)) return null
    return { kind: 'open', name: target, phrase: '打开' + target, stepKey: 'open:' + target.toLowerCase(), postsInput: false }
  }

  if (!drive) return null // scroll and key shortcuts only in control mode

  const scroll = clean.match(/^(?:帮我|请)?(?:往|向)?(上|下)(?:翻|滚动|滑)(?:一页|一下|一点)?(?:看看|看|吧)?$/)
  if (scroll) {
    const dir = scroll[1] === '上' ? 'up' : 'down'
    return { kind: 'scroll', target: dir, phrase: '往' + scroll[1] + '翻', stepKey: 'scroll:' + dir, postsInput: true }
  }
  if (/^(?:帮我|请)?(?:返回上一页|后退|退回上一页|回上一页)$/.test(clean)) {
    return { kind: 'hotkey', keys: 'alt+left', phrase: '返回上一页', stepKey: 'hotkey:alt+left', postsInput: true }
  }
  if (/^(?:帮我|请)?(?:切换窗口|换一个窗口|下一个窗口|切到下一个窗口)$/.test(clean)) {
    return { kind: 'hotkey', keys: 'alt+tab', phrase: '切换窗口', stepKey: 'hotkey:alt+tab', postsInput: true }
  }
  if (/^(?:帮我|请)?(?:下一个标签页|下个标签页|下一个标签|切换下一个标签页)$/.test(clean)) {
    return { kind: 'hotkey', keys: 'ctrl+tab', phrase: '下一个标签页', stepKey: 'hotkey:ctrl+tab', postsInput: true }
  }
  if (/^(?:帮我|请)?(?:上一个标签页|上个标签页|前一个标签页|切换上一个标签页)$/.test(clean)) {
    return { kind: 'hotkey', keys: 'ctrl+shift+tab', phrase: '上一个标签页', stepKey: 'hotkey:ctrl+shift+tab', postsInput: true }
  }
  if (/^(?:帮我)?(?:音量调大|调大音量|声音大一点|声音调大)$/.test(clean)) {
    return { kind: 'media', keys: 'volumeup', phrase: '音量调大', stepKey: 'media:up', postsInput: true }
  }
  if (/^(?:帮我)?(?:音量调小|调小音量|声音小一点|声音调小)$/.test(clean)) {
    return { kind: 'media', keys: 'volumedown', phrase: '音量调小', stepKey: 'media:down', postsInput: true }
  }
  if (/^(?:帮我)?(?:静音|取消静音)$/.test(clean)) {
    return { kind: 'media', keys: 'mute', phrase: '切换静音', stepKey: 'media:mute', postsInput: true }
  }
  return null
}

export function onlyCompletedInstant(text, completedKeys) {
  if (!completedKeys?.size) return false
  const clean = String(text || '').trim().replace(/[。！!]+$/, '')
  const step = matchInstantAction(clean, { drive: true, partial: false })
  return !!step && completedKeys.has(step.stepKey)
}

// Fast local readiness heuristic used when the model intent judge is slow or
// unavailable: a complete verb-object clause without dangling connectors.
export function localClauseReady(text) {
  const t = String(text || '').trim().replace(/[，。！？!]+$/, '')
  if (t.length < 5 || t.length > 160 || isHighRisk(t)) return false
  if (/(?:然后|接着|再|并且|顺便|把|将|给|向|到|在|找|搜索|查一下|打开|写|发给)$/i.test(t)) return false
  return /(?:打开|启动|点击|关掉|关闭|切换|搜索|查找|查一下|截图|整理|总结|归纳|翻译|写一?段|写个|创建|新建|删除|复制|粘贴|输入|保存|下载|播放|暂停|教我|告诉我|怎么用|怎么弄|设置|调整|改成|换成|画|标注|圈出|解释|分析一下|读一下|看看)/
    .test(t) || /[?？]$/.test(String(text || '').trim())
}
