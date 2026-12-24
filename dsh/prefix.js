// Decide only an observable first step from the partial transcript. Do not
// send a task or infer consent here; the user still confirms a run in the bar.
const DANGEROUS = /(删除|删掉|发送|发出去|付款|支付|转账|清空|格式化|卸载|关机|重启|不要|别|算了|取消|停止)/
const OPEN = /^(?:帮我|请|麻烦)?(?:打开|启动|切到|切换到|进入)([^，。；、,.!?！？]{1,24}?)(?:然后|接着|再|[，。；、,.!?！？]|$)/
const SCROLL = /^(?:帮我|请)?(?:往|向)?(上|下)(?:翻|滚动|滑)(?:一页|一下|一点)?/

export function detectFirstStep(partial) {
  const text = String(partial || '').trim()
  if (text.length < 3 || DANGEROUS.test(text)) return null
  const open = text.match(OPEN)
  if (open && open[1].trim()) {
    const target = open[1].trim()
    return { kind: 'open', target, phrase: '打开' + target }
  }
  const scroll = text.match(SCROLL)
  if (scroll) return { kind: 'scroll', target: scroll[1], phrase: '往' + scroll[1] + '翻' }
  return null
}
