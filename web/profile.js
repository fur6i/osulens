import { clock } from './charts.js'

const number = n => n.toLocaleString('en-US')
export const percent = (n, total) => total ? (100 * n / total).toFixed(1) + '%' : '—'
export const biasLabel = n => Math.abs(n) < .05 ? '0.0 ms' :
  Math.abs(n).toFixed(1) + (n < 0 ? ' ms early' : ' ms late')

export function reviewRange(start, duration) {
  if (start < 0 || start >= duration || start % 10000 !== 0) return null
  return [start, Math.min(start + 10000, duration)]
}

export function binRange(i) {
  if (i === 9) return '−2 to +2 ms'
  const center = 5 * Math.abs(i - 9)
  const span = center === 45 ? '43+' : `${center - 2}–${center + 2}`
  return span + (i < 9 ? ' ms early' : ' ms late')
}

function target(d, n) {
  return `<svg class="aimPlot" role="img" aria-label="Press locations relative to the target. ${d.inner} of ${n} landed within half a radius." viewBox="-105 -105 210 210">
    <circle r="100" fill="#10151c" stroke="#516171"/>
    <circle r="75" stroke="#454b5e" stroke-dasharray="3 4"/>
    <circle r="50" fill="#152726" stroke="#3b7269"/>
    <path d="M-100 0H100M0 -100V100" stroke="#33444a"/>
    ${d.spots.map(([x,y,count]) => `<circle cx="${x * 100 / 30}" cy="${y * 100 / 30}" r="1.55"
      fill="${Math.hypot(x,y) >= 22.5 ? '#c2aaff' : '#67efd5'}" opacity="${1 - .57 ** count}"/>`).join('')}
    <path d="M-4 0H4M0 -4V4" stroke="white" stroke-width="1.6"/>
  </svg>`
}

function histogram(d) {
  const max = Math.max(...d.timing)
  return `<div class="biasPlot" role="group" aria-label="Timing in five millisecond groups">
    ${d.timing.map((count,i) => {
      const height = count ? Math.max(2, 94 * count / max) : 0
      return `<button type="button" aria-label="${binRange(i)}, ${count} taps" data-bin="${i}"
        tabindex="${i === 9 ? 0 : -1}">
        <svg viewBox="0 0 16 100" preserveAspectRatio="none" aria-hidden="true">
          <rect y="${100 - height}" width="16" height="${height}" rx="2" fill="${i < 9 ? '#61ecd0' : i === 9 ? '#eee' : '#bcabff'}"/>
        </svg></button>`
    }).join('')}
  </div>
  <div class="ticks"><span>Early</span><span>0 ms</span><span>Late</span></div>
  <output id="binReadout"></output>`
}

function stepChart(root, d, n) {
  const bars = [...root.querySelectorAll('[data-bin]')]
  function show(i) {
    for (const [j, bar] of bars.entries()) {
      bar.tabIndex = i === j ? 0 : -1
      bar.setAttribute('aria-pressed', String(i === j))
    }
    const taps = d.timing[i]
    root.querySelector('#binReadout').textContent =
      `${binRange(i)} · ${number(taps)} ${taps === 1 ? 'tap' : 'taps'} (${percent(taps, n)})`
  }
  bars.forEach((bar, i) => {
    bar.onclick = bar.onfocus = () => show(i)
    bar.onpointerenter = event => {
      if (event.pointerType === 'mouse') show(i)
    }
    bar.onkeydown = event => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: bars.length - 1 }[event.key]
      if (next === undefined) return
      event.preventDefault()
      bars[next]?.focus()
    }
  })
  show(9)
}

function summaryRows(rows) {
  return `<dl class="facts">${rows.map(([name,value]) =>
    `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

export function insights(root, source) {
  const { distribution: d, patterns } = source
  const total = patterns.all
  if (!total) {
    root.innerHTML = '<p class="panel">No eligible pairs for this difficulty. Choose another map to see the breakdown.</p>'
    return
  }
  const n = total.count
  const inputRows = Object.entries(patterns.key).sort(([a],[b]) => a.localeCompare(b))
  root.innerHTML = `<div class="insightGrid">
    <section class="panel insight"><h2>Where your cursor landed</h2>
      <div class="reading">${total.aim.toFixed(1)}% <small>of the radius from centre</small></div>
      <div class="aimContent">${target(d,n)}
        <div>${summaryRows([['Inner half', percent(d.inner,n)], ['Middle ring', percent(n-d.inner-d.outer,n)], ['Outer quarter', percent(d.outer,n)]])}
        <p>${number(d.outer)} of ${number(n)} presses landed in the outer 25% of the radius.</p></div>
      </div>
      <p>Each target is scaled to the same size. Brighter dots mean more presses there. The centre is 0% and the edge is 100%.</p>
    </section>
    <section class="panel insight"><h2>When you tapped</h2>
      <div class="reading">${biasLabel(total.bias)} <small>on average</small></div>
      ${histogram(d)}
      ${summaryRows([['Early',number(d.early)], ['Exact',number(d.exact)], ['Late',number(d.late)]])}
      <p>At least 90% of these taps were within <b>${d.p90Timing} ms</b> of their targets. Early and late taps can cancel in the average.</p>
    </section>
    <section class="panel insight"><h2>How evenly you tapped</h2>
      <div class="reading">${total.interval.toFixed(1)} ms <small>average gap error</small></div>
      <p>${percent(d.within10,n)} of tap intervals were within 10 ms of the map interval. Half were within <b>${d.medianGap} ms</b> and at least 90% were within <b>${d.p90Gap} ms</b>.</p>
      ${summaryRows([['Too short',number(d.shorter)],['Exact gap',number(n-d.shorter-d.longer)],['Too long',number(d.longer)]])}
      <p>If two targets are 100 ms apart and your presses are 108 ms apart, the gap error is 8 ms. This measures rhythm even when both taps are early.</p>
    </section>
    <section class="panel insight"><h2>Which input you used</h2>
      ${total.keyboard ? `<div class="reading">${percent(total.switches,total.keyboard)} <small>alternated keys</small></div>
        <p>You switched keys on ${number(total.switches)} keyboard pairs and repeated the same key on ${number(total.keyboard-total.switches)}. This describes your tapping style.</p>` :
        '<p>No eligible keyboard-to-keyboard pairs. Mouse inputs are shown separately.</p>'}
      <div class="keyRows"><div><span>Input</span><span>Pairs</span><span>Mean timing</span></div>
      ${inputRows.map(([name,row]) => `<div><b>${name}</b><span>${number(row.count)}</span><span>${biasLabel(row.bias)}</span></div>`).join('')}</div>
      <p>Rows use the second press of each pair. The rhythm and spacing can differ between inputs.</p>
    </section>
  </div>`
  stepChart(root, d, n)
}


export function sharedSection(maps) {
  for (const play of maps) {
    for (const aimGroup of play.practice.filter(item => item.metric === 'aim')) {
      const gapGroup = play.practice.find(item => item.metric === 'gap' &&
        item.gap === aimGroup.gap && item.spacing === aimGroup.spacing)
      if (!gapGroup) continue
      for (const aim of aimGroup.examples) {
        const rhythm = gapGroup.examples.find(item => item.start === aim.start)
        if (rhythm) return {play, aim, rhythm, aimGroup, gapGroup}
      }
    }
  }
  return null
}

export function takeaway(maps, title) {
  const match = sharedSection(maps)
  if (!match) return ''
  const {play, aim, rhythm, aimGroup, gapGroup} = match
  return `<section class="takeaway">
    <div><h2>Aim and rhythm stood out in the same section</h2>
      <p>On <b>${title(play)}</b>, you landed farther from centre and tapped less evenly across ${aim.count} pairs.
      The median distance was <b>${aim.value.toFixed(1)}%</b> of the radius versus ${aimGroup.typical.toFixed(1)}% in comparable sections.
      Median gap error was <b>${rhythm.value.toFixed(1)} ms</b> versus ${gapGroup.typical.toFixed(1)} ms.</p></div>
    <a href="#play/${play.id}/review/${aim.start}/both">Review ${clock(aim.start)}–${clock(aim.start+10000)} ↗</a>
  </section>`
}

const spacingNames = {close:'close circles', mid:'spaced circles', wide:'wide jumps'}

function drillCard(play, item, title) {
  const isAim = item.metric === 'aim'
  const value = n => n.toFixed(1) + (isAim ? '%' : ' ms')
  const key = [play.id, item.metric, item.spacing, item.gap].join('.')
  const subject = isAim ? 'Aim' : 'Rhythm'
  return `<article class="drill">
    <div><h3>${subject} on ${spacingNames[item.spacing]}</h3>
      <a class="source" href="#play/${play.id}">${title(play)}</a>
      <p>In ${item.flagged} of ${item.windows} sections with ${Math.max(1,item.gap)}–${item.gap+9} ms between targets, ${isAim ? 'you landed farther from centre' : 'your taps were less evenly spaced'} than usual.</p>
      <p>Typical median ${isAim ? 'distance from centre' : 'gap error'} <b>${value(item.typical)}</b>${isAim ? ' of the radius' : ''}.</p>
    </div>
    <div class="clips">${item.examples.map(s => `<a href="#play/${play.id}/review/${s.start}/${item.metric}">
      <span>↻ ${clock(s.start)}–${clock(s.start+10000)}</span><span>${s.count} pairs</span><b>${value(s.value)}</b></a>`).join('')}</div>
    <p>${isAim ? 'Watch at 0.5× with the trail on. Check where the cursor is when you press. On your next attempt, aim for the centre before moving to the next circle.' :
      'Listen to the gap between taps in each loop. Try the same passage at normal speed and keep the spacing between presses even when the pattern changes.'}</p>
    <label><input type="checkbox" data-practice="${key}"> Reviewed & practised</label>
  </article>`
}

export function practicePanel(root, maps, title) {
  const drills = maps.flatMap(play => play.practice.map(item => drillCard(play, item, title)))
  root.innerHTML = `<div class="row"><h2><svg aria-hidden="true"><use href="#pulse"/></svg>Practice focus</h2>
      <small id="completed" role="status"></small></div>
    <p>${drills.length ? 'Each suggestion comes from repeated differences within one play. Open either loop to check the two largest deviations, then retry the difficulty in osu! and import the new play for comparison.' :
      'No repeated differences met the review criteria here. More comparable sections may be needed. You can still inspect individual presses in the replay.'}</p>
    <div class="drills">${drills.slice(0,3).join('')}</div>
    ${drills.length > 3 ? `<details><summary>Show ${drills.length - 3} more drills</summary>
      <div class="drills">${drills.slice(3).join('')}</div></details>` : ''}
    <details><summary>How are practice sections chosen?</summary>
      <p>Each 10-second section needs eight matched pairs in the same spacing group and the same 10 ms interval band. The median is the middle value after sorting. We compare at least four sections from one difficulty and take the median of their medians as the baseline.</p>
      <p>We suggest review when two or more sections exceed that baseline by at least 10 percentage points of radius for aim or 3 ms of gap error for rhythm. These thresholds highlight passages to review. They cannot establish the cause. Nearby sections can belong to the same pattern. The checklist stays in this browser.</p>
    </details>`
  const tasks = [...root.querySelectorAll('[data-practice]')]
  function progress() {
    root.querySelector('#completed').textContent = tasks.length ?
      `${tasks.filter(t => t.checked).length} of ${tasks.length} practised` : ''
  }
  tasks.forEach(task => {
    const key = 'osulens.practice.' + task.dataset.practice
    task.checked = localStorage.getItem(key) === '1'
    task.onchange = () => {
      if (task.checked) localStorage.setItem(key, '1')
      else localStorage.removeItem(key)
      progress()
    }
  })
  progress()
}
