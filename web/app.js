import { clock, inspectTimeline, ppHistory } from './charts.js'
import { inspector } from './playback.js'
import { hitPanel, previewTarget } from './lens.js'
import { judgementPanel } from './judgements.js'
import { patternPanel, comparison, profilePanel, playerScope } from './diagnostics.js'
import { trainingPanel } from './training.js'
import { dailyPanel, choosePlayer, playerPlays, scoreOverview, scoreRows, launchPlayer } from './daily.js'

const $ = selector => document.querySelector(selector)
const main = $('#main')
const dialog = $('dialog')
const number = value => value.toLocaleString('en-US')
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const date = value => new Date(value).toLocaleString('en-GB', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
})
function escape(value) {
  const node = document.createElement('span')
  node.textContent = value
  return node.innerHTML
}

async function api(path, file) {
  const response = await fetch('/api/' + path, {
    method: file ? 'POST' : 'GET', headers: { 'X-OsuLens': '1' }, body: file
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value)
  const retired = response.headers.get('X-OsuLens-Retired-Storage')
  if (retired && path === 'plays') {
    const { clearRetiredStorage } = await import('./card.js')
    clearRetiredStorage(retired, localStorage, sessionStorage, indexedDB)
  }
  return value
}

const title = p => p.map ? `${escape(p.map.title)} <span class="diff">[${escape(p.map.difficulty)}]</span>` : 'Beatmap needed'
const subtitle = p => p.map ? `${escape(p.map.artist)} <span>·</span> mapped by ${escape(p.map.creator)}` : `MD5 ${p.hash}`
const pct = p => p.accuracy.toFixed(2) + '%'
const link = p => '#play/' + p.id
let plays = []
let active = sessionStorage.getItem('osulens.player')
function activate(player) {
  active = player
  sessionStorage.setItem('osulens.player',player)
  $('#activeName').textContent = player
}
function openDaily(player) {
  activate(player)
  if (location.hash === '#daily') route()
  else location.hash = 'daily'
}
let resize, viewer
let page = 0

let shown = 50
function table() {
  const search = $('#query').value.toLowerCase().trim()
  const rows = scoreRows(plays,$('#scoreView').value).filter(p => [p.player, p.map?.title, p.map?.artist, p.map?.creator,
    p.map?.difficulty, p.hash, p.mods].join(' ').toLowerCase().includes(search))
  $('#matches').textContent = rows.length ? '' : 'No replays match your search.'
  $('#resultCount').textContent = rows.length === plays.length ? number(rows.length) : `${number(rows.length)} of ${number(plays.length)}`
  $('table').hidden = !rows.length
  $('#more').hidden = rows.length <= shown
  $('#more').textContent = 'Show more · ' + number(Math.min(shown, rows.length)) + ' of ' + number(rows.length)
  $('tbody').innerHTML = rows.slice(0, shown).map(p => `
    <tr>
      <th scope="row"><a href="${link(p)}">${title(p)}</a><small>${subtitle(p)}</small></th>
      <td>${escape(p.player)}</td><td><span class="mod">${p.mods}</span></td><td class="numeric">${pct(p)}</td>
      <td>${number(p.combo)}×</td><td class="ppCell">${p.pp != null ? p.pp.toFixed(1)+' pp' :
        p.partial_pp != null ? `${p.partial_pp.toFixed(1)} pp <small>Partial only</small>` : '<small>Unavailable</small>'}</td>
      <td>${date(p.played)}</td><td>${icon('next')}</td>
    </tr>`).join('')
}

async function library(request) {
  document.title = 'osu!lens · Replay library'
  const n = plays.length
  const missing = plays.filter(p => !p.map).length
  main.innerHTML = `<div class="heading"><h1>Replay library</h1>
    <span>${n} replay${n === 1 ? '' : 's'}${missing ? ` · ${missing} awaiting ${missing === 1 ? 'a beatmap' : 'beatmaps'}` : ''}</span></div>`
  if (!n) {
    main.insertAdjacentHTML('beforeend', `<section class="panel empty">
      ${icon('pulse')}<h2>Start with a replay</h2>
      <p>Choose an .osr replay and the matching .osu file to inspect your timing and cursor movement.</p>
      <button class="primary" id="start">${icon('upload')}Import files</button></section>`)
    $('#start').onclick = showImport
    return
  }
  const {complete,partial,unavailable,best} = scoreOverview(plays)
  main.insertAdjacentHTML('beforeend', `
    <div class="libraryOverview">
      <div id="preview"></div>
      ${best ? `<section class="ppSummary">
        <a href="${link(best)}">${icon('best')}<small>Highest PP if ranked · ${best.mods}</small><strong>${best.pp.toFixed(1)} pp</strong>
        <span class="bestMap">${title(best)}</span>${icon('next')}</a>
        <small>${complete} full estimates · ${partial} partial · ${unavailable} unavailable</small>
      </section>` : ''}
    </div>
    <div class="toolbar"><h2>Play history <small id="resultCount"></small></h2>
    <select id="scoreView" aria-label="Replay order and filter">
      <option value="recent">Newest first</option><option value="pp">Highest PP first</option>
      <option value="other">Partial or unavailable (${partial+unavailable})</option>
    </select><label>${icon('search')}
      <input type="search" id="query" placeholder="Search maps or players" aria-keyshortcuts="/" aria-label="Search maps or players"><kbd aria-hidden="true">/</kbd>
    </label></div>
    <div class="list"><table aria-label="Replay library">
    <thead><tr>${['Beatmap', 'Player', 'Mods', 'Accuracy', 'Combo', 'PP if ranked', 'Played', ''].map(name =>
      `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody></tbody></table>
    <p id="matches" role="status"></p></div><button id="more" hidden></button>`)
  shown = 50
  $('#query').oninput = () => { shown = 50; table() }
  $('#scoreView').onchange = $('#query').oninput
  $('#more').onclick = () => { shown += 50; table() }
  table()
  const recent = plays.find(p => p.map)
  if (!recent) return
  let p
  try {
    p = await api('plays/' + recent.id)
  } catch {
    if (request === page) $('#preview').textContent = 'Preview unavailable. Open a replay below.'
    return
  }
  if (request !== page || !p.analysis?.samples.length) return
  $('#preview').innerHTML = `<section class="feature">
    <div class="recentMap"><small class="recentLabel">Latest replay <span>${p.mods}</span></small>
    <h2>${title(p)}</h2><p>${subtitle(p)}</p>
    <div class="recentStats">${pct(p)} <span>${number(p.combo)}×</span></div>
    <a class="action" href="${link(p)}">Watch replay ${icon('next')}</a></div>
    <div class="recentTiming"><div class="legend"><b>Timing error</b><span class="mint">Early</span><span class="purple">On time / late</span>
    <output id="recentValue">Mean ${p.analysis.mean > 0 ? '+' : ''}${p.analysis.mean.toFixed(1)} ms</output></div>
    <canvas id="recent" tabindex="0" role="img" aria-label="${p.analysis.samples.length} circle timing estimates. Use left and right arrows to inspect each circle." aria-describedby="recentValue"></canvas></div>
    <figure class="recentAim"><figcaption>Hit positions</figcaption><canvas id="recentTarget" role="img"
      aria-label="${p.analysis.judgements.positions.length} estimated press locations on circles and slider heads"></canvas></figure>
  </section>`
  const redraw = inspectTimeline($('#recent'), $('#recentValue'), p.analysis.samples, Math.max(1, p.frames.at(-1)[0]))
  const paint = () => previewTarget($('#recentTarget'), p.analysis.judgements.positions)
  paint()
  resize = () => { redraw(); paint() }
}

function timing(p) {
  const a = p.analysis
  if (!a?.samples.length) return `<section class="panel unavailable"><h2>Timing unavailable</h2>
    <p>${p.warning ? escape(p.warning) : p.map ? 'No reliable circle matches in this recording.' :
    'Add the exact .osu difficulty to measure timing. Its MD5 must match the replay.'}</p>
    ${p.map ? '' : `<code>${p.hash}</code><button id="pair">${icon('folder')}Add beatmap</button>`}</section>`
  const early = a.samples.filter(s => s[1] < 0).length
  const exact = a.samples.filter(s => s[1] === 0).length
  const late = a.samples.length - early - exact
  return `<section class="panel timing">
    <div class="row"><h2>${icon('bars')}Timing distribution</h2><select id="bin" aria-label="Inspect a timing bin"><option value="">All bins · 4 ms</option></select></div>
    <div class="measurements">
      <div>Mean error<strong>${a.mean > 0 ? '+' : ''}${a.mean.toFixed(1)} <small>ms</small></strong></div>
      <div>Sample UR<strong>${a.ur?.toFixed(1) ?? '—'}</strong></div>
      <div>Mean distance<strong>${a.distance.toFixed(1)} <small>osu! px</small></strong></div>
    </div>
    <canvas id="histogram" role="img" aria-label="Circle count by signed timing error in milliseconds. ${early} early, ${exact} exact, ${late} late."></canvas>
    <div class="binInfo">
      <span id="binHint"></span>
      <div id="matchesInBin" hidden>
        <button id="earlier" aria-label="Previous press in bin">${icon('next')}</button>
        <span id="matchTime" role="status"></span>
        <button id="later" aria-label="Next press in bin">${icon('next')}</button>
      </div>
    </div>
    <div class="legend"><span class="mint">${number(early)} early</span>
      <span class="purple">${number(exact)} exact · ${number(late)} late</span></div>
  </section>`
}

function mapPP(p) {
  const data = p.ppPreview
  if (!data?.fc) return ''
  return `<section class="fcRow" aria-label="Estimated full combo PP">
    <div><b>Full combo · ${p.mods}</b><small>${data.stars.toFixed(2)} ★ · ${number(data.max_combo)}×</small></div>
    <div class="fcValues">${data.fc.map(([acc,pp]) =>
      `<div><small>${acc}%</small><b>${pp.toFixed(1)} <span>pp</span></b></div>`).join('')}</div>
  </section>`
}

function performanceInfo(p) {
  const perf = p.performance
  if (!p.map) return ''
  if (perf?.partial_pp != null) return `<p class="ppInfo">Estimated for the first ${number(perf.passed)} of ${number(p.map.total)} objects. Partial PP is excluded from full scores and progress comparisons.</p>`
  if (sumCounts(p) !== p.map.total) return `<p class="ppInfo">${escape(perf?.reason ?? 'PP requires a complete score on the matching difficulty.')} ${number(sumCounts(p))} recorded judgements · ${number(p.map.total)} map objects.</p>`
  if (perf?.pp == null) return `<p class="ppInfo">${perf?.reason ? escape(perf.reason) :
    'Close osu! and refresh PP from Songs, or import the exact .osu file again.'} <button id="refreshPP">Import files</button></p>`
  return `<details class="ppInfo"><summary>PP breakdown and calculation</summary>
    <p>Aim ${perf.aim.toFixed(1)} · Speed ${perf.speed.toFixed(1)} · Accuracy ${perf.accuracy.toFixed(1)}${perf.flashlight ? ' · Flashlight '+perf.flashlight.toFixed(1) : ''}</p>
    <p>${escape(perf.engine)} uses the recorded score, combo, judgements and mods with stable scoring. The components combine nonlinearly. Ranking status and awarded account PP are unknown offline.</p>
  </details>`
}

function analysis(p) {
  document.title = (p.map?.title ?? 'Replay') + ' · osu!lens'
  const a = p.analysis
  const map = p.map
  main.innerHTML = `
    <a class="back" href="#">${icon('back')}Replay library</a>
    <div class="heading play"><div><h1>${title(p)}</h1><p>${subtitle(p)}
    ${map ? `<span>·</span> AR ${map.ar ?? '—'} <span>·</span> CS ${map.cs} <span>·</span> OD ${map.od} <span>·</span> HP ${map.hp ?? '—'}` : ''}</p></div>
    <div class="player"><b>${escape(p.player)}</b><span class="mod">${p.mods}</span>
    <p>${date(p.played)} <span>·</span> ${clock(p.frames.at(-1)[0])}</p></div></div>
    <section class="score panel" aria-label="Recorded score">
    ${[['Accuracy', pct(p)], ['Max combo', number(p.combo) + '×'], ['Score', number(p.score)]].map(
      ([name, value]) => `<div>${name}<strong>${value}</strong></div>`).join('')}
    <div class="ppScore">${p.performance?.partial_pp != null ? 'Partial PP' : 'PP if ranked'}<strong>${(p.performance?.pp ?? p.performance?.partial_pp)?.toFixed(1) ?? '—'}</strong></div>
    <div class="counts">${['300', '100', '50', 'Miss'].map((name, i) =>
      `<div>${name}<b>${number(p.counts[i])}</b></div>`).join('')}</div>
    </section>
    <div class="charts">
    <section class="panel cursor">
      <div class="viewerBody"><div class="screenColumn">
      <div class="row"><h2>${icon('trace')}Replay viewer</h2>
        <div class="time"><small id="interval"></small>
        <button id="clean" title="Hide controls. Click or press Escape to restore. Space pauses playback.">Hide controls</button>
        <button id="expand" aria-label="Expand viewer">${icon('fullscreen')}</button></div>
      </div>
      <div class="viewerSetup"><div class="skinRow">
        <label>Skin <select id="skin" aria-label="Replay skin">
          <option value="osulens">osu!lens</option><option value="analysis">Analysis</option>
        </select></label>
        <button id="chooseSkin" title="Add a local osu! skin folder">Add skin…</button>
      </div>
      <div class="viewerOptions">
        <label><input type="checkbox" id="hud" checked>HUD</label>
        ${a?.judgements.events.some(row => row[2] !== 300) ? '<label><input type="checkbox" id="showResults" checked>Estimated 100 / 50 / Miss</label>' : ''}
        <small>${p.mods} · ${p.rate}×</small>
      </div></div>
      <small id="skinStatus" role="status"></small>
      <div id="reviewControls" class="row" hidden>
        <label><input id="loop" type="checkbox" checked><span id="loopLabel"></span></label>
        <a class="profileLink" href="#profile/${p.id}/practice">Practice focus ↗</a>
      </div>
      <div class="stage"><canvas id="path" class="gameplay" role="img"></canvas></div>
      </div>
        <div class="replaySide">
          ${a ? hitPanel(icon) : ''}
          <aside id="clickPanel" aria-label="Recorded key presses"></aside>
        </div>
      </div>
      <small id="pressDetail" role="status" hidden></small>
      <div class="controls">
        <button id="play">Play</button>
        <button id="prev" aria-label="Back five seconds" title="Back 5 s">${icon('next')}</button>
        <input type="range" id="position" min="0" step="1" aria-label="Replay position">
        <button id="forward" aria-label="Forward five seconds" title="Forward 5 s">${icon('next')}</button>
        <select id="speed" aria-label="Playback speed">
          ${[0.25, 0.5, 1, 1.5, 2].map(n => `<option value="${n}" ${n === 1 ? 'selected' : ''}>${n}×</option>`).join('')}
        </select>
      </div>
      ${p.scene && a ? `<small class="modTiming">${Math.round(p.scene.preempt/p.rate)} ms approach · ±${+(a.judgements.windows[0]/p.rate).toFixed(1)} ms for 300${p.rate !== 1 ? ' · Charts use map time' : ''}</small>` : ''}
      ${a ? '<small class="lensHelp">The white ring marks the current press. Violet dots fall in the outer quarter. Note matches and grades are estimates.</small>' : ''}
      <div class="row inputRow">
        <label id="cursorLabel">Cursor <select id="cursorSize" aria-label="Cursor size">
          ${[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map(n => `<option value="${n}">${n}×</option>`).join('')}
        </select></label>
        <label>Trail <select id="trail">
          <option value="0">Off</option>
          <option value="400">0.4 s</option><option value="1200">1.2 s</option>
          <option value="2500">2.5 s</option><option value="5000">5 s</option>
        </select></label>
      </div>
      <div class="legend" id="pathLegend" hidden><span class="white">Press</span><span class="mint">Cursor trail</span>
      ${map ? '<div id="objectLegend" hidden><span class="circle">Circle</span><span class="head">Slider</span></div>' : '<span>Map needed for circles</span>'}</div>
      <div class="mixer">
        <label>Music <input id="song" type="range" min="0" max="100" step="1" aria-label="Music volume"><output id="songLevel" for="song"></output></label>
        <label>Hitsounds <input id="hit" type="range" min="0" max="100" step="1" aria-label="Hitsound volume"><output id="hitLevel" for="hit"></output></label>
      </div>
      <div class="row soundInfo">
        <label hidden><input type="checkbox" id="skinSamples">Skin sounds</label>
        <small id="audioStatus" role="status">${p.song ? (p.hit ? `Local song · ${p.scene.source} hitsounds` : 'Local song · no hit sample') : (map ? 'Select the original .osu to link audio' : 'Add a beatmap for audio')}</small>
        ${map ? `<button id="link" title="Choose the matching .osu to link music and hitsounds">${p.song ? 'Relink audio' : 'Link audio'}</button>` : ''}
      </div>
    </section>
    </div>
    ${mapPP(p)}
    ${performanceInfo(p)}
    ${p.ppPreview?.reason && p.performance?.pp != null ? `<p class="ppInfo">Replay PP unavailable. ${escape(p.ppPreview.reason)}</p>` : ''}
    <div class="row summary"><h2>Replay analysis</h2>
      ${a ? `<span>Timing estimated from ${number(a.samples.length)} of ${number(a.circles)} circles</span>` : ''}</div>
    ${map && sumCounts(p) < map.total ? '<p>Fewer judgements than objects. Coverage uses the full map.</p>' : ''}
    ${a?.possible_lock ? `<p class="notice">The timing distribution excludes ${a.possible_lock} potential ${a.possible_lock === 1 ? 'match' : 'matches'} because the previous circle may still have blocked input.</p>` : ''}
    <div class="charts">${timing(p)}</div>
    ${a ? judgementPanel(p, icon) : ''}
    ${a ? '<div id="patterns"></div><div id="compare"></div>' : ''}
    <details><summary>How to read these measurements</summary>
      <p>Key presses shows each recorded keyboard or mouse input over the last second. A bar grows while you hold a key. The number beside it is the current or most recent hold length. An outlined bar with ≥ means a recording boundary, a gap or a change of input source obscured part of the hold. Replays record key states without pressure.</p>
      <p>BPM treats the last 3–9 distinct tap times as sixteenth notes. This estimates tapping speed, which can differ from song tempo. Simultaneous taps count separately in the tap total. BPM clears after a 300 ms rest or a recording gap. Hold lengths and BPM use the original mod speed, even when you slow down the viewer.</p>
      <p>Hit positions uses the recorded cursor at each matched circle or slider head. The cross marks the target centre after stacking. A distance of 100% reaches the rim. Brighter dots mean repeated presses in the same area. The arrows pause on a note and show the key, timing at the original mod speed and offset from centre. Spinners and notes with no matched press add no dot. The counts cover matched presses in the selected range.</p>
      <p>Accuracy, combo and judgement counts come from the replay header. The path connects recorded cursor positions. White points mark new presses. The cursor moves linearly between recorded positions up to 100 ms apart. Solid rings mark circles. Sliders follow the mapped path, with a lavender marker for expected position. The spinner ring tracks elapsed time. The replay view applies stacking when detailed map data is available. The measurements still use raw map centres.</p>
      <p>Use Add skin to select an unpacked skin folder. osu!lens remembers your choice locally. Pick Analysis for the grid, or enable Trail to see recorded presses over any skin. In expanded view, Hide controls fills the window with the replay. Space toggles playback. Click or press Escape to restore controls.</p>
      <p>Numbers on circles follow the map. The HUD shows the latest recorded health sample when available, final score and accuracy, pressed keys and recent estimated timing.</p>
      ${p.ppPreview?.timeline.length ? `<p>Replay PP is an estimate at the current position. osu!lens located ${number(p.ppPreview.located)} of ${number(sumCounts(p))} judgements and spreads the remaining grades across unresolved objects for this counter only. Slider breaks and peak combo timing are approximate. The last value uses the recorded score.</p>` : ''}
      ${p.ppPreview?.fc ? `<p>Full combo PP uses the open-source rosu-pp calculator with these mods, maximum combo, no misses and the closest achievable accuracy to each target. These are hypothetical scores for the entire map.</p>` : ''}
      <p>AR, CS, OD and HP include difficulty mods. The viewer applies Hard Rock reflection, speed changes, Hidden fades and approximate Flashlight and Spun Out effects. Analysis skin exposes targets even in Hidden and Flashlight. NF, SD and PF rely on the recorded play ending. The speed selector multiplies the mod clock. The displayed approach and 300 windows are at the original play speed.</p>
      <p>The timeline uses the map’s OD hit windows and stacked circle centres. It matches presses in order, accounting for slider heads and possible blocking. A circle with no matched press can show an estimated miss when its window closes. Gaps, ambiguous inputs and partial plays can affect these estimates. Conflicting results may be withheld. The timing distribution uses a stricter sample, shown in white when you select a bin.</p>
      <p>Music follows map time. Hitsounds mark recorded presses, including mistaps. They do not indicate game judgements. Playback speed also changes music pitch. Link audio by selecting the exact local .osu difficulty in the Windows picker.</p>
      <p>Click a timing bar or choose a range to visit its first press. Use the arrows beneath the graph to move between presses. Select All bins to clear. On the replay slider, use left and right for one second or hold Shift to move by one millisecond.</p>
      <p>Timing estimates use circle presses within the OD window and the CS radius, matched in order. We skip ambiguous groups, slider results and spinners. Stacking, notelock and dropped frames can affect the sample.</p>
      <p>Negative values mean early. Sample UR is ten times the population standard deviation in milliseconds. Distance is measured from the recorded press to the unstacked circle centre. Exclusions do not imply misses.</p>
      <p>Stable build ${p.version} · Beatmap MD5 ${p.hash}</p></details>`
  if ($('#pair')) $('#pair').onclick = showImport
  if ($('#refreshPP')) $('#refreshPP').onclick = showImport
  if ($('#link')) $('#link').onclick = async function () {
    viewer.pause()
    const status = $('#audioStatus')
    const previous = status.textContent
    this.disabled = true
    status.textContent = 'Choose the exact .osu in the Windows picker…'
    try {
      const linked = await api('plays/' + p.id + '/link', new Blob([]))
      if (linked && this.isConnected) await route()
      else status.textContent = previous
    } catch (error) {
      status.textContent = error.message
    } finally {
      this.disabled = false
    }
  }
  viewer = inspector(p)
  $('#profileNav').href = '#profile/' + p.id
  $('#trainingNav').href = '#training/' + p.id
  $('#dailyNav').href = '#daily/' + p.id
  if (a) {
    patternPanel($('#patterns'), a.patterns, viewer.inspect, p.id)
    comparison($('#compare'), p, api, date)
  }
  resize = viewer.resize
  resize()
}

const sumCounts = p => p.counts.reduce((sum, n) => sum + n, 0)
async function route() {
  const request = ++page
  viewer?.destroy()
  viewer = null
  resize = null
  main.innerHTML = '<p role="status">Loading replay data…</p>'
  const match = location.hash.match(/^#play\/(\d+)(?:\/review\/(\d{1,8})\/(aim|gap|both)|\/note\/(\d{1,8}))?$/)
  const profile = location.hash.match(/^#profile(?:\/(\d+)(\/practice)?)?$/)
  const training = location.hash.match(/^#training(?:\/(\d+))?$/)
  const daily = location.hash.match(/^#daily(?:\/(\d+))?$/)
  const card = location.hash.match(/^#card(?:\/(\d+))?$/)
  const section = profile || training || daily || card
  $('#dailyNav').href = '#daily'
  $('#profileNav').href = '#profile'
  $('#trainingNav').href = '#training'
  for (const nav of document.querySelectorAll('.navlink')) nav.removeAttribute('aria-current')
  $(profile ? '#profileNav' : training ? '#trainingNav' : daily ? '#dailyNav' : card ? '#cardNav' : '#replaysNav').setAttribute('aria-current', 'page')
  try {
    const data = await api(match ? 'plays/' + match[1] : 'plays')
    if (request !== page) return
    if (!match) {
      const requested = data.find(p => p.id === Number(section?.[1]))
      if (requested) activate(requested.player)
      plays = playerPlays(data, active)
      if (location.hash === '#players' || !plays.length) {
        document.title = 'Local players · osu!lens'
        $('.navlink[aria-current]')?.removeAttribute('aria-current')
        choosePlayer(main, data, {openDaily,showImport,escape,date})
        main.focus()
        return
      }
      activate(active)
    }
    if (section) {
      const heading = daily ? 'Daily routine' : training ? 'Practice maps' : card ? 'Profile card' : 'Skill profile'
      document.title = heading + ' · osu!lens'
      const current = plays.find(p => p.id === Number(section[1])) ?? plays.find(p => p.map && p.mods === 'NM') ?? plays.find(p => p.map) ?? plays[0]
      if (!current) {
        main.innerHTML = `<section class="panel empty"><h1>${heading}</h1><p>Import a replay and its matching beatmap to start measuring aim and tapping.</p><button class="primary" id="start">Import files</button></section>`
        $('#start').onclick = showImport
      } else {
        $('#profileNav').href = '#profile/' + current.id
        $('#trainingNav').href = '#training/' + current.id
        $('#dailyNav').href = '#daily/' + current.id
        if (card) {
          main.innerHTML = '<p role="status">Checking jumps, streams, bursts and turns in your replays…</p>'
          const [{profileCard},stats] = await Promise.all([
            import('./card.js'), api('card/' + current.id + (card[1] ? '/mods' : ''))
          ])
          if (request !== page) return
          await profileCard(main, stats, plays, {api,icon,escape,title})
          main.focus({preventScroll:true})
          return
        }
        if (daily) {
          main.innerHTML = '<p role="status">Building your routine and comparing repeat plays…</p>'
          await dailyPanel(main, current, plays, {api, title, subtitle, date, playerScope, valid:() => request === page})
          if (request === page && !dialog.open) main.focus({preventScroll:true})
          return
        }
        main.innerHTML = training ? '<p role="status">Matching your practice patterns…</p>' : '<p role="status">Measuring complete attempts…</p>'
        const stats = await api((training ? 'training/' : 'profile/') + current.id)
        if (request !== page) return
        if (training) {
          trainingPanel(main, stats, {api, title, subtitle, date, route})
          playerScope(main, current, plays, 'training')
        } else profilePanel(main, stats, current, plays, title, date)
        if (profile?.[2] && $('#toPractice')) {
          $('#toPractice').click()
          return
        }
      }
    } else if (match) {
      activate(data.player)
      analysis(data)
      if (match[4]) { viewer.visit(Number(match[4])); return }
      if (match[2] && viewer.review(Number(match[2]), match[3])) return
    }
    else {
      await library(request)
    }
  } catch (error) {
    if (request === page) main.innerHTML = `<p role="alert">${escape(error.message)} · <a href="#">Return to library</a></p>`
  }
  if (request === page && !dialog.open) main.focus({preventScroll: true})
}

function folderState() {
  const missing = plays.filter(p => p.needsMap).length
  $('#folderButton').disabled = !missing
  $('#folderHint').textContent = missing ?
    'Choose a beatmap folder to find missing maps or refresh PP. Only exact .osu matches are saved.' :
    'Folder matching is available when a replay needs a beatmap.'
}

let launching = true, ownScan = false
let launchTarget = null
function updateProfiles(all, selected) {
  const players = $('#archivePlayer')
  players.replaceChildren()
  for (const name of new Set(all.map(p => p.player))) players.add(new Option(name,name))
  players.add(new Option('Add another player…',''))
  players.value = selected || ''
  players.oninput = () => showSavedStats(all,players.value)
  players.oninput()
  players.onchange()
}
function showSavedStats(all, player) {
  const saved = playerPlays(all, player)
  const stats = scoreOverview(saved)
  const history = ppHistory(saved)
  if (!player) {
    $('#savedStats').innerHTML = '<h3>Local replays</h3><p>Enter the player name exactly as it appears in your replays. You can also skip sync and import individual files.</p>'
    return
  }
  const ceiling = Math.max(1,...history)
  const step = 240 / Math.max(1,history.length)
  $('#savedStats').innerHTML = `<h3>${number(saved.length)} saved ${saved.length === 1 ? 'play' : 'plays'}</h3>
    ${history.length > 1 ? `<figure>
      <figcaption>PP if ranked · Last ${history.length} full estimates</figcaption>
      <svg viewBox="0 0 240 72" role="img" aria-label="PP estimates from oldest to newest, highest ${ceiling.toFixed(1)} pp">
        <path d="M0 4H240M0 37H240M0 70H240" stroke="var(--line)" stroke-width="1"/>
        ${history.map((v,i)=>`<path stroke-width="${Math.min(6,step*.55)}" d="M${(i+.5)*step} 70v-${66*v/ceiling}"><title>${v.toFixed(1)} pp</title></path>`).join('')}
      </svg></figure>` : ''}
    <dl><div><dt>Full PP estimates</dt><dd>${number(stats.complete)}</dd></div>
    <div><dt>Partial</dt><dd>${number(stats.partial)}</dd></div>
    <div><dt>Unavailable</dt><dd>${number(stats.unavailable)}</dd></div></dl>`
}
async function showImport(newPlayer = false) {
  viewer?.pause()
  dialog.classList.toggle('startup',launching)
  $('#dialog-title').textContent = launching ? 'Sync your scores' : 'Import files'
  $('#syncArchive span').textContent = launching ? 'Sync replays and PP' : 'Import new replays'
  $('#skipSync').hidden = !launching
  $('#archiveStatus').textContent = ''
  $('#choose').disabled = syncing
  $('#archive').hidden = true
  $('#gameClosed').checked = false
  $('#syncArchive').disabled = true
  $('#results').replaceChildren()
  $('#progress').textContent = launching ? '' : 'Up to 8 MiB per file. Stored on this computer.'
  $('#view').hidden = true
  dialog.showModal()
  folderState()
  try {
    const all = await api('plays')
    plays = playerPlays(all,active)
    folderState()
    if (dialog.open) {
      const players = $('#archivePlayer')
      let selected = newPlayer === true ? '' : active
      if (launching) {
        const target = location.hash.match(/^#(?:play|profile|training|daily|card)\/(\d+)/)
        const player = all.find(p => p.id === Number(target?.[1]))?.player
        launchTarget = player
        selected = launchPlayer(all,player ?? active)
        if (selected) activate(selected)
        $('#archiveRoot').value = 'default'
      }
      $('#newName').value = ''
      updateProfiles(all,selected)
      $('#archive').hidden = false
      await monitorArchive(false)
      if (dialog.open && !syncing) $(players.value ? '#archivePlayer' : '#newName').focus()
    }
  } catch {
    $('#progress').textContent = 'Cannot reach osu!lens. Restart the local app.'
  }
}

function archiveText(s) {
  if (s.error) return s.error
  if (s.stage === 'starting') return 'Starting import…'
  if (!s.stage) return ''
  if (s.stage === 'maps') return `Checking Songs · ${s.matched+s.rechecked} / ${s.needed} maps · ${number(s.scanned)} files checked`
  if (s.stage === 'done') {
    const info = [s.stopped ? 'Stopped' : 'Finished',s.scoresOnly ? '' : `${s.saved} new plays`,
      `${s.ppReady} full PP estimates`, `${s.partial} partial`, `${s.total-s.ppReady-s.partial} unavailable`,
      s.kept && `${s.kept} prior results kept`,s.unverified && `${s.unverified} cached maps absent from scan`,
      s.missing && `${s.missing} awaiting maps`,s.awaitingScores && `${s.awaitingScores} awaiting scoring fields`,
      s.linked && `${s.linked} songs linked`,s.unsupported && `${s.unsupported} unsupported`,
      s.invalid && `${s.invalid} unreadable replays`,s.skippedMaps && `${s.skippedMaps} skipped files`]
    return info.filter(Boolean).join(' · ')
  }
  const summary = `${number(s.checked)} checked · ${number(s.saved)} new · ${number(s.duplicates)} duplicates`
  return summary
}

let syncing = false
async function monitorArchive(start, scoresOnly=false) {
  if (syncing) return
  syncing = true
  const status = $('#archiveStatus')
  const player = $('#archivePlayer').value || $('#newName').value.trim()
  const setBusy = value => {
    $('#choose').disabled = $('#folderButton').disabled = value
    $('#gameClosed').disabled = $('#archivePlayer').disabled = value
    $('#archiveRoot').disabled = $('#newName').disabled = value
    $('#syncArchive').hidden = value
    $('#syncScores').hidden = value || !$('#archivePlayer').value
    $('#skipSync').hidden = value || !launching
    $('#haltArchive').hidden = !value
  }
  let refresh = start
  try {
    setBusy(true)
    if (start) {
      $('#gameClosed').checked = false
      $('#syncArchive').disabled = $('#syncScores').disabled = true
      const request = {player, closed:true, scoresOnly, refresh:launching || scoresOnly, choose:$('#archiveRoot').value === 'choose'}
      status.textContent = 'Starting local scan…'
      if (!await api('archive/player', new Blob([JSON.stringify(request)]))) {
        status.textContent = 'Folder selection cancelled.'
        return
      }
      ownScan = true
      if (!dialog.open) await api('archive/stop', new Blob([]))
    }
    while (true) {
      const state = await api('archive')
      status.textContent = launching && !refresh && !state.running ? '' : archiveText(state)
      if (!state.running) break
      refresh = true
      await new Promise(resolve => setTimeout(resolve, 750))
    }
    if (refresh) {
      const all = await api('plays')
      plays = playerPlays(all,active)
      if (launching) {
        const found = start && all.some(p => p.player === player)
        updateProfiles(all,found ? player : $('#archivePlayer').value)
        if (found) {
          activate(player)
          $('#skipSync span').textContent = 'Continue to osu!lens'
        } else if (start) status.textContent += ' No saved plays for that exact name.'
      } else if (scoresOnly) {
        await route()
      } else if (start && all.some(p => p.player === player)) {
        plays = playerPlays(all,player)
        openDaily(player)
      } else {
        if (start) status.textContent += ' No saved plays for that exact name.'
        await route()
      }
    }
  } catch (error) {
    status.textContent = error.message + ' Reopen Import files to check status.'
  } finally {
    ownScan = false
    setBusy(false)
    folderState()
    syncing = false
  }
}
$('#gameClosed').onchange = () => {
  $('#syncScores').disabled = !$('#gameClosed').checked || !$('#archivePlayer').value
  $('#syncArchive').disabled = !$('#gameClosed').checked || !($('#archivePlayer').value || $('#newName').value.trim())
}
$('#newName').oninput = () => $('#archivePlayer').onchange()
$('#archiveRoot').onchange = () => $('#archivePlayer').onchange()
$('#archivePlayer').onchange = () => {
  $('#syncScores').hidden = !$('#archivePlayer').value
  $('#syncScores').disabled = true
  $('#nameLabel').hidden = !!$('#archivePlayer').value
  $('#gameClosed').checked = false
  $('#syncArchive').disabled = true
}
$('#syncArchive').onclick = () => { if ($('#gameClosed').checked) monitorArchive(true) }
$('#syncScores').onclick = () => { if ($('#gameClosed').checked) monitorArchive(true,true) }
$('#haltArchive').onclick = async () => {
  try { await api('archive/stop', new Blob([])) }
  catch { $('#archiveStatus').textContent = 'Unable to confirm stop. Check the local app.' }
}

let stopped = false
async function importFiles(input, folder) {
  const files = Array.from(input.files)
  input.value = ''
  if (!files.length) return
  const queue = folder ? files.filter(f => /\.osu$/i.test(f.name)) :
    files.sort((a, b) => Number(/\.osu$/i.test(a.name)) - Number(/\.osu$/i.test(b.name)))
  stopped = false
  $('#import').disabled = true
  $('#archive').hidden = true
  $('#stop').hidden = false
  $('#choose').disabled = $('#folderButton').disabled = true
  $('#results').replaceChildren()
  $('#view').hidden = true
  const needed = new Set(plays.filter(p => p.needsMap).map(p => p.hash))
  let checked = 0, matched = 0, id
  for (const file of queue) {
    if (stopped || (folder && matched >= needed.size)) break
    $('#progress').textContent = `Checking ${++checked} of ${queue.length}…`
    const li = document.createElement('li')
    try {
      if (!/\.(osu|osr)$/i.test(file.name)) throw new Error('Choose an .osr or .osu file.')
      if (!file.size || file.size > 8 * 1024 ** 2) throw new Error('Choose a non-empty file up to 8 MiB.')
      const result = await api(folder ? 'find' : file.name.slice(-3).toLowerCase(), file)
      if (result.status === 'skipped') continue
      if (result.status === 'matched') matched++
      id = result.id ?? id
      li.textContent = file.name + ' · ' + ({saved: 'Saved', matched: 'Matched', duplicate: 'Already saved'})[result.status]
    } catch (error) {
      li.className = 'error'
      li.textContent = file.name + ' · ' + error.message
    }
    $('#results').append(li)
  }
  $('#stop').hidden = true
  $('#import').disabled = false
  $('#choose').disabled = false
  try {
    const all = await api('plays')
    if (id) activate(all.find(p => p.id === id).player)
    plays = playerPlays(all, active)
    folderState()
    const pending = plays.filter(p => !p.map).length
    $('#progress').textContent = `${stopped ? 'Stopped. ' : ''}${checked} checked · ${matched} matched · ${pending} awaiting beatmaps`
    if (id) {
      $('#view').href = '#play/' + id
      $('#view').hidden = false
    }
  } catch {
    $('#progress').textContent = 'Connection interrupted. Reopen the library to check saved files.'
  }
  await route()
}

$('#import').onclick = showImport
$('#skipSync').onclick = () => dialog.close()
$('#choose').onclick = () => $('#files').click()
$('#folderButton').onclick = () => $('#folderInput').click()
$('#files').onchange = e => importFiles(e.target, false)
$('#folderInput').onchange = e => importFiles(e.target, true)
$('#stop').onclick = () => { stopped = true }
$('#view').onclick = () => dialog.close()
dialog.onclose = () => {
  stopped = true
  if (ownScan) $('#haltArchive').click()
  if (launching) {
    launching = false
    const selected = $('#archivePlayer').value
    if (selected) activate(selected)
    if (launchTarget && active !== launchTarget) history.replaceState(null,'','#')
    route()
  }
}
window.addEventListener('pagehide', () => {
  if (ownScan) fetch('/api/archive/stop', {
    method:'POST', headers:{'X-OsuLens':'1'}, keepalive:true
  }).catch(() => {})
})
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.matches('input,select,textarea,[contenteditable]') || document.querySelector('dialog[open]')) return
  const query = $('#query')
  if (query) { event.preventDefault(); query.focus() }
})
window.onhashchange = () => { if (!launching) route() }
window.onresize = () => resize?.()
showImport()
