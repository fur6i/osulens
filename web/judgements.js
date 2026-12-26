import { clock, dot, line, preciseClock, surface } from './charts.js'

const grades = [300, 100, 50, 0]
const colors = { 300: '#52def4', 100: '#72e698', 50: '#c29aff', 0: '#ff818e' }
const label = grade => grade || 'Miss'
const lifetime = 550

// Events are sorted by press time or by the closing time of a missed circle.
function lowerBound(events, t) {
  let lo = 0, hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (events[mid][0] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function visibleLabels(events, t) {
  const active = []
  for (let i = lowerBound(events, t - lifetime); i < events.length && events[i][0] <= t; i++) {
    if (events[i][2] !== 300 && t - events[i][0] < lifetime) active.push(events[i])
  }
  return active
}

export function drawLabels(c, play, t, scale) {
  const events = visibleLabels(play.analysis.judgements.events, t)
  if (!events.length) return ''
  const radius = 54.4 - 4.48 * play.map.cs
  c.save()
  const size = Math.max(25, 13 / scale)
  c.font = `900 ${size}px "Segoe UI", sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  c.lineWidth = size * .23
  c.strokeStyle = '#090b14'
  // Give the newest result priority at its target. Move older labels away
  // from that spot, dropping them if the stack would obscure nearby objects.
  const placed = []
  for (const [at, i, grade] of events.toReversed()) {
    const [, x, y] = play.objects[i]
    const shift = -(play.scene?.stacks[i] ?? 0) * radius / 10
    const age = (t - at) / lifetime
    c.globalAlpha = Math.min(1, (1 - age) * 2)
    const text = grade ? String(grade) : 'MISS'
    const top = Math.max(-35 + size / 2, y + shift - radius * .75 - 30 * age)
    const px = x + shift
    const py = [top, top - size * 1.1, top + size * 1.1].find(row =>
      row >= -35 + size / 2 && row <= 421 - size / 2 &&
      placed.every(([cx, cy]) => Math.abs(cx - px) >= size * 2.6 || Math.abs(cy - row) >= size))
    if (py === undefined) continue
    placed.push([px, py])
    c.fillStyle = colors[grade]
    c.strokeText(text, px, py)
    c.fillText(text, px, py)
  }
  c.restore()
  return events.map(([, i, grade]) => `estimated ${label(grade)} on object ${i + 1}`).join(', ')
}

export function judgementPanel(play, icon) {
  const { events } = play.analysis.judgements
  const buttons = grades.map((grade, i) => {
    const n = events.filter(row => row[2] === grade).length
    return `<button data-grade="${grade}" aria-pressed="false" ${n ? '' : 'disabled'}>
      <span>${label(grade)}</span><b>${play.counts[i].toLocaleString('en-US')}</b>
      <small>${n.toLocaleString('en-US')} located</small></button>`
  })
  return `<section class="panel timeline">
    <div class="row"><h2>${icon('pulse')}Timing error (ms)</h2>
      <small>Recorded totals · Estimated circle locations</small></div>
    <div class="grades" role="group" aria-label="Filter by judgement">${buttons.join('')}</div>
    <div class="plot">
      <canvas role="img" aria-label="Estimated circle grades over time. Negative is early, positive is late. Misses appear below. Choose a grade or use the previous and next buttons to explore." id="timeline"></canvas>
      <div class="track"><i id="playhead"></i></div>
      <i id="point" hidden></i>
    </div>
    <div class="eventNav">
      <button id="allGrades" disabled>Show all</button>
      <button id="priorEvent" aria-label="Previous judgement">${icon('next')}</button>
      <span id="eventInfo" role="status"></span>
      <button id="nextEvent" aria-label="Next judgement">${icon('next')}</button>
      <button id="watchEvent" disabled>View in replay ↑</button>
    </div>
    <p>Totals include sliders and spinners. Only circles with an estimated result are plotted. Misses appear when the hit window closes.</p>
  </section>`
}

export function chartScale(w, h, duration, outer) {
  const left = 44, width = w - left - 21
  const mid = (h - 52) / 2
  return {
    left, width,
    time: x => (x - left) / width * duration,
    x: t => left + width * t / duration,
    y: error => error === null ? h - 38 : mid + (mid - 12) * error / outer
  }
}

export function closestPoint(rows, scale, x, y) {
  let best = null, distance = 12
  const end = scale.time(x + distance)
  for (let i = lowerBound(rows, scale.time(x - distance)); i < rows.length && rows[i][0] <= end; i++) {
    const d = Math.hypot(scale.x(rows[i][0]) - x, scale.y(rows[i][3]) - y)
    if (d < distance) {
      best = rows[i]
      distance = d
    }
  }
  return best
}

function paint(canvas, duration, { windows, events }, grade, binSamples) {
  const { c, w, h } = surface(canvas)
  const scale = chartScale(w, h, duration, windows[2])
  const { x, y, left, width } = scale
  c.textAlign = 'right'
  for (let i = 2; i >= 0; i--) {
    const color = colors[grades[i]], limit = windows[i]
    c.fillStyle = color + '15'
    c.fillRect(left, y(-limit), width, y(limit) - y(-limit))
    for (const sign of [-1, 1]) {
      const row = y(sign * limit)
      line(c, left, row, x(duration), row, color + 'a8')
      c.fillStyle = color
      c.fillText((sign > 0 ? '+' : '−') + limit, left - 6, row + 4)
    }
  }
  line(c, left, y(0), x(duration), y(0), '#c1d5df80')
  c.fillStyle = '#bac6d3'
  c.fillText('0', left - 6, y(0) + 4)
  c.fillStyle = colors[0]
  c.fillText('Miss', left - 6, y(null) + 4)
  c.fillStyle = '#ff818e0e'
  c.fillRect(left, y(null) - 10, width, 20)
  c.textAlign = 'center'
  c.fillStyle = '#a8b2bf'
  const ticks = Math.max(2, Math.floor(width / 100))
  for (let i = 0; i <= ticks; i++) {
    const t = duration * i / ticks
    c.fillText(clock(t), x(t), h - 4)
  }
  for (const [at, , result, error] of events) {
    const px = x(at), py = y(error)
    c.globalAlpha = binSamples || (grade !== null && grade !== result) ? .1 : 1
    if (!result) {
      c.lineWidth = 2
      line(c, px - 4, py - 4, px + 4, py + 4, colors[0])
      line(c, px - 4, py + 4, px + 4, py - 4, colors[0])
      c.lineWidth = 1
    } else {
      dot(c, px, py, result === 300 && grade === null ? 1.8 : 3.2, colors[result])
    }
  }
  c.globalAlpha = 1
  // The distribution uses a stricter sample. Preserve its exact taps in bin mode.
  if (binSamples) for (const { time, error } of binSamples) dot(c, x(time), y(error), 3, '#fff')
  return scale
}

export function judgementControls(play, duration, seek, watch) {
  const $ = id => document.getElementById(id)
  const data = play.analysis.judgements
  const canvas = $('timeline'), marker = $('point')
  const filters = [...document.querySelectorAll('[data-grade]')]
  for (const f of filters) f.style.setProperty('--grade', colors[f.dataset.grade])
  let rows = data.events, grade = null, bin = null, scale, index = -1
  function describe(row) {
    marker.hidden = !row
    if (!row) {
      $('eventInfo').textContent = bin ? 'White dots show the selected timing bin' :
        rows.length ? 'Select a grade or a point to seek' : 'No reliable circle locations'
      return
    }
    const [at, i, result, error] = row
    marker.style.left = scale.x(at) + 'px'
    marker.style.top = scale.y(error) + 'px'
    const timing = error === null ? 'window closed' : error === 0 ? 'on time' :
      `${Math.abs(error)} ms ${error < 0 ? 'early' : 'late'}`
    const position = rows[index] === row ? `${index + 1}/${rows.length} · ` : ''
    $('eventInfo').textContent = `${position}${label(result)} · #${i + 1} · ${preciseClock(at)} · ${timing}`
  }
  function select(i) {
    index = i
    $('priorEvent').disabled = i <= 0
    $('nextEvent').disabled = i >= rows.length - 1
    $('watchEvent').disabled = i < 0
    describe(rows[i])
    if (i >= 0) seek(rows[i][0])
  }
  function redraw() {
    scale = paint(canvas, duration, data, grade, bin)
    describe(rows[index])
  }
  function filter(value, samples = null) {
    grade = value
    bin = samples
    rows = bin ? [] : grade === null ? data.events : data.events.filter(row => row[2] === grade)
    for (const f of filters) f.setAttribute('aria-pressed', Number(f.dataset.grade) === grade)
    $('allGrades').disabled = grade === null && !bin
    index = -1
    redraw()
    select(grade === null ? -1 : 0)
  }
  function clearBin() {
    if (bin) {
      $('bin').value = ''
      $('bin').dispatchEvent(new Event('change'))
    }
  }
  for (const f of filters) f.onclick = () => {
    clearBin()
    const value = Number(f.dataset.grade)
    filter(value === grade ? null : value)
  }
  $('allGrades').onclick = () => { clearBin(); filter(null) }
  $('priorEvent').onclick = () => select(index - 1)
  $('nextEvent').onclick = () => select(index + 1)
  $('watchEvent').onclick = () => watch(rows[index][0])
  const nearest = e => closestPoint(rows, scale, e.offsetX, e.offsetY)
  canvas.onpointermove = e => describe(nearest(e) ?? rows[index])
  canvas.onpointerleave = () => describe(rows[index])
  canvas.onclick = e => {
    const row = nearest(e)
    if (row) select(rows.indexOf(row))
    else {
      select(-1)
      seek(scale.time(e.offsetX))
    }
  }
  filter(null)
  return { redraw, highlight: samples => filter(null, samples) }
}
