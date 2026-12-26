import { clock } from './charts.js'

const patterns = {close: 'Close circles', mid: 'Spaced circles', wide: 'Wide jumps'}
const labels = {aim: 'Aim', gap: 'Rhythm'}
const paces = {slower: 'Slower', same: 'Match pace', faster: 'Faster'}
const count = n => n.toLocaleString('en-US')
const distance = item => item.distance.toFixed(2) + ' diameters'

export function sectionTime(item) {
  return `${clock(item.start)}–${clock(Math.min(item.end, item.start + 10000))}`
}

export function paceRange(gap, pace) {
  const lower = gap + {slower: 10, same: 0, faster: -10}[pace]
  return `${lower}–${lower + 9} ms`
}

export async function copySearch(item, clipboard) {
  const query = item.title + ' ' + item.difficulty
  try {
    await clipboard.writeText(query)
    return 'Copied'
  } catch {
    return 'Search for ' + query
  }
}

function scanControl(main, catalog, api, route) {
  const button = main.querySelector('#scanSongs')
  const status = main.querySelector('#scanStatus')
  async function check(start) {
    button.disabled = true
    try {
      if (start) {
        status.textContent = 'Choose your local Songs folder…'
        if (!await api('training/scan', new Blob([]))) {
          status.textContent = 'Scan cancelled.'
          return
        }
      }
      while (button.isConnected) {
        const scan = await api('training/scan')
        if (!button.isConnected) return
        if (!scan.running) {
          if (scan.error) status.textContent = scan.error
          else if (scan.result && scan.result.updated !== catalog?.updated) await route()
          return
        }
        status.textContent = `Scanning… ${count(scan.files)} files checked · ${count(scan.indexed)} indexed`
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    } catch (error) {
      status.textContent = error.message
    } finally {
      button.disabled = false
    }
  }
  button.onclick = () => check(true)
  check(false)
}

export function featuredPlans(plans) {
  const seen = new Set(), indices = []
  for (const [i, {target}] of plans.entries()) {
    const key = target.spacing + target.gap
    if (seen.has(key)) continue
    seen.add(key)
    indices.push(i)
    if (indices.length === 2) break
  }
  return indices
}

function focusSummary(plan, title) {
  const aim = plan.metrics.includes('aim')
  const rhythm = plan.metrics.includes('gap')
  const evidence = plan.evidence.map(e => {
    const isAim = e.metric === 'aim'
    const signal = isAim ? 'You landed farther from centre' : 'Your taps were less evenly spaced'
    const value = n => n.toFixed(1) + (isAim ? '%' : ' ms')
    return `<li>${signal} in ${e.flagged} of ${e.windows} sections.
      <a href="#play/${plan.id}/review/${e.start}/${e.metric}">Review ${clock(e.start)} ↗</a>
      <p>Median ${isAim ? 'offset' : 'gap error'} across ${e.count} pairs here was <b>${value(e.value)}</b>
      ${isAim ? 'of the radius' : ''} vs ${value(e.typical)} typically.</p></li>`
  }).join('')
  const target = plan.target
  return `<div><h2>Why this pattern?</h2>
      <p>From <a href="#profile/${plan.id}/practice">${title({map:plan.source})}</a></p>
      <ul>${evidence}</ul></div>
    <div><h2>How to practise</h2>
      <p>${aim ? 'Aim for the centre of each circle before tapping. ' : ''}${rhythm ? 'Keep the gaps between taps even. ' : ''}
      Start slower if you lose control. Try the same map twice and import both attempts to compare ${aim && rhythm ? 'aim offset and gap error' : aim ? 'aim offset' : 'gap error'}.</p>
      <p>Your reference · ${target.interval} ms apart · ${distance(target)} · ${target.density} pairs per section</p></div>`
}

function suggestion(item, index, title, subtitle) {
  const play = {map:item}
  return `<li>
    <div class="songInfo"><h3>${title(play)}</h3><p>${subtitle(play)}</p>
      <small>CS ${item.cs} · OD ${item.od} · ${item.preempt} ms approach time</small></div>
    <div class="sectionInfo"><strong>${sectionTime(item)}</strong> · ${item.peak} pairs
      <p>${item.windows} matching sections · ${item.pairs} pairs total</p>
      <small>Median gap ${item.interval} ms · ${distance(item)}</small></div>
    <div class="copySong"><button data-song="${index}"><svg aria-hidden="true"><use href="#copy"/></svg>Copy search</button><small role="status"></small></div>
  </li>`
}

export function trainingPanel(main, {catalog, plans, maps}, {api, title, subtitle, date, route}) {
  main.innerHTML = `<div class="heading profileHeading">
      <div><h1>Practice maps</h1><p>${maps} complete ${maps === 1 ? 'play' : 'plays'} in your skill profile${catalog ? ' · ' + count(catalog.indexed) + ' local difficulties' : ''}</p></div>
      <div class="scope"><select aria-label="Player and mods"></select>
      <button id="scanSongs"><svg aria-hidden="true"><use href="#folder"/></svg>${catalog ? 'Rescan Songs…' : 'Scan Songs…'}</button></div>
    </div><p id="scanStatus" role="status"></p>
    ${plans.length ? `<section class="panel training">
      <h2>Choose a practice focus</h2>
      <div class="targets" role="group" aria-label="Practice focus">${featuredPlans(plans).map(i => {
        const p = plans[i]
        return `<button data-plan="${i}">
          <strong>${patterns[p.target.spacing]} · ${paceRange(p.target.gap, 'same')}</strong>
          <span>${p.metrics.map(m => `${labels[m]} on ${p.support[m]} ${p.support[m] === 1 ? 'difficulty' : 'difficulties'}`).join(' · ')}</span>
        </button>`
      }).join('')}</div>
      <label class="focusPicker">All practice targets (${plans.length}) <select id="focusList"></select></label>
      <div class="focusSummary"></div></section>` :
      '<section class="panel"><h2>No repeated pattern yet</h2><p>Import more complete replays with their exact difficulties. A focus needs at least four comparable sections and two with higher errors on the same map.</p></section>'}
    ${!catalog ? '<p class="panel scanHint">Choose Scan Songs to match your profile to local .osu difficulties. Only map files are read. Your songs and replays stay untouched.</p>' : ''}
    ${catalog && plans.length ? `<section class="suggestions">
      <div class="heading"><h2>Recommended difficulties</h2>
      <div class="paces" role="group" aria-label="Tap pace">${Object.entries(paces).map(([pace,label]) => `<button data-pace="${pace}">${label}</button>`).join('')}</div></div>
      <p role="status" id="paceSummary"></p>
      <ol class="panel"></ol></section>` : ''}
    <details><summary>How matches work${catalog ? ' and scan details' : ''}</summary>
      <p>Each section is a fixed 10-second window with at least eight pairs of consecutive circles in the same spacing and tap interval band. Pairs can overlap. Stacked circles, sliders and spinners are excluded. Your reference uses medians from matched replay presses.</p>
      <p>A focus needs four comparable sections in one play. At least two section medians must exceed the typical section by 10 percentage points of circle radius for aim or 3 ms of absolute gap error for rhythm. Review opens the largest deviation for that measure.</p>
      <p>Patterns with local matches come first. We prioritise issues that recur across different difficulties in the same spacing and interval band. Each source play keeps its own reference distance, speed and density.</p>
      <p>Maps need two matching sections. Slower adds 10 ms to the interval band and faster subtracts 10 ms. Matches stay within 40% of your spacing (or 0.15 diameters for small movements), 60% of your pair density, 1 circle size (CS), 1.5 overall difficulty (OD) and 180 ms of approach time.</p>
      <p>Closest combined matches come first, up to five songs per pace. Titles already imported for this player are excluded. These sections are practice ideas. Other parts of a map can be much harder.</p>
      ${catalog ? `<p>Last scan · ${date(catalog.updated)} · ${count(catalog.files)} files checked · ${count(catalog.indexed)} indexed · ${count(catalog.duplicates)} duplicates · ${count(catalog.skipped)} unsupported or unreadable. Rescanning replaces the index with compatible .osu files from the chosen folder.</p>` : ''}
    </details>`
  scanControl(main, catalog, api, route)
  if (!plans.length) return
  const targets = main.querySelectorAll('[data-plan]')
  const picker = main.querySelector('#focusList')
  for (const [i, p] of plans.entries()) {
    const label = p.metrics.map(m => labels[m]).join(' + ')
    picker.add(new Option(`${patterns[p.target.spacing]} · ${p.target.interval} ms · ${label} · ${p.source.title} [${p.source.difficulty}]`, i))
  }
  const buttons = main.querySelectorAll('[data-pace]')
  const list = main.querySelector('.suggestions ol')
  let plan, pace = 'same'
  function showPace(value) {
    pace = value
    for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.pace === pace)
    const songs = plan.options[pace]
    const range = paceRange(plan.target.gap, pace)
    main.querySelector('#paceSummary').textContent = songs.length ?
      `${patterns[plan.target.spacing]} · ${range} between circles. Times show the densest section. Paste a copied search into osu! song select.` :
      `No matching maps at ${range}. Try a different pace or scan a larger Songs folder.`
    list.hidden = !songs.length
    list.innerHTML = songs.map((item, i) => suggestion(item, i, title, subtitle)).join('')
    for (const button of list.querySelectorAll('button')) {
      button.onclick = async () => {
        button.nextElementSibling.textContent = await copySearch(songs[button.dataset.song], navigator.clipboard)
      }
    }
  }
  function showPlan(i) {
    plan = plans[i]
    picker.value = i
    for (const b of targets) {
      const {spacing, gap} = plans[b.dataset.plan].target
      b.setAttribute('aria-pressed', spacing === plan.target.spacing && gap === plan.target.gap)
    }
    main.querySelector('.focusSummary').innerHTML = focusSummary(plan, title)
    if (list) showPace(pace)
  }
  picker.onchange = () => showPlan(picker.value)
  for (const b of targets) b.onclick = () => showPlan(b.dataset.plan)
  for (const b of buttons) b.onclick = () => showPace(b.dataset.pace)
  showPlan(0)
}
