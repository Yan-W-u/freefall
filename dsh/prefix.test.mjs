import assert from 'node:assert/strict'
import { detectFirstStep } from './prefix.js'

assert.equal(detectFirstStep('打开VS Code').phrase, '打开VS Code')
assert.equal(detectFirstStep('往上滚动').phrase, '往上翻')
for (const text of ['', '帮我打开', '打开微信，把文件删掉', '取消', '不要付款', '发送消息'])
  assert.equal(detectFirstStep(text), null, text)
console.log('prefix ok')
