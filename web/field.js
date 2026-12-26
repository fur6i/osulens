import { dot } from './charts.js'

const palette = ['#52dccc', '#b099ff', '#ffbc72', '#ff829f']
const clamp = x => Math.max(0, Math.min(1, x))

export function hiddenAlpha(dt, preempt) {
  const age = preempt - dt
  return Math.min(clamp(age / (.4 * preempt)), clamp((.7 * preempt - age) / (.3 * preempt)))
}

export function approach(dt, preempt) {
  return {
    scale: 1 + 3 * clamp(dt / preempt),
    alpha: clamp((preempt - dt) / (400 * Math.min(1, preempt / 450)))
  }
}

export function visualHits(play) {
  const times = new Map(play.analysis?.samples.map(([time, error]) => [time, time + error]))
  const hits = play.objects.map(([time, , , kind]) => kind === 1 ? times.get(time) ?? time : time)
  for (const [at, index] of play.analysis?.judgements?.events ?? []) hits[index] = at
  return hits
}

export function digitLayout(widths, overlap) {
  let x = (overlap * (widths.length - 1) - widths.reduce((a, b) => a + b, 0)) / 2
  return widths.map(width => {
    const center = x + width / 2
    x += width - overlap
    return center
  })
}

// Multiply RGB once per combo colour. Keep transparent edges and bound the cache.
function tinted(sprite, color) {
  const { bitmap } = sprite
  if (!color || color === '#ffffff') return bitmap
  sprite.tints ??= new Map()
  if (sprite.tints.has(color)) return sprite.tints.get(color)
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(384, bitmap.width)
  canvas.height = Math.min(384, bitmap.height)
  const c = canvas.getContext('2d')
  c.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const pixels = c.getImageData(0, 0, canvas.width, canvas.height)
  const rgb = [1,3,5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
  for (let i = 0; i < pixels.data.length; i += 4) {
    for (let j = 0; j < 3; j++) pixels.data[i + j] *= rgb[j]
  }
  c.putImageData(pixels, 0, 0)
  sprite.tints.set(color, canvas)
  return canvas
}

function stamp(c, sprite, x, y, scale, color, angle = 0, centered = true) {
  if (!sprite) return false
  const w = sprite.width * scale, h = sprite.height * scale
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.drawImage(tinted(sprite, color), centered ? -w / 2 : 0, centered ? -h / 2 : 0, w, h)
  c.restore()
  return true
}

function ring(c, x, y, radius, width, color) {
  c.beginPath()
  c.arc(x, y, radius, 0, 2 * Math.PI)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

function digits(c, skin, value, x, y, scale) {
  const sprites = [...String(value)].map(digit => skin.sprites['digit' + digit])
  if (sprites.every(Boolean)) {
    const offsets = digitLayout(sprites.map(s => s.width), skin.overlap)
    sprites.forEach((s, i) => stamp(c, s, x + offsets[i] * scale, y, scale))
  } else {
    c.save()
    c.font = `600 ${scale * (value > 99 ? 38 : 54)}px "Segoe UI",sans-serif`
    c.fillStyle = '#fff'
    c.textBaseline = 'middle'
    c.fillText(value, x, y)
    c.restore()
  }
}

function circle(c, skin, x, y, r, color, value, type) {
  const s = skin.sprites
  const base = s[type] ?? s.hitcircle
  const overlay = s[type] ? s[type + 'overlay'] : s.hitcircleoverlay
  const scale = r / 64
  if (!stamp(c, base, x, y, scale, color)) {
    dot(c, x, y, r, '#0b111c')
    dot(c, x, y, r, color + '47')
    ring(c, x, y, r - 1.6, 3.2, '#fff')
    ring(c, x, y, r - 5, 1, color)
  }
  if (!skin.hitcircleoverlayabovenumber) stamp(c, overlay, x, y, scale)
  if (value) digits(c, skin, value, x, y, scale)
  if (skin.hitcircleoverlayabovenumber) stamp(c, overlay, x, y, scale)
}

function track(c, skin, slider, progress, r, color, position, elapsed, bodyAlpha) {
  const { path, spans } = slider
  c.save()
  c.globalAlpha *= bodyAlpha
  const s = skin.sprites
  c.beginPath()
  for (const [x, y] of path) c.lineTo(x, y)
  c.lineCap = c.lineJoin = 'round'
  c.lineWidth = r * 2
  c.strokeStyle = skin.sliderborder ?? '#eeeeee'
  c.stroke()
  c.lineWidth = r * 1.8
  c.strokeStyle = skin.slidertrackoverride ?? '#192130'
  c.stroke()
  if (!skin.slidertrackoverride) {
    c.strokeStyle = color + '33'
    c.stroke()
  }
  const span = Math.floor(Math.max(0, progress) * spans)
  const end = span % 2 ? path[0] : path.at(-1)
  const near = span % 2 ? path[1] : path.at(-2)
  const [x,y] = end
  if (span < spans) circle(c, skin, x, y, r, color, null, 'sliderendcircle')
  if (span + 1 < spans) {
    const angle = Math.atan2(near[1] - y, near[0] - x)
    if (!stamp(c, s.reversearrow, x, y, r / 64, null, angle)) {
      c.save()
      c.translate(x, y)
      c.rotate(angle)
      c.beginPath()
      c.moveTo(-r * .2, -r * .4)
      c.lineTo(r * .25, 0)
      c.lineTo(-r * .2, r * .4)
      c.strokeStyle = '#fff'
      c.lineWidth = r * .18
      c.stroke()
      c.restore()
    }
  }
  c.restore()
  if (progress < 0 || progress > 1) return
  const [bx, by] = position(slider, progress)
  const [dx, dy] = position(slider, Math.min(1, progress + .001 / spans))
  const frame = Math.floor(elapsed / 33) % (skin.ballFrames || 1)
  const ball = s['sliderb' + frame] ?? s.sliderb
  const tint = skin.sliderballtint ? color : skin.sliderball
  const angle = Math.atan2(dy - by, dx - bx) + (skin.sliderballflip && span % 2 ? Math.PI : 0)
  if (!stamp(c, ball, bx, by, r / 64, tint, angle)) {
    dot(c, bx, by, r * .88, color)
    ring(c, bx, by, r * .88, 2, '#fff')
  }
  if (!stamp(c, s.sliderfollowcircle, bx, by, r / 64)) ring(c, bx, by, r * 1.9, 2, '#ffffff94')
}

function spinner(c, skin, progress, cursor, hidden, automatic) {
  const s = skin.sprites
  const angle = automatic ?? (cursor ? Math.atan2(cursor[1] - 192, cursor[0] - 256) : 0)
  if (!s['spinner-circle'] && !s['spinner-bottom'] && !s['spinner-middle']) {
    ring(c, 256, 192, 132, 8, '#323444')
    ring(c, 256, 192, 26, 3, palette[0])
    dot(c, 256 + Math.cos(angle) * 132, 192 + Math.sin(angle) * 132, 8, '#fff')
  }
  for (const layer of ['bottom', 'circle', 'top', 'middle2', 'middle']) {
    stamp(c, s['spinner-' + layer], 256, 192, .625, null, layer === 'middle' ? 0 : angle)
  }
  if (s['spinner-glow'] && progress > 0) {
    c.save()
    c.globalAlpha *= clamp(progress)
    c.globalCompositeOperation = 'lighter'
    stamp(c, s['spinner-glow'], 256, 192, .625)
    c.restore()
  }
  if (hidden) return
  const left = 1 - clamp(progress)
  if (!stamp(c, s['spinner-approachcircle'], 256, 192, .625 * left)) {
    ring(c, 256, 192, 166 * left, 2, '#fff')
  }
}

function followPoints(c, scene, objects, visible, skin, t, r) {
  if (!scene?.combos) return
  c.save()
  for (const i of visible) {
    if (!i || scene.combos[i][1] < 2) continue
    const slider = scene.sliders[i - 1]
    const [x, y] = slider?.spans % 2 ? slider.path.at(-1) : objects[i - 1].slice(1)
    const [time, nx, ny] = objects[i]
    const start = scene.ends[i - 1]
    const shift = -scene.stacks[i - 1] * r / 10
    const offset = -scene.stacks[i] * r / 10 - shift
    const dx = nx - x + offset, dy = ny - y + offset
    const distance = Math.hypot(dx, dy)
    const count = Math.min(20, Math.floor((distance - 2 * r) / 32))
    for (let j = 1; j <= count; j++) {
      const u = (r + (distance - 2 * r) * j / (count + 1)) / distance
      const at = start + (time - start) * u
      c.globalAlpha = .72 * clamp((t - at + Math.min(scene.preempt, 550)) / 230) * clamp((at - t + 60) / 100)
      const px = x + shift + dx * u, py = y + shift + dy * u
      if (!stamp(c, skin.sprites.followpoint, px, py, .625, null, Math.atan2(dy, dx))) {
        dot(c, px, py, 2.4, '#ffffff')
      }
    }
  }
  c.restore()
}

export function field(c, play, t, skin, visible, cursor, position) {
  const { scene, objects } = play
  const hidden = play.mods.includes('HD')
  const r = 54.4 - 4.48 * play.map.cs
  const preempt = scene?.preempt ?? 550
  const colors = skin.colors.length ? skin.colors : palette
  followPoints(c, scene, objects, visible, skin, t, r)
  const rings = []
  for (const i of visible) {
    const [time, x, y, kind] = objects[i]
    const [index, value] = scene?.combos?.[i] ?? [0, null]
    const color = colors[index % colors.length]
    const slider = scene?.sliders[i]
    const end = scene?.ends[i] ?? time
    const dt = time - t
    const progress = -dt / Math.max(1, end - time)
    const shift = -(scene?.stacks[i] ?? 0) * r / 10
    const { scale, alpha } = approach(dt, preempt)
    c.save()
    c.translate(shift, shift)
    c.globalAlpha = alpha * clamp(1 - (t - end) / 150)
    if (kind === 8) spinner(c, skin, progress, cursor, hidden, play.mods.includes('SO') ? Math.max(0,-dt) * .03 : null)
    if (slider) {
      const fadeStart = time - preempt + 400 * Math.min(1, preempt / 450)
      const bodyAlpha = hidden ? clamp((end-t) / Math.max(1,end-fadeStart)) ** 2 : 1
      track(c, skin, slider, progress, r, color, position, -dt, bodyAlpha)
    }
    const fade = clamp((t - play.visualHits[i]) / 125)
    if (kind !== 8 && fade < 1) {
      c.globalAlpha = (hidden ? hiddenAlpha(dt, preempt) : alpha) * (1 - fade)
      circle(c, skin, x, y, r * (1 + fade * .33), color, fade ? null : value,
        slider ? 'sliderstartcircle' : 'hitcircle')
      if (dt >= 0 && !fade && (!hidden || i === play.firstCircle)) {
        rings.push([x + shift, y + shift, scale, color, alpha])
      }
    }
    c.restore()
  }
  c.save()
  for (const [x, y, scale, color, alpha] of rings) {
    c.globalAlpha = alpha
    if (!stamp(c, skin.sprites.approachcircle, x, y, r * scale / 64, color)) {
      ring(c, x, y, r * scale, 2.4, color)
    }
  }
  c.restore()
}

export function pointer(c, skin, frames, end, cursor, t, size) {
  const [x, y, mask] = cursor
  const s = skin.sprites
  const scale = size * .625
  const rotation = t / 1500
  c.save()
  let nx = x, ny = y
  for (let i = end - 1; i >= Math.max(0, end - 32); i--) {
    const [time, px, py] = frames[i]
    if (time < t - 110) break
    c.globalAlpha = .65 * (1 - (t - time) / 110)
    const steps = s.cursormiddle ? Math.min(24, Math.ceil(Math.hypot(nx - px, ny - py) / 3)) : 1
    for (let j = 1; j <= steps; j++) {
      if (!stamp(c, s.cursortrail, nx + (px - nx) * j / steps, ny + (py - ny) * j / steps,
        scale, null, skin.cursortrailrotate ? rotation : 0) && !s.cursor) dot(c, px, py, 4 * size, '#ffe392')
    }
    nx = px
    ny = py
  }
  c.restore()
  const pulse = mask & 3 && skin.cursorexpand !== false ? 1.18 : 1
  if (!stamp(c, s.cursor, x, y, scale * pulse, null, skin.cursorrotate ? rotation : 0, skin.cursorcentre)) {
    dot(c, x, y, size * pulse * 8, '#201422')
    dot(c, x, y, size * pulse * 6.5, '#ffdc63')
    dot(c, x, y, size * 2.7, '#fff')
  }
  stamp(c, s.cursormiddle, x, y, scale)
}
