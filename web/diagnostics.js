import { preciseClock } from './charts.js'
import { insights, practicePanel, takeaway } from './profile.js'

const bins = {
  spacing: [
    ['close', 'Close', 'Under 1 diameter'],
    ['mid', 'Spaced', '1 to under 2 diameters'],
    ['wide', 'Wide', '2 or more diameters']
  ],
  cadence: [
    ['fast', 'Up to 100 ms', ''],
    ['medium', '101–160 ms', ''],
    ['slow', '161–500 ms', '']
  ],
  key: [['K1', 'K1'], ['K2', 'K2'], ['M1', 'M1'], ['M2', 'M2']]
}

const count = n => n.toLocaleString('en-US')
const ms = n => n.toFixed(1) + ' ms'
const signed = n => (n >= .05 ? '+' : '') + ms(Math.abs(n) < .05 ? 0 : n)
const aim = row => row.aim.toFixed(1) + '%'

export function patternRows(patterns, axis) {
  return bins[axis].filter(([key]) => patterns[axis][key]).map(([key, name, note]) =>
    [name + (note ? `<small>${note}</small>` : ''), patterns[axis][key]])
}

// All row labels are built from fixed strings or escaped by the report title helper.
function metricsTable(label, first, rows, review = '') {
  const columns = [first, 'Pairs', 'Aim offset', 'Gap error', 'Timing bias']
  if (review) columns.push('Review')
  return `<div class="metricsTable"><table aria-label="${label}">
    <thead><tr>${columns.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([name, row], i) => {
      const cells = row ? [
        count(row.count),
        `<span class="offsetBar"><meter aria-hidden="true" min="0" max="100" value="${row.aim}"></meter>${aim(row)}</span>`,
        ms(row.interval), signed(row.bias)
      ] : ['0','—','—','—']
      if (review) {
        const at = preciseClock(row.examples[review].at)
        cells.push(`<button data-review="${i}" aria-label="Review ${review === 'aim' ? 'aim offset' : 'gap error'} at ${at}">${at} ↗</button>`)
      }
      return `<tr><th scope="row">${name}</th>${cells.map((html, col) =>
        `<td data-label="${columns[col + 1]}">${html}</td>`).join('')}</tr>`
    }).join('')}</tbody></table></div>`
}

function overview(total) {
  const switches = total.keyboard ? (100 * total.switches / total.keyboard).toFixed(1) + '%' : '—'
  return `<dl class="overview">
    <div><dt>Circle pairs</dt><dd>${count(total.count)}</dd></div>
    <div><dt>Aim offset</dt><dd>${aim(total)}</dd></div>
    <div><dt>Gap error</dt><dd>${ms(total.interval)}</dd></div>
    <div><dt>Timing bias</dt><dd>${signed(total.bias)}</dd></div>
    <div><dt>Key switches</dt><dd>${switches}</dd></div>
  </dl>`
}

export function patternPanel(root, patterns, inspect, id) {
  const total = patterns.all
  root.className = 'panel diagnostic'
  root.innerHTML = `<div class="row"><h2><svg aria-hidden="true"><use href="#bars"/></svg>${inspect ? 'Aim & tapping' : 'Pattern breakdown'}</h2>
    ${inspect ? `<a class="profileLink" href="#profile/${id}">Skill profile ↗</a>` : ''}</div>`
  if (!total) {
    root.insertAdjacentHTML('beforeend', '<p>No eligible circle pairs. Try a play with consecutive unstacked circles or reimport the exact beatmap if this is an older report.</p>')
    return
  }
  root.insertAdjacentHTML('beforeend', `${inspect ? overview(total) : ''}
    <div class="filters">
      <label>Group by <select id="group">
        <option value="spacing">Circle spacing</option><option value="cadence">Map interval</option><option value="key">Second input</option>
      </select></label>
      ${inspect ? `<label>Review largest <select id="review"><option value="interval">Gap error</option><option value="aim">Aim offset</option></select></label>` : ''}
    </div>
    <div id="breakdown"></div>
    <p class="groupNote" role="status"></p>
    <p>Aim offset is the average distance from the second centre as a percentage of its radius. Gap error averages the absolute difference between the recorded and mapped tap intervals. Negative timing bias means early.</p>
    <details><summary>Which presses count?</summary>
      <p>Each pair uses adjacent circles and consecutive presses with a unique input, up to 500 ms apart on the map. We skip shifted stacks, intervening taps and uncertain matches. The same circle may belong to two pairs.</p>
      <p>Spacing uses centre distance in circle diameters. Timing bias is the mean signed error on the second press. Key switches count K1 to K2 or K2 to K1 across keyboard pairs. <span id="switchCount"></span></p>
      <p>These are estimates for matched presses. Misses and excluded patterns can bias results. Sparse groups are less informative. ${inspect ? 'Each timestamp opens the largest observed deviation in that row. An extreme value alone does not establish a mistake.' : 'Different maps, rhythms and circle sizes can explain differences between groups.'}</p>
    </details>`)
  const group = root.querySelector('#group'), review = root.querySelector('#review')
  const output = root.querySelector('#breakdown')
  function render() {
    const rows = patternRows(patterns, group.value)
    root.querySelector('#switchCount').textContent = total?.keyboard ?
      `Switched on ${count(total.switches)} of ${count(total.keyboard)} keyboard pairs in this breakdown.` :
      'No keyboard pairs in this breakdown.'
    if (!rows.length) {
      output.textContent = 'No eligible circle pairs on this difficulty.'
      return
    }
    output.innerHTML = metricsTable('Pattern measurements', group.selectedOptions[0].text, rows, review?.value)
    const metric = group.value === 'spacing' ? 'aim' : 'interval'
    const ordered = rows.slice().sort((a,b) => b[1][metric] - a[1][metric])
    const [label, high] = ordered[0]
    const [other, low] = ordered.at(-1)
    const format = row => metric === 'aim' ? aim(row) : ms(row.interval)
    const measure = metric === 'aim' ? 'Mean distance from centre' : 'Mean gap error'
    root.querySelector('.groupNote').textContent = rows.length > 1 ?
      `${measure} ranged from ${format(low)} for ${other.split('<')[0]} (${count(low.count)} pairs) to ${format(high)} for ${label.split('<')[0]} (${count(high.count)} pairs).${Math.min(low.count, high.count) < 20 ? ' One group has fewer than 20 pairs. Treat this difference cautiously.' : ''}` :
      'Only one group has eligible pairs. More groups are needed to compare patterns.'
    output.querySelectorAll('button').forEach(button => {
      button.onclick = () => inspect(rows[button.dataset.review][1].examples[review.value])
    })
  }
  group.onchange = render
  if (review) review.onchange = render
  render()
}

export function attemptTable([a, b], play, other, date) {
  if (!a) return 'These attempts have no eligible circle pairs in common.'
  return metricsTable('Shared circle pairs', 'Attempt', [
    [`This play<small>${date(play.played)}</small>`, a],
    [`<a href="#play/${other.id}">Open attempt #${other.id} ↗</a><small>${date(other.played)}</small>`, b]
  ])
}

export function comparison(root, play, api, date) {
  root.className = 'panel diagnostic comparison'
  root.innerHTML = '<div class="row"><h2>Compare attempts</h2></div>'
  if (!play.attempts.length) {
    root.insertAdjacentHTML('beforeend', `<p>Import another ${play.mods} replay by the same player on this exact difficulty revision to compare shared circle pairs.</p>`)
    return
  }
  const header = root.querySelector('.row')
  header.insertAdjacentHTML('beforeend', '<select aria-label="Compare with another attempt"><option value="">Choose an attempt…</option></select>')
  const select = header.querySelector('select')
  for (const other of play.attempts) {
    select.add(new Option(`${date(other.played)} · ${other.accuracy.toFixed(2)}%${other.partial ? ' · partial' : ''} · #${other.id}`, other.id))
  }
  root.insertAdjacentHTML('beforeend', '<div role="status"></div><p>Only circle pairs measured in both plays count here. The player, mods and map revision must match.</p>')
  const status = root.querySelector('[role=status]')
  let request = 0
  select.onchange = async () => {
    const ticket = ++request
    status.textContent = ''
    if (!select.value) return
    const other = play.attempts.find(p => p.id === Number(select.value))
    status.textContent = 'Matching circles…'
    try {
      const result = await api(`plays/${play.id}/compare/${other.id}`)
      if (ticket !== request) return
      status.innerHTML = attemptTable(result, play, other, date)
    } catch (error) {
      if (ticket === request) status.textContent = error.message
    }
  }
}

export function playerScope(main, current, plays, page) {
  const select = main.querySelector('select')
  const seen = new Set()
  for (const p of [current, ...plays]) {
    const key = JSON.stringify([p.player, p.mods])
    if (seen.has(key)) continue
    seen.add(key)
    select.add(new Option(`${p.player} · ${p.mods}`, p.id))
  }
  select.onchange = () => { location.hash = page + '/' + select.value }
  if (seen.size === 1) {
    const name = document.createElement('span')
    name.textContent = select.selectedOptions[0].text
    select.replaceWith(name)
  }
}

export function profilePanel(main, stats, current, plays, title, date) {
  const total = stats.patterns.all
  const used = stats.maps.filter(p => p.patterns.all).length
  main.innerHTML = `<div class="heading profileHeading">
      <div><h1>Skill profile</h1><p>Latest complete play per difficulty · Up to ${stats.limit} recent maps</p></div>
      <div class="scope"><select aria-label="Player and mods"></select>
        ${total && stats.maps.length > 1 ? '<label>Map <select id="mapFilter"><option value="">All difficulties</option></select></label>' : ''}</div>
    </div>
    <div class="historyCounts" aria-label="Profile history">
      <span><b>${count(stats.complete)}</b> complete plays</span>
      <span><b>${count(stats.unique)}</b> distinct difficulties</span>
      <span><b>${count(stats.partial)}</b> partial plays excluded</span>
      <span><b>${count(stats.missing)}</b> awaiting beatmaps</span>
      ${stats.invalid ? `<span><b>${count(stats.invalid)}</b> inconsistent scores excluded</span>` : ''}
    </div>
    ${total ? `<div class="evidenceLine"><p id="coverage" role="status"></p><div class="scope"><button id="toPractice">Practice focus ↓</button><a class="primary" href="#training/${current.id}">Find practice maps ↗</a></div></div>
    <div id="takeaway"></div><div id="insights"></div>
    <section class="panel diagnostic" id="practice" tabindex="-1"></section>
    <div id="patterns"></div>` : `<section class="panel diagnostic"><h2>More data needed</h2>
      <p>Import a complete play with its matching beatmap and consecutive unstacked circles. ${stats.partial} partial ${stats.partial === 1 ? 'play was' : 'plays were'} excluded.</p></section>`}
    ${stats.maps.length ? `<section class="panel diagnostic"><h2>All source maps</h2>
      <p>Each row opens the original replay. CS is circle size and OD is overall difficulty. Maps with more eligible pairs carry more weight in the combined profile.</p>
      ${metricsTable('Profile sources', 'Difficulty', stats.maps.map(p => [
        `<a href="#play/${p.id}">${title(p)}</a><small>CS ${p.map.cs} · OD ${p.map.od} · ${date(p.played)}</small>`, p.patterns.all
      ]))}</section>` : ''}`
  playerScope(main, current, plays, 'profile')
  if (!total) return
  const filter = main.querySelector('#mapFilter')
  const panel = main.querySelector('#patterns')
  const practice = main.querySelector('#practice')
  main.querySelector('#toPractice').onclick = () => {
    practice.focus({ preventScroll: true })
    practice.scrollIntoView({ block: 'start' })
  }
  function show() {
    const map = stats.maps.find(p => p.id === Number(filter?.value))
    const source = map ?? stats
    const n = source.patterns.all?.count ?? 0
    const scope = map ? 'this play' : `${used} complete ${used === 1 ? 'play' : 'plays'}`
    main.querySelector('#coverage').textContent = `${count(n)} matched circle pairs from ${scope}. Each pair counts equally.` +
      (used < 2 ? ' Add another complete map for a cross-map view.' : '')
    const activeMaps = map ? [map] : stats.maps
    main.querySelector('#takeaway').innerHTML = takeaway(activeMaps, title)
    insights(main.querySelector('#insights'), source)
    practicePanel(practice, activeMaps, title)
    const axis = panel.querySelector('#group')?.value
    patternPanel(panel, source.patterns)
    const group = panel.querySelector('#group')
    if (group && axis) {
      group.value = axis
      group.onchange()
    }
  }
  if (filter) {
    for (const p of stats.maps) filter.add(new Option(`${p.map.title} [${p.map.difficulty}]`, p.id))
    if (location.hash.endsWith('/practice') && stats.maps.some(p => p.id === current.id)) filter.value = current.id
    filter.onchange = show
  }
  show()
}
