import { surface, dot, line } from './charts.js'

// Keep grade confidence independent from the geometric match.
export function noteSeries(play) {
  const { events, positions } = play.analysis.judgements
  const grades = new Map(events.map(([at,i,grade]) => [i,{at,grade}]))
  const presses = new Map(positions.map(([at,i,x,y,key]) => [i,{at,x,y,key}]))
  const total = play.counts.reduce((sum,n) => sum + n, 0)
  const end = play.frames.at(-1)[0]
  return play.objects.slice(0,total).map(([time,,,kind],i) => {
    const press = presses.get(i), result = grades.get(i)
    return { i, kind, at: press?.at ?? result?.at ?? time,
      grade: result?.grade, error: press && press.at - time, ...press }
  }).filter(n => n.at >= 0 && n.at <= end).sort((a,b) => a.at - b.at)
}

export function noteAt(notes, time) {
  let lo = 0, hi = notes.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (notes[mid].at <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

export function hitPanel(icon) {
  return `<aside class="hitInspector" aria-label="Hit positions">
    <div class="lensHead"><b>Hit positions</b>
      <select id="hitWindow" aria-label="Notes to display">
        <option value="0">All so far</option><option value="50">Last 50</option><option value="1">Latest</option>
      </select>
    </div>
    <canvas id="hitLens" role="img"></canvas>
    <div class="lensCount"><span class="mint" id="innerCount"></span><span class="purple" id="outerCount"></span></div>
    <div class="lensStep"><button id="prevNote" aria-label="Previous note" title="Previous note">${icon('next')}</button>
      <b id="noteName"></b><button id="nextNote" aria-label="Next note" title="Next note">${icon('next')}</button></div>
    <div class="lensValues"><span id="noteResult"></span><span id="noteTiming"></span></div>
    <div id="noteOffset"></div>
  </aside>`
}

const mint = '#5cf1d5', violet = '#b7a4fb'
const outerEdge = .75
const bins = 30

// Each lane is a one-second strip ending at the replay clock. Draw directly
// from indexed intervals so scrubbing and loops never leave old animations.
function drawLane(canvas,holds,index,t,rate,color,reduced) {
  const {c,w,h} = surface(canvas)
  const span = 1000*rate
  for (let x=1;x<4;x++) line(c,w*x/4,0,w*x/4,h,'#323236')
  // Bound work even for pathological recordings with many equal-time rows.
  for (let i=index; i>=0 && i>index-256; i--) {
    const [start,end,unknown,cut] = holds[i]
    if (t-end>=span) break
    const left = Math.max(0,w*(1-(t-start)/span))
    const right = w*(1-Math.max(0,t-end)/span)
    const age = (t-start)/rate
    const pulse = reduced ? 0 : Math.max(0,1-age/120)
    const height = 10 + 6*pulse
    const width = Math.max(2,right-left)
    const x = Math.min(left,w-width)
    c.globalAlpha = .45+.55*right/w
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x,(h-height)/2,width,height,Math.min(3,width/2))
    if (unknown || (cut && t>=end)) {
      c.strokeStyle = color
      c.stroke()
    } else c.fill()
    if (pulse) {
      c.globalAlpha = pulse
      dot(c,x+1,h/2,2+pulse*2,'white')
    }
  }
  c.globalAlpha = 1
  line(c,w-.5,0,w-.5,h,'#ffffff77')
}

export function clickOverlay(panel,track) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const keys = Object.keys(track.lanes).filter(key=>track.lanes[key].length)
  panel.innerHTML = `<div class="clickTitle"><b>Key presses</b>
    <span title="Estimated sixteenth-note BPM from the last 3–9 tap times"><strong id="tapBpm">—</strong> BPM</span></div>
    ${keys.map(key=>`<div class="tapLane"><kbd class="${key.endsWith('2')?'secondary':''}">${key}</kbd><canvas aria-hidden="true"></canvas>
      <span title="Current or last hold length in milliseconds"></span></div>`).join('')}
    <div class="clickFoot"><span>Last second</span><span id="tapCount"></span></div>`
  const bpm = panel.querySelector('#tapBpm'), count = panel.querySelector('#tapCount')
  const lanes = [...panel.querySelectorAll('.tapLane')].map((row,i)=>({
    key:keys[i], pad:row.querySelector('kbd'), canvas:row.querySelector('canvas'), label:row.querySelector('span')
  }))
  return (t,{keys,indices,taps,bpm:tempo}) => {
    if (!panel.clientWidth) return
    bpm.textContent = tempo ?? '—'
    count.textContent = `${taps} ${taps===1 ? 'tap' : 'taps'}`
    for (const {key,pad,canvas,label} of lanes) {
      const state = keys[key]
      pad.classList.toggle('held',!!state?.held)
      label.textContent = state ? `${state.partial?'≥':''}${state.ms} ms` : '—'
      pad.setAttribute('aria-label',key+(state?.held ? ' down' : ' up'))
      drawLane(canvas,track.lanes[key],indices[key],t,track.rate,key.endsWith('1')?mint:violet,reduced.matches)
    }
  }
}

export function aimDistance(x,y) {
  const radius = Math.hypot(x,y)
  return { percent: Math.round(radius*100), outer: radius >= outerEdge }
}

// A fixed grid bounds the drawing cost on long replays. Only the history
// is binned. The ring marks the exact recorded position of the current tap.
function target(canvas, cells, latest) {
  const { c,w,h } = surface(canvas)
  const r = Math.min(w,h)/2 - 7
  if (r <= 0) return
  c.save()
  c.translate(w/2,h/2)
  dot(c,0,0,r,'#0d0e12')
  function ring(x,y,radius,stroke) {
    c.beginPath()
    c.arc(x,y,radius,0,Math.PI*2)
    c.strokeStyle = stroke
    c.stroke()
  }
  ring(0,0,r,'#646771')
  ring(0,0,r*outerEdge,'#292d34')
  line(c,-r,0,r,0,'#383a40')
  line(c,0,-r,0,r,'#383a40')
  const unit = r/bins
  for (const cell of cells.values()) {
    c.globalAlpha = Math.min(1,.62 + .18*(cell.count-1))
    dot(c,cell.x*unit,cell.y*unit,Math.max(1.2,unit*.44),cell.color)
  }
  c.globalAlpha = 1
  line(c,-4,0,4,0,'white')
  line(c,0,-4,0,4,'white')
  if (latest?.x != null) {
    const x = latest.x*r, y = latest.y*r
    c.lineWidth = 3
    ring(x,y,5,'#080808')
    c.lineWidth = 1.5
    ring(x,y,5,'white')
    dot(c,x,y,2,aimDistance(latest.x,latest.y).outer ? violet : mint)
  }
  c.restore()
}

function add(cells,n) {
  const x = Math.round(n.x*bins), y = Math.round(n.y*bins)
  const id = y*(2*bins+1)+x
  const { outer } = aimDistance(n.x,n.y)
  if (!cells.has(id)) cells.set(id,{x,y,color:outer ? violet : mint,count:0})
  cells.get(id).count++
  return outer
}

export function previewTarget(canvas, positions) {
  const cells = new Map()
  for (const [,,x,y] of positions) add(cells,{x,y})
  target(canvas,cells)
}

export function trackHits(play,seek) {
  const get = id => document.getElementById(id)
  const canvas = get('hitLens'), range = get('hitWindow')
  const prev = get('prevNote'), next = get('nextNote')
  const notes = noteSeries(play), cells = new Map()
  let index = -1, start = 0, central = 0, outer = 0, width, time, picked
  function step(i) {
    if (!notes[i]) return
    seek(notes[i].at)
    // Let stepping inspect both edges of an equal-time pair.
    picked = i
    render(notes[i].at)
  }
  prev.onclick = () => step(index-1)
  next.onclick = () => step(index+1)
  range.onchange = () => render(time)
  function render(t) {
    if (t !== time) picked = undefined
    time = t
    const end = picked ?? noteAt(notes,t)
    const size = Number(range.value)
    const from = size ? Math.max(0,end+1-size) : 0
    const pixels = canvas.clientWidth * devicePixelRatio
    if (index === end && start === from && width === pixels) return
    width = pixels
    if (end < index || from !== start) {
      cells.clear()
      central = outer = 0
      index = from-1
      start = from
    }
    for (let i=index+1; i<=end; i++) {
      const n = notes[i]
      if (n.x == null) continue
      if (add(cells,n)) outer++
      else central++
    }
    index = end
    const n = notes[end]
    target(canvas,cells,n)
    prev.disabled = index <= 0
    next.disabled = index+1 >= notes.length
    get('innerCount').textContent = `${central} inner`
    get('outerCount').textContent = `${outer} outer`
    const kind = {1:'Circle',2:'Slider',8:'Spinner'}[n?.kind]
    const name = n ? `${kind} #${n.i+1}` : 'Before first note'
    const hit = n?.x != null
    const result = !n ? '' : n.grade === 0 ? 'Est. miss' : !hit ? (n.kind === 8 ? 'Spinner' : 'Unmatched')
      : [n.key ?? 'Both keys', n.grade && `Est. ${n.grade}`].filter(Boolean).join(' · ')
    const ms = hit ? Math.abs(n.error/play.rate).toFixed(play.rate === 1 ? 0 : 1) : ''
    const timing = !hit ? '' : n.error ? `${ms} ms ${n.error < 0 ? 'early' : 'late'}` : 'On time'
    const direction = (value,neg,pos) => Math.round(Math.abs(value)*100) ? `${Math.round(Math.abs(value)*100)}% ${value < 0 ? neg : pos}` : ''
    const offset = hit ? [direction(n.x,'left','right'), direction(n.y,'up','down')].filter(Boolean).join(' · ') || 'Centred'
      : n ? 'No single press located' : 'Play or step to a note'
    const distance = hit ? `${aimDistance(n.x,n.y).percent}% of radius` : ''
    get('noteName').textContent = name
    get('noteResult').textContent = result
    get('noteTiming').textContent = timing
    get('noteOffset').textContent = [distance,offset].filter(Boolean).join('\n')
    const count = central + outer
    const label = [`${count} matched ${count === 1 ? 'press' : 'presses'}`,name,result,timing,distance,offset]
    canvas.setAttribute('aria-label',label.filter(Boolean).join('. '))
  }
  return render
}
