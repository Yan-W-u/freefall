// Parser for Freefall draw lines (docs/draw.md grammar) and converter into
// plain render primitives for the Windows WPF overlay. Coordinates coming in
// from Rust are screenshot-frame pixels with a global screen `region`; outgoing
// geometry is global screen pixels (WPF converts via PointFromScreen).

export const NAMED_COLORS = {
  red: '#FF5A5F', orange: '#FF9F2E', yellow: '#FFD84D', green: '#34C759',
  mint: '#63E6BE', teal: '#14B8A6', cyan: '#22D3EE', blue: '#3B82F6',
  indigo: '#6366F1', purple: '#A855F7', pink: '#EC4899', brown: '#B07855',
  gray: '#9CA3AF', white: '#FFFFFF', black: '#1F2937',
}

const ALIASES = {
  rect: 'box', rectangle: 'box', oval: 'ellipse', polyline: 'stroke',
  highlighter: 'marker', badge: 'step', eraser: 'erase', callout: 'card',
}

const DRAW_VERBS = new Set([
  'box', 'highlight', 'circle', 'ellipse', 'line', 'arrow', 'stroke', 'step',
  'label', 'card', 'text', 'pen', 'marker', 'erase', 'answer', 'clear', 'point',
])

const OPTION_KEYS = new Set(['id', 'color', 'colour', 'width', 'speed', 'icon', 'keep', 'straight'])

export const DEFAULT_STYLE = Object.freeze({
  bg: '#E6192233',       // translucent dark card background (#AARRGGBB)
  fg: '#F8FAFC',         // reply text colour
  accent: '#38BDF8',     // default annotation stroke
  fontSize: 20,
})

export function tokenize(line) {
  const out = []
  let i = 0
  const n = line.length
  while (i < n) {
    while (i < n && (/\s/.test(line[i]) || line[i] === ',')) i++
    if (i >= n) break
    const quote = line[i] === '"' || line[i] === "'" ? line[i] : null
    if (quote) {
      i++
      let value = ''
      let closed = false
      while (i < n) {
        const ch = line[i++]
        if (ch === '\\' && i < n) {
          const next = line[i++]
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next
          continue
        }
        if (ch === quote) { closed = true; break }
        value += ch
      }
      if (!closed) return null
      out.push({ t: value, quoted: true })
      // Consume a comma separator right after a quoted string.
      while (i < n && (line[i] === ',' || /\s/.test(line[i]))) i++
      continue
    }
    let value = ''
    while (i < n && !/\s/.test(line[i]) && line[i] !== ',') value += line[i++]
    out.push({ t: value, quoted: false })
  }
  return out
}

function toHex(raw) {
  if (!raw) return null
  const s = String(raw).trim()
  if (s.startsWith('#')) {
    if (/^#[0-9a-fA-F]{8}$/.test(s)) return argbFromRgba(s)
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : null
  }
  return NAMED_COLORS[s.toLowerCase()] || null
}

function argbFromRgba(hex) {
  // draw.py uses #RRGGBBAA; WPF brushes use #AARRGGBB.
  const h = hex.slice(1)
  return '#' + h.slice(6, 8).toUpperCase() + h.slice(0, 6).toUpperCase()
}

export function parseColor(raw) {
  return toHex(raw)
}

const num = s => s !== undefined && /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : null

export function parseDrawLine(raw) {
  let line = String(raw || '').trim()
  if (!line) return null
  let toks = tokenize(line)
  if (!toks || !toks.length) return null
  if (!toks[0].quoted && toks[0].t.toLowerCase() === 'ink' && toks.length > 1) {
    toks = toks.slice(1)
  }
  if (!toks.length || toks[0].quoted) return null
  const rawVerb = toks[0].t.toLowerCase()
  const verb = ALIASES[rawVerb] || rawVerb
  if (!DRAW_VERBS.has(verb)) return null

  const opts = {}
  const pos = []
  for (const tok of toks.slice(1)) {
    const s = tok.t
    if (!tok.quoted) {
      if (s.startsWith('@') && s.length > 1) { opts.id = s.slice(1); continue }
      if (s === 'keep' || s === 'straight') { opts[s] = true; continue }
      const eq = s.indexOf('=')
      if (eq > 0) {
        const key = s.slice(0, eq).toLowerCase()
        if (OPTION_KEYS.has(key)) {
          opts[key === 'colour' ? 'color' : key] = s.slice(eq + 1)
          continue
        }
      }
    }
    pos.push(tok)
  }

  const optColor = parseColor(opts.color)
  const width = opts.width !== undefined ? Math.min(24, Math.max(1, Number(opts.width) || 3)) : null
  const base = { verb, id: opts.id || '', color: optColor, width, keep: !!opts.keep, straight: !!opts.straight }

  if (verb === 'clear') return base
  if (verb === 'erase') {
    if (opts.id) return { ...base, targetId: opts.id }
    if (pos.length && pos[0].t.startsWith('#')) return { ...base, targetId: pos[0].t.slice(1) }
    const v = pos.slice(0, 4).map(p => num(p.t))
    if (v.length === 4 && v.every(n => n !== null)) return { ...base, eraseRect: v }
    return null
  }
  const nums = (count, start = 0) => {
    const out = pos.slice(start, start + count).map(p => num(p.t))
    return out.length === count && out.every(n => n !== null) ? out : null
  }
  const joinText = (from, fallback = '') => {
    const rest = pos.slice(from).map(p => p.t)
    return rest.length ? rest.join(' ') : fallback
  }
  const stripHashLabel = idx => {
    const tok = pos[idx]
    return tok && tok.t.startsWith('#') && !tok.quoted ? null : tok?.t
  }

  if (verb === 'box' || verb === 'highlight' || verb === 'ellipse') {
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, x: 0, y: 0, w: 0, h: 0, elementShape: true, label: joinText(1), text: joinText(1) }
    }
    const r = nums(4)
    return r ? { ...base, x: r[0], y: r[1], w: r[2], h: r[3], label: joinText(4) } : null
  }
  if (verb === 'circle') {
    // If the model passed #N (resolved into rect by Rust), rect is used instead.
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, elementCircle: true, label: joinText(1) }
    }
    const r = nums(3)
    return r ? { ...base, cx: r[0], cy: r[1], r: Math.max(1, r[2]), label: joinText(3) } : null
  }
  if (verb === 'line' || verb === 'arrow') {
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, elementShape: true, x: 0, y: 0, x2: 0, y2: 0, label: joinText(1), text: joinText(1) }
    }
    const r = nums(4)
    return r ? { ...base, x: r[0], y: r[1], x2: r[2], y2: r[3], label: joinText(4) } : null
  }
  if (verb === 'stroke') {
    const pts = pos.map(p => num(p.t))
    return pts.length >= 4 && pts.length % 2 === 0 && pts.every(n => n !== null)
      ? { ...base, points: pts } : null
  }
  if (verb === 'pen' || verb === 'marker') {
    if (pos.length < 4 || pos.length % 2 !== 0) return null
    const numsList = pos.map(p => num(p.t))
    if (numsList.some(n => n === null)) return null
    let x = numsList[0], y = numsList[1]
    const pts = [x, y]
    for (let i = 2; i < numsList.length; i += 2) {
      x += numsList[i]; y += numsList[i + 1]
      pts.push(x, y)
    }
    return { ...base, points: pts }
  }
  if (verb === 'step') {
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, elementStep: Number(pos[0].t.slice(1)), label: joinText(1) }
    }
    const r = nums(3)
    return r ? { ...base, n: Math.min(99, Math.max(1, Math.round(r[0]))), x: r[1], y: r[2], label: joinText(3) } : null
  }
  if (verb === 'label' || verb === 'text' || verb === 'card') {
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, elementLabel: true, label: joinText(1), text: joinText(1) }
    }
    const xy = nums(2)
    if (!xy) return null
    const text = stripHashLabel(2) || joinText(2)
    return text ? { ...base, x: xy[0], y: xy[1], text, label: text } : null
  }
  if (verb === 'point') {
    // point X Y ["label"] from the Guide prompt, or point #N ["label"].
    if (pos.length && pos[0].t.startsWith('#')) {
      return { ...base, elementPoint: true, x: 0, y: 0, text: joinText(1), label: joinText(1) }
    }
    const xy = nums(2)
    if (!xy) return null
    return { ...base, x: xy[0], y: xy[1], text: joinText(2), label: joinText(2) }
  }
  if (verb === 'answer') {
    const xy = nums(2)
    if (xy && pos.length >= 3) {
      const text = pos.slice(2).map(p => p.t).join(' ')
      return text ? { ...base, x: xy[0], y: xy[1], hasPos: true, text } : null
    }
    const text = (pos[0]?.t.startsWith('#') ? pos.slice(1) : pos).map(p => p.t).join(' ').trim()
    return text ? { ...base, text } : null
  }
  return null
}

export function localOverlayCommand(text) {
  const raw = String(text || '').trim().replace(/[。！!]+$/, '').trim()
  if (!raw || raw.length > 80) return null
  // Never steal desktop wallpaper or app-theme requests.
  if (/壁纸|桌面背景|桌面主题|系统主题|深色模式|夜间模式/.test(raw) && !/标注|卡片|气泡|提示框|屏幕上的字/.test(raw)) return null

  if (/^(?:把)?(?:屏幕上的)?(?:所有|全部)?(?:标注|标记|批注|画的东西|圈圈|箭头|记号)?(?:全部)?(?:擦掉|清除|清掉|抹掉)$/.test(raw)
    || /^(?:清除|清空|擦掉|清掉)(?:所有)?(?:标注|标记|批注)$/.test(raw)
    || /^(?:clear|clear marks|clear drawings|erase all)$/i.test(raw)) {
    return { action: 'clear', label: '已清除屏幕标注' }
  }
  if (/^(?:隐藏|收起)(?:所有)?(?:标注|标记|文字卡片|屏幕标注)$/.test(raw)) {
    return { action: 'hide-marks', label: '已隐藏屏幕标注' }
  }
  if (/^(?:显示|恢复|展开)(?:所有)?(?:标注|标记|文字卡片|屏幕标注)$/.test(raw)) {
    return { action: 'show-marks', label: '已显示屏幕标注' }
  }

  const colorWords = [
    ['浅蓝', '#7DD3FC'], ['深蓝', '#2563EB'], ['天蓝', '#38BDF8'], ['湖蓝', '#0EA5E9'],
    ['深绿', '#15803D'], ['浅绿', '#86EFAC'], ['墨绿', '#166534'],
    ['粉红', '#EC4899'], ['深紫', '#7E22CE'], ['浅紫', '#C084FC'],
    ['深灰', '#4B5563'], ['浅灰', '#E5E7EB'], ['金色', '#F5C542'],
    ['红色', '#FF5A5F'], ['红', '#FF5A5F'], ['橙色', '#FF9F2E'], ['橘色', '#FF9F2E'],
    ['黄色', '#FFD84D'], ['黄', '#FFD84D'], ['绿色', '#34C759'], ['绿', '#34C759'],
    ['青色', '#2DD4BF'], ['青', '#2DD4BF'], ['蓝色', '#3B82F6'], ['蓝', '#3B82F6'],
    ['紫色', '#A855F7'], ['紫', '#A855F7'], ['粉色', '#EC4899'], ['粉', '#EC4899'],
    ['白色', '#FFFFFF'], ['白', '#FFFFFF'], ['黑色', '#111827'], ['黑', '#111827'],
    ['灰色', '#9CA3AF'], ['灰', '#9CA3AF'],
  ]
  const hexMatch = raw.match(/#[0-9a-fA-F]{6}\b/)
  const findColor = segment => {
    if (!segment) return null
    const hm = segment.match(/#[0-9a-fA-F]{6}\b/)
    if (hm) return hm[0].toUpperCase()
    for (const [name, hex] of colorWords) if (segment.includes(name)) return hex
    return null
  }

  const isOverlayContext = /标注|卡片|气泡|提示|文字|字体|字色|背景|底色|字卡|屏幕上的字/.test(raw)
  const patch = {}
  if (isOverlayContext) {
    const bgSegMatch = raw.match(/(?:背景色|背景颜色|背景|底色)(?:改成|换成|变成|调为|设为|调成|是|为)?\s*([^，。,.\s]+)/)
    if (bgSegMatch && !/壁纸/.test(raw)) {
      const c = findColor(bgSegMatch[1]) || (raw.includes('透明') && bgSegMatch.index >= 0 ? 'transparent' : null)
      if (c) {
        if (c === 'transparent') patch.bg = '#99111827'
        else if (c === '#111827') patch.bg = '#F2111827'
        else patch.bg = '#E6' + c.slice(1)
      }
    }
    const fgSegMatch = raw.match(/(?:文字颜色|字的颜色|字体颜色|文字|字体|字色|字)(?:改成|换成|变成|调为|设为|调成|是|为)?\s*([^，。,.\s]+)/)
    if (fgSegMatch) {
      const c = findColor(fgSegMatch[1])
      if (c && c !== 'transparent') patch.fg = c
    }
  } else if (/^(?:把)?(?:它|这个|这个颜色|颜色)(?:改成|换成)/.test(raw)) {
    const c = findColor(raw)
    if (c) patch.fg = c
  }
  void hexMatch

  let fontDelta = 0, fontSize = 0
  if (/(?:字体|字号|字)(?:再)?(?:大一点|大一些|放大|变大|加大|调大)|(?:放大|加大)(?:字体|字号)/.test(raw)) fontDelta = 4
  else if (/(?:字体|字号|字)(?:再)?(?:小一点|小一些|缩小|变小|减小|调小)|(?:缩小|减小)(?:字体|字号)/.test(raw)) fontDelta = -4
  const sizeMatch = raw.match(/(?:字号|字体(?:大小)?)\s*(?:改成|调到|设为)?\s*(\d{2})|(\d{2})\s*(?:号字|px|像素)/)
  if (sizeMatch) fontSize = Number(sizeMatch[1] || sizeMatch[2])
  if (fontDelta || fontSize) { patch.fontDelta = fontDelta; patch.fontSize = fontSize }

  if (!Object.keys(patch).length) return null
  return { action: 'style', patch, label: '已更新文字与标注样式' }
}

function makeMapper(region, frame) {
  const rx = Number(region?.[2]) || Number(frame?.[0]) || 1
  const ry = Number(region?.[3]) || Number(frame?.[1]) || 1
  const fw = Number(frame?.[0]) || rx
  const fh = Number(frame?.[1]) || ry
  const left = Number(region?.[0]) || 0
  const top = Number(region?.[1]) || 0
  const kx = rx / fw, ky = ry / fh
  return {
    x: v => left + v * kx,
    y: v => top + v * ky,
    w: v => v * kx,
    h: v => v * ky,
  }
}

export function wireToOverlay(payload, style = DEFAULT_STYLE) {
  if (!payload) return null
  const p = parseDrawLine(payload.line)
  if (!p) return null
  if (p.verb === 'clear') return { op: 'clear' }
  const m = makeMapper(payload.region, payload.frame)
  const rect = Array.isArray(payload.rect) && payload.rect.length === 4 && payload.rect.every(v => Number.isFinite(v))
    ? payload.rect : null
  // Never draw element references at (0,0) when the element table is absent.
  if ((p.elementShape || p.elementCircle || p.elementStep || p.elementLabel || p.elementPoint) && !rect) return null
  const base = {
    id: p.id || '', color: p.color || style.accent, width: p.width || (p.verb === 'marker' ? 14 : 3),
    keep: !!p.keep, ttl: p.keep ? 0 : 9000, bg: p.color ? p.color : style.bg, fg: style.fg,
    fontSize: style.fontSize,
  }
  switch (p.verb) {
    case 'erase':
      if (p.targetId) return { ...base, op: 'erase', targetId: p.targetId }
      if (p.eraseRect) return { ...base, op: 'erase', x: m.x(p.eraseRect[0]), y: m.y(p.eraseRect[1]), w: m.w(p.eraseRect[2]), h: m.h(p.eraseRect[3]) }
      return null
    case 'box':
    case 'highlight': {
      const r = rect ? [m.x(rect[0]), m.y(rect[1]), m.w(rect[2]), m.h(rect[3])] : [m.x(p.x), m.y(p.y), m.w(p.w), m.h(p.h)]
      return { ...base, op: p.verb === 'highlight' ? 'highlight' : 'box', x: r[0], y: r[1], w: r[2], h: r[3], text: p.label || '' }
    }
    case 'circle':
    case 'ellipse': {
      let r
      if (rect) {
        const pad = p.elementCircle ? 12 : 8
        r = [m.x(rect[0]) - pad, m.y(rect[1]) - pad, m.w(rect[2]) + pad * 2, m.h(rect[3]) + pad * 2]
      } else if (p.verb === 'circle') {
        const cx = m.x(p.cx), cy = m.y(p.cy), rx = m.w(p.r), ry = m.h(p.r)
        r = [cx - rx, cy - ry, rx * 2, ry * 2]
      } else r = [m.x(p.x), m.y(p.y), m.w(p.w), m.h(p.h)]
      return { ...base, op: 'ellipse', x: r[0], y: r[1], w: r[2], h: r[3], text: p.label || '' }
    }
    case 'line':
    case 'arrow': {
      const r = rect
        ? { x1: m.x(rect[0] + rect[2] / 2), y1: m.y(rect[1] + rect[3]), x2: m.x(rect[0] + rect[2] / 2), y2: m.y(rect[1] + rect[3] + 70) }
        : { x1: m.x(p.x), y1: m.y(p.y), x2: m.x(p.x2), y2: m.y(p.y2) }
      return { ...base, op: p.verb === 'arrow' ? 'arrow' : 'line', x: r.x1, y: r.y1, x2: r.x2, y2: r.y2, text: p.label || '' }
    }
    case 'stroke':
    case 'pen':
    case 'marker': {
      const pts = []
      for (let i = 0; i < p.points.length; i += 2) pts.push(m.x(p.points[i]), m.y(p.points[i + 1]))
      return { ...base, op: 'polyline', points: pts, opacity: p.verb === 'marker' ? 0.45 : 1, width: p.width || (p.verb === 'marker' ? 14 : 4) }
    }
    case 'step': {
      const x = rect ? m.x(rect[0]) : m.x(p.x), y = rect ? m.y(rect[1]) : m.y(p.y)
      return { ...base, op: 'step', x, y, n: p.n || p.elementStep || 1, text: p.label || '', width: 1 }
    }
    case 'label':
    case 'card':
    case 'text': {
      const x = rect ? m.x(rect[0]) : m.x(p.x), y = rect ? m.y(rect[1]) : m.y(p.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null
      const text = p.text || p.label || ''
      const op = p.verb === 'card' ? 'caption' : p.verb
      return { ...base, op, x, y, text, fg: p.verb === 'text' && p.color ? p.color : style.fg, bg: style.bg, keep: p.keep, ttl: p.keep ? 0 : 9000 }
    }
    case 'point': {
      const x = rect ? m.x(rect[0] + rect[2] / 2) : m.x(p.x)
      const y = rect ? m.y(rect[1] + rect[3] / 2) : m.y(p.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null
      return { ...base, op: 'point', x, y, text: p.text || '', ttl: p.keep ? 0 : 9000 }
    }
    case 'answer': {
      // Skydive-style transient caption: anchored by collab.js near last target,
      // or bottom subtitle band by OverlayRenderer when no coordinates exist.
      const out = { ...base, op: 'caption', text: p.text, bg: style.bg, fg: style.fg, ttl: p.keep ? 0 : 9000, keep: false }
      if (p.hasPos) { out.x = m.x(p.x); out.y = m.y(p.y) }
      return out
    }
    default:
      return null
  }
}
