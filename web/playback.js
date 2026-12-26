import { skinPicker } from './skin.js'
import { trackHits, clickOverlay } from './lens.js'
import { reviewRange } from './profile.js'
import { field, pointer, visualHits } from './field.js'
import { soundtrack } from './sound.js'
import { judgementControls, drawLabels } from './judgements.js'
import { clock, dot, line, preciseClock, surface, timingControls } from './charts.js'

// First row strictly after t. Replays can have several input changes in one ms.
export function after(rows, t) {
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (rows[mid][0] <= t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function cursorAt(frames, t) {
  const end = after(frames, t)
  if (!end) return null
  const [time, x, y, keys] = frames[end - 1]
  const next = frames[end]
  if (!next || time === t) return [x, y, keys]
  if (next[0] - time > 100) return null
  const ratio = (t - time) / (next[0] - time)
  return [x + (next[1] - x) * ratio, y + (next[2] - y) * ratio, keys]
}

export function inputKeys(mask) {
  const keys = []
  if (mask & 1) keys.push(mask & 4 ? 'K1' : 'M1')
  if (mask & 2) keys.push(mask & 8 ? 'K2' : 'M2')
  return keys
}

export const replayRate = (play, speed) => (play.rate ?? 1) * Number(speed)

// Hold rows use map time. A gap cuts the visible interval at the last
// observed frame. Switching keyboard/mouse on one channel isn't a new edge.
export function clickTrack(frames,rate=1) {
  const lanes = {K1:[],K2:[],M1:[],M2:[]}
  const presses = [], gaps = []
  let down = [], previous, mask = 0, count = 0
  for (const [t,,,bits] of frames) {
    const gap = t-previous > 100
    if (gap) gaps.push([previous,t])
    if (gap || (mask & 15) !== (bits & 15)) {
      const current = inputKeys(bits)
      for (const key of down) {
        if (!gap && current.includes(key)) continue
        const hold = lanes[key].at(-1)
        hold[1] = gap ? previous : t
        hold[3] = gap ? 'cut' : bits & Number(key[1]) ? 'switch' : null
      }
      const before = count
      for (const key of current) {
        if (!gap && down.includes(key)) continue
        const unknown = previous == null || gap || Boolean(mask & Number(key[1]))
        lanes[key].push([t,Infinity,unknown,null])
        if (!unknown) count++
      }
      if (count !== before) {
        // Simultaneous edges count individually for taps, once for tempo.
        if (presses.at(-1)?.[0] === t) presses.at(-1)[1] = count
        else presses.push([t,count,gaps.length])
      }
      down = current
    }
    mask = bits
    previous = t
  }
  for (const key of down) {
    const hold = lanes[key].at(-1)
    hold[1] = previous
    hold[3] = 'cut'
  }
  return {lanes,presses,gaps,rate}
}

export function clicksAt(track,t) {
  const {lanes,presses,gaps,rate} = track
  const since = t-1000*rate
  const keys = {}, indices = {}
  for (const [key,holds] of Object.entries(lanes)) {
    indices[key] = after(holds,t)-1
    const last = holds[indices[key]]
    if (!last || last[1] <= since) continue
    const [start,end,unknownStart,unknownEnd] = last
    keys[key] = {held:t<end || (unknownEnd==='cut' && t===end),
      ms:Math.round((Math.min(t,end)-start)/rate),partial:unknownStart || (!!unknownEnd && t>=end)}
  }
  const last = after(presses,t)-1
  const recent = presses[last]
  const taps = (recent?.[1] ?? 0) - (presses[after(presses,since)-1]?.[1] ?? 0)
  let bpm = null
  if (recent && t-recent[0] <= 300*rate && recent[2] === after(gaps,t)) {
    let first = last
    while (first>0 && last-first<8 && presses[first-1][0]>since &&
        presses[first-1][2]===recent[2] && presses[first][0]-presses[first-1][0]<=300*rate) first--
    if (last-first >= 2) bpm = Math.round(15000*rate*(last-first)/(recent[0]-presses[first][0]))
  }
  return {keys,indices,taps,bpm}
}

export function ppAt(points, t) {
  if (!points?.length) return null
  return points[after(points,t)-1]?.[1] ?? 0
}

export function hudEvents(rows) {
  let streak = 0
  return rows.map(([time,,grade]) => [time, streak = grade ? streak + 1 : 0])
}

export function hudAt(events, health, t) {
  return { life: health[after(health,t)-1]?.[1] ?? null, streak: events[after(events,t)-1]?.[1] ?? 0 }
}

function flashlight(c, cursor, streak, tracking) {
  const [x,y] = cursor ?? [256,192]
  const radius = streak >= 200 ? 80 : streak >= 100 ? 100 : 125
  const light = c.createRadialGradient(x,y,radius*.7,x,y,radius*1.35)
  light.addColorStop(0, tracking ? '#0000009c' : '#00000000')
  light.addColorStop(1, '#000')
  c.fillStyle = light
  c.fillRect(-240,-130,992,644)
}

function drawHud(c, play, t, w, h, state, keys, pp) {
  c.save()
  const size = Math.max(10, h / 26)
  const inset = size * .72
  c.font = `600 ${size}px "Segoe UI", sans-serif`
  c.textAlign = 'left'
  c.textBaseline = 'middle'
  c.fillStyle = '#dfe9f3'
  c.fillText(play.mods, inset, inset + size/2)
  if (state.life !== null) {
    const x = inset*2 + c.measureText(play.mods).width
    c.fillStyle = '#343b4b'
    c.fillRect(x, inset + .29*size, w*.19, size*.42)
    c.fillStyle = state.life < .25 ? '#ff818e' : '#61ecd0'
    c.fillRect(x, inset + .29*size, w*.19*state.life, size*.42)
  }
  const j = play.analysis?.judgements
  if (pp !== null) {
    c.fillStyle = '#bcabff'
    c.fillText(pp, inset, h - size, w * .32)
  }
  if (j?.events.length) {
    const bar = w*.12, mid = w/2, bottom = h - size
    const unit = bar / j.windows[2]
    for (let i=2;i>=0;i--) {
      const half = unit*j.windows[i]
      c.fillStyle = ['#52def4','#72e698','#c29aff'][i]
      c.fillRect(mid-half, bottom, 2*half, .29*size)
    }
    const stop = after(j.events,t)
    for (let i=stop-1;i>=Math.max(0,stop-24);i--) {
      const [at,,,error] = j.events[i]
      if (t-at>2400) break
      if (error === null) continue
      c.globalAlpha = 1 - (t-at)/2400
      c.fillStyle = 'white'
      c.fillRect(mid+error*unit,bottom-.28*size,Math.max(1,size*.09),.82*size)
    }
    c.globalAlpha = 1
  }
  c.textAlign = 'right'
  c.fillStyle = '#f0f3f7'
  const space = w - (inset*4 + c.measureText(play.mods).width + w*.19)
  c.fillText(play.finalScore, w-inset, inset + size/2, Math.max(1,space))
  c.fillStyle = '#bfcad7'
  c.fillText(keys.join(' + '),w-inset,h-size)
  c.restore()
}

export function sliderAt({ path, spans }, progress) {
  const phase = progress * spans % 2
  const distance = (1 - Math.abs(phase - 1)) * path.at(-1)[2]
  let i = 1
  while (i < path.length - 1 && path[i][2] < distance) i++
  const [x, y, d] = path[i - 1]
  const [nx, ny, nd] = path[i]
  const u = (distance - d) / (nd - d)
  return [x + (nx - x) * u, y + (ny - y) * u]
}

export function visibleObjects(objects, scene, t) {
  const indices = []
  const stop = after(objects, t + (scene?.preempt ?? 550))
  // Stable standard objects normally don't overlap. Bound work for malformed maps.
  for (let i = stop - 1; i >= Math.max(0, stop - 96); i--) {
    if ((scene?.ends[i] ?? objects[i][0]) > t - 150) indices.push(i)
  }
  return indices
}

function sliderBody(c, slider, radius, progress) {
  c.beginPath()
  for (const [x, y] of slider.path) c.lineTo(x, y)
  c.lineCap = c.lineJoin = 'round'
  for (const [width, color] of [[radius * 2, '#7285a9'], [radius * 2 - 4, '#243247'], [1.5, '#91a5bd']]) {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  if (slider.spans > 1) {
    const end = Math.floor(Math.max(0, progress) * slider.spans) % 2 ? slider.path[0] : slider.path.at(-1)
    c.font = 'bold 19px Segoe UI'
    c.fillStyle = '#e2e8fc'
    c.fillText('↩', end[0], end[1] + 6)
  }
  if (progress >= 0 && progress <= 1) {
    const [x, y] = sliderAt(slider, progress)
    dot(c, x, y, radius * 0.6, '#bcabff55')
    c.lineWidth = 2.5
    c.strokeStyle = '#c9bfff'
    c.stroke()
  }
}

function spinner(c, progress) {
  c.lineWidth = 9
  dot(c, 256, 192, 138, '#17223599')
  c.strokeStyle = '#384761'
  c.stroke()
  if (progress > 0) {
    c.beginPath()
    c.arc(256, 192, 138, -Math.PI / 2, (2 * Math.min(progress, 1) - 0.5) * Math.PI)
    c.strokeStyle = '#bcabff'
    c.stroke()
  }
  c.font = '600 19px Segoe UI'
  c.fillStyle = '#d5d9ec'
  c.fillText('Spinner', 256, 94)
  dot(c, 256, 192, 5, '#d5d9ec')
}

function targets(c, play, t) {
  const { objects, scene, map } = play
  const radius = 54.4 - 4.48 * map.cs
  const preempt = scene?.preempt ?? 550
  for (const i of visibleObjects(objects, scene, t)) {
    const [time, x, y, kind] = objects[i]
    const end = scene?.ends[i] ?? time
    const dt = time - t
    const progress = (t - time) / Math.max(1, end - time)
    const shift = -(scene?.stacks[i] ?? 0) * radius / 10
    c.save()
    c.globalAlpha = t > end ? 1 - (t - end) / 150 : 1 - Math.max(0, dt) / (preempt + 100)
    c.translate(shift, shift)
    const slider = scene?.sliders[i]
    if (kind === 8) spinner(c, progress)
    if (slider) sliderBody(c, slider, radius, progress)
    if (kind !== 8 && dt >= -150) {
      c.setLineDash(kind === 2 ? [6, 5] : [])
      c.lineWidth = 2
      c.strokeStyle = '#b9c9e6'
      dot(c, x, y, radius, '#98adc21c')
      c.stroke()
      c.setLineDash([])
      dot(c, x, y, 2, '#c0d0e0')
      if (dt >= 0) {
        c.beginPath()
        c.arc(x, y, radius + 4, -Math.PI / 2, Math.PI * (1.5 - 2 * dt / preempt))
        c.strokeStyle = '#bcabff'
        c.stroke()
      }
    }
    c.restore()
  }
}

function drawPath(canvas, play, t, trail, skin, size, showResults, hud) {
  const { c, w, h } = surface(canvas)
  const scale = skin ? h / 480 : Math.min(w / 624, h / 504)
  c.save()
  c.translate((w - scale * 512) / 2, (h - scale * 384) / 2 + (skin ? 8 * scale : 0))
  c.scale(scale, scale)
  const frames = play.frames
  const end = after(frames, t)
  const start = after(frames, t - trail)
  const cursor = cursorAt(frames, t)
  const state = hudAt(play.streaks, play.health, t)
  if (skin) {
    if (play.map) {
      const visible = visibleObjects(play.objects, play.scene, t)
      field(c, play, t, skin, visible, cursor, sliderAt)
      if (play.mods.includes('FL')) {
        const tracking = (cursor?.[2] & 3) && visible.some(i => play.objects[i][3] === 2 &&
          play.objects[i][0] <= t && play.scene?.ends[i] >= t)
        flashlight(c,cursorAt(frames,t-80) ?? cursor,state.streak,tracking)
      }
    }
  } else {
    for (let x = 0; x <= 512; x += 32) {
      for (let y = 0; y <= 384; y += 32) dot(c, x, y, 1.35, '#35404b')
    }
    if (play.map) targets(c, play, t)
  }
  c.lineWidth = 3
  c.lineCap = 'round'
  for (let i = start; i < end; i++) {
    const [time, x, y, mask] = frames[i]
    const prev = frames[i - 1]
    c.globalAlpha = 0.12 + 0.88 * (time - t + trail) / trail
    if (i > start && time - prev[0] <= 100) line(c, prev[1], prev[2], x, y, '#61ecd0')
    if (mask & 3 & ~(prev?.[3] ?? 0)) {
      dot(c, x, y, 6, '#11171d')
      dot(c, x, y, 4, '#ffffff')
    }
  }
  c.globalAlpha = 1
  if (cursor) {
    const [x, y, mask] = cursor
    if (end > start) line(c, frames[end - 1][1], frames[end - 1][2], x, y, '#61ecd0')
    if (skin) pointer(c, skin, frames, end, cursor, t, size)
    else {
      dot(c, x, y, 9, '#10252a')
      dot(c, x, y, 7, '#61ecd0')
      if (mask & 3) dot(c, x, y, 4, '#fff')
    }
  }
  const results = showResults && scale > 0 ? drawLabels(c, play, t, scale) : ''
  c.restore()
  const value = hud ? ppAt(play.ppPreview?.timeline, t) : null
  const pp = value == null ? null : `≈${value.toFixed(1)} ${play.performance?.partial_pp != null ? 'partial ' : ''}pp`
  if (hud) drawHud(c,play,t,w,h,state,inputKeys(cursor?.[2] ?? 0),pp)
  return { cursor, results, pp }
}

export function inspector(play) {
  const $ = id => document.getElementById(id)
  const canvas = $('path'), slider = $('position'), button = $('play')
  const track = clickTrack(play.frames,play.rate)
  const drawClicks = clickOverlay($('clickPanel'),track)
  const duration = Math.max(1, play.frames.at(-1)[0])
  play.firstCircle = play.objects.findIndex(row => row[3] !== 8)
  play.streaks = hudEvents(play.analysis?.judgements.events ?? [])
  play.finalScore = `Final  ${play.score.toLocaleString('en-US')}   ${play.accuracy.toFixed(2)}%`
  $('hud').onchange = draw
  const rate = () => replayRate(play, $('speed').value)
  slider.max = duration
  // Start on the first target with both its approach and recent input visible.
  const approach = play.mods.includes('HD') ? (play.scene?.preempt ?? 0) * .5 : 0
  slider.value = Math.max(0, (play.map?.start ?? play.frames[0][0]) - approach)
  const showResults = $('showResults')
  if (showResults) showResults.onchange = draw
  const judgements = $('timeline') && judgementControls(play, duration, seek, t => {
    seek(t)
    button.focus({ preventScroll: true })
    panel.scrollIntoView({ block: 'center' })
  })
  const drawTiming = $('histogram') && timingControls(play.analysis.samples, seek, judgements.highlight)
  const playhead = $('playhead')
  const detail = $('pressDetail')
  const drawHits = play.analysis && trackHits(play,seek)
  const loop = $('loop')
  let range
  function review(offset, metric) {
    range = reviewRange(offset, duration)
    if (!range) return false
    $('reviewControls').hidden = false
    const label = {aim: 'Aim', gap: 'Rhythm', both: 'Aim & rhythm'}[metric]
    $('loopLabel').textContent = `Loop ${clock(range[0])}–${clock(range[1])} · ${label}`
    seek(offset)
    button.focus({ preventScroll: true })
    panel.scrollIntoView({ block: 'center' })
    return true
  }
  const outside = t => range && (t < range[0] || t >= range[1])
  loop.onchange = () => {
    if (loop.checked && outside(slider.valueAsNumber)) seek(range[0])
  }
  play.visualHits = visualHits(play)
  let skin = { sprites: {}, colors: [] }
  let audio = soundtrack(play)
  const releaseSkin = skinPicker(play, pause, (next, sounds) => {
    pause()
    skin = next
    audio.destroy()
    audio = soundtrack(play, sounds)
    draw()
  })
  let animation = null, request = 0, playing = false

  function draw() {
    const t = slider.valueAsNumber
    drawHits?.(t)
    const { cursor, results, pp } = drawPath(canvas, play, t, Number($('trail').value), skin,
      Number($('cursorSize').value), showResults?.checked, $('hud').checked)
    const pressed = inputKeys(cursor?.[2] ?? 0)
    drawClicks(t,clicksAt(track,t))
    const label = preciseClock(t)
    $('interval').textContent = label + ' / ' + clock(duration)
    slider.setAttribute('aria-valuetext', label)
    const cursorText = cursor ?
      `Cursor at ${Math.round(cursor[0])}, ${Math.round(cursor[1])} · ${pressed.join(' + ') || 'no keys down'}` :
      'No cursor sample'
    canvas.setAttribute('aria-label', [cursorText, results, pp].filter(Boolean).join(' · '))
    $('prev').disabled = t <= 0
    $('forward').disabled = t >= duration
    if (playhead) playhead.style.left = (100 * t / duration) + '%'
  }
  function pause() {
    request++
    playing = false
    audio.stop()
    if (animation !== null) cancelAnimationFrame(animation)
    animation = null
    button.textContent = 'Play'
    button.classList.remove('playing')
  }
  function tick() {
    let position = audio.time()
    if (loop.checked && outside(position)) {
      audio.stop()
      position = range[0]
      audio.begin(position, rate())
    }
    slider.value = Math.round(position)
    draw()
    if (position >= duration) {
      pause()
      if (windowView.classList.contains('clean')) clean(false)
    }
    else animation = requestAnimationFrame(tick)
  }
  function seek(t) {
    pause()
    if (outside(t)) loop.checked = false
    detail.hidden = true
    slider.value = Math.round(t)
    draw()
  }
  async function start() {
    detail.hidden = true
    const id = ++request
    playing = true
    if (loop.checked && outside(slider.valueAsNumber)) slider.value = range[0]
    else if (slider.valueAsNumber >= duration) slider.value = 0
    button.textContent = 'Pause'
    button.classList.add('playing')
    await audio.prepare()
    if (request !== id) return
    audio.begin(slider.valueAsNumber, rate())
    animation = requestAnimationFrame(tick)
  }
  button.onclick = () => playing ? pause() : start()
  $('speed').onchange = () => {
    if (playing) {
      pause()
      start()
    }
  }
  slider.oninput = () => seek(slider.valueAsNumber)
  slider.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const step = event.shiftKey ? 1 : 1000
    seek(slider.valueAsNumber + (event.key === 'ArrowLeft' ? -step : step))
  }
  $('prev').onclick = () => seek(slider.valueAsNumber - 5000)
  $('forward').onclick = () => seek(slider.valueAsNumber + 5000)
  $('cursorSize').onchange = $('trail').onchange = draw
  const panel = canvas.closest('section')
  const charts = panel.parentElement
  const expand = $('expand')
  // Keep the same player and clock when expanding, even in embedded browsers.
  const windowView = document.createElement('dialog')
  windowView.className = 'expanded'
  windowView.setAttribute('aria-label', 'Replay viewer')
  charts.after(windowView)
  function clean(active) {
    windowView.classList.toggle('clean', active)
    if (active) windowView.focus()
    else $('clean').focus({ preventScroll: true })
    draw()
  }
  $('clean').onclick = () => clean(true)
  windowView.onclick = event => {
    if (event.target !== $('clean') && windowView.classList.contains('clean')) clean(false)
  }
  windowView.oncancel = event => {
    if (windowView.classList.contains('clean')) {
      event.preventDefault()
      clean(false)
    }
  }
  windowView.onkeydown = event => {
    if (event.code === 'Space' && windowView.classList.contains('clean')) {
      event.preventDefault()
      if (!event.repeat) button.onclick()
    }
  }
  expand.onclick = () => {
    if (windowView.open) return windowView.close()
    windowView.append(panel)
    windowView.showModal()
    expand.setAttribute('aria-label', 'Restore viewer')
    expand.focus()
    draw()
  }
  windowView.onclose = () => {
    if (!charts.isConnected) return
    charts.append(panel)
    expand.setAttribute('aria-label', 'Expand viewer')
    expand.focus({ preventScroll: true })
    resize()
  }
  function resize() {
    drawTiming?.()
    judgements?.redraw()
    draw()
  }
  document.addEventListener('visibilitychange', pause)
  function inspect(example) {
    if ($('bin')?.value) {
      $('bin').value = ''
      $('bin').dispatchEvent(new Event('change'))
    }
    seek(example.at)
    detail.textContent = `Circle ${example.index + 1} · ${example.key} · ${example.aim.toFixed(1)}% of radius · ${example.gap + example.delta} ms between taps (map ${example.gap} ms)`
    detail.hidden = false
    button.focus({ preventScroll: true })
    panel.scrollIntoView({ block: 'center' })
  }
  function visit(time) {
    seek(time)
    button.focus({preventScroll:true})
    panel.scrollIntoView({block:'center'})
  }
  return { resize, pause, inspect, review, visit, destroy() {
    pause()
    releaseSkin()
    audio.destroy()
    document.removeEventListener('visibilitychange', pause)
  } }
}
