const early = '#61ecd0', late = '#b7acf9', ink = '#a5abb4', grid = '#303338'
const pad = n => String(n).padStart(2, '0')
export function clock(ms) {
  const secs = Math.floor(Math.max(ms, 0) / 1000)
  return `${Math.floor(secs / 60)}:${pad(secs % 60)}`
}

export function surface(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight
  const ratio = window.devicePixelRatio || 1
  if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio)
  if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio)
  const c = canvas.getContext('2d')
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.clearRect(0, 0, w, h)
  c.font = '12px "Cascadia Mono", Consolas, monospace'
  c.textAlign = 'center'
  return { c, w, h }
}

export function line(c, x1, y1, x2, y2, color = grid) {
  c.beginPath()
  c.moveTo(x1, y1)
  c.lineTo(x2, y2)
  c.strokeStyle = color
  c.stroke()
}

export function dot(c, x, y, radius, color) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, radius, 0, Math.PI * 2)
  c.fill()
}

export function distribution(samples) {
  let bound = 12
  const bins = new Map()
  for (const [time, error] of samples) {
    const key = Math.floor(error / 4)
    if (!bins.has(key)) bins.set(key, [])
    bins.get(key).push({ time: time + error, error })
    bound = Math.max(bound, Math.abs(key), key + 1)
  }
  return { bins, bound: Math.ceil(bound / 4) * 4 }
}

export function binLabel(key) {
  return `${key * 4} to ${key * 4 + 3} ms`.replaceAll('-', '−')
}

export function binAt(x, width, bound) {
  const relative = (x - 36) / (width - 56)
  return relative < 0 || relative >= 1 ? null : Math.floor(relative * 2 * bound) - bound
}

function histogram(canvas, { bins, bound }, active) {
  const { c, w, h } = surface(canvas)
  const step = (w - 56) / (bound * 2)
  const mid = 36 + (w - 56) / 2
  const max = Math.max(...Array.from(bins.values(), group => group.length))
  const tick = Math.max(1, Math.ceil(max / 4))
  const base = h - 26
  const scale = (base - 14) / (tick * 4)
  c.fillStyle = ink
  for (let i = 0; i <= 4; i++) {
    const y = base - scale * tick * i
    line(c, 36, y, w - 20, y)
    c.fillText(i * tick, 13, y + 4)
    const key = (i - 2) * bound / 2
    c.fillText((key > 0 ? '+' : '') + key * 4, mid + key * step, h - 5)
  }
  if (active !== null) {
    c.fillStyle = '#ffffff19'
    c.fillRect(mid + active * step, 6, step, base - 6)
  }
  for (const [key, group] of bins) {
    const height = Math.max(1.5, group.length * scale)
    c.globalAlpha = active === null || key === active ? 1 : 0.48
    c.fillStyle = key < 0 ? early : late
    c.beginPath()
    c.roundRect(mid + key * step + 1, base - height, Math.max(1, step - 2), height, [2, 2, 0, 0])
    c.fill()
  }
  c.globalAlpha = 1
  line(c, mid, 5, mid, base, '#d6dbe8')
}

export function ppHistory(plays) {
  return plays.filter(p => p.pp != null).slice(0,48).map(p => p.pp).reverse()
}

export function nearestSample(samples, time) {
  if (!samples.length) return -1
  let lo = 0, hi = samples.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (samples[mid][0] < time) lo = mid + 1
    else hi = mid
  }
  return lo && time - samples[lo-1][0] <= samples[lo][0] - time ? lo-1 : lo
}

export function inspectTimeline(canvas, readout, samples, duration) {
  let index = -1
  const original = readout.textContent
  const draw = () => {
    timeline(canvas, samples, duration, index)
    if (index < 0) readout.textContent = original
    else {
      const [time, error] = samples[index]
      readout.textContent = `${preciseClock(time)} · ${error > 0 ? '+' : ''}${error} ms`
    }
  }
  function choose(i) {
    if (i !== index) { index = i; draw() }
  }
  canvas.onpointermove = canvas.onpointerdown = e =>
    choose(nearestSample(samples, (e.offsetX-35)*duration/Math.max(1,canvas.clientWidth-56)))
  canvas.onpointerleave = canvas.onblur = () => choose(-1)
  canvas.onkeydown = e => {
    if (e.key === 'Home') choose(0)
    else if (e.key === 'End') choose(samples.length-1)
    else if (e.key === 'ArrowRight') choose(Math.min(index+1,samples.length-1))
    else if (e.key === 'ArrowLeft') choose(Math.max(index-1,0))
    else if (e.key === 'Escape') choose(-1)
    else return
    e.preventDefault()
  }
  draw()
  return draw
}

function timeline(canvas, samples, duration, selected) {
  const { c, w, h } = surface(canvas)
  const left = 35, width = w - left - 21
  const mid = (h - 20) / 2
  const x = t => left + width * t / duration
  let bound = 40
  for (const [, error] of samples) bound = Math.max(bound, 20 * Math.ceil(Math.abs(error) / 20))
  const y = d => mid + (mid - 12) * d / bound
  c.fillStyle = ink
  for (const d of [-bound, 0, bound]) {
    c.fillText((d > 0 ? '+' : '') + d, 14, y(d) + 4)
    line(c, left, y(d), x(duration), y(d), d ? grid : '#828a94')
  }
  const ticks = Math.max(2, Math.floor(width / 110))
  for (let i = 0; i <= ticks; i++) {
    const t = duration * i / ticks
    if (i && i !== ticks) line(c, x(t), 8, x(t), h-24, '#ffffff0d')
    c.fillText(clock(t), x(t), h - 2)
  }
  c.globalAlpha = .86
  for (const [t, error] of samples) {
    dot(c, x(t), y(error), 2, error < 0 ? early : late)
  }
  c.globalAlpha = 1
  if (selected >= 0) {
    const [time, error] = samples[selected]
    line(c,x(time),4,x(time),h-22,'#d7dae0')
    dot(c,x(time),y(error),6,'#17191b')
    dot(c,x(time),y(error),4,error < 0 ? early : late)
  }
}

// The native select provides the same actions for keyboard and touch users.
export function timingControls(samples, seek, highlight) {
  const canvas = document.querySelector('#histogram')
  const choice = document.querySelector('#bin')
  const hint = document.querySelector('#binHint')
  const prev = document.querySelector('#earlier')
  const next = document.querySelector('#later')
  const dist = distribution(samples)
  let selected = null, index = 0

  for (const key of [...dist.bins.keys()].sort((a, b) => a - b)) {
    choice.add(new Option(binLabel(key), key))
  }
  function preview(key) {
    histogram(canvas, dist, key)
    const n = dist.bins.get(key)?.length ?? 0
    hint.textContent = key === null ? 'Select a bar to inspect its presses' :
      `${binLabel(key)}  ·  ${n} ${n === 1 ? 'press' : 'presses'}  ·  ${(100 * n / samples.length).toFixed(1)}%`
  }
  function draw() {
    preview(selected)
  }
  function visit(i) {
    const group = dist.bins.get(selected)
    index = i
    prev.disabled = i === 0
    next.disabled = i === group.length - 1
    const { time, error } = group[i]
    document.querySelector('#matchTime').textContent =
      `${i + 1}/${group.length}  ·  ${preciseClock(time)}  ·  ${error > 0 ? '+' : ''}${error} ms`
    seek(time)
  }
  function select(key) {
    selected = key
    choice.value = key ?? ''
    document.querySelector('#matchesInBin').hidden = key === null
    highlight(dist.bins.get(key) ?? null)
    if (key !== null) visit(0)
    draw()
  }
  choice.onchange = () => select(choice.value === '' ? null : Number(choice.value))
  prev.onclick = () => visit(index - 1)
  next.onclick = () => visit(index + 1)
  const at = e => binAt(e.offsetX, canvas.clientWidth, dist.bound)
  canvas.onpointermove = e => preview(at(e) ?? selected)
  canvas.onpointerleave = () => preview(selected)
  canvas.onclick = e => {
    const key = at(e)
    select(key === selected || !dist.bins.has(key) ? null : key)
  }
  return draw
}

export function preciseClock(ms) {
  const t = Math.max(0, Math.round(ms))
  return clock(t) + '.' + String(t % 1000).padStart(3, '0')
}
