import {clock} from './charts.js'
import {copySearch, sectionTime} from './training.js'

export const playerPlays = (plays, player) => plays.filter(p => p.player === player)

export function launchPlayer(plays, active) {
  const names = new Set(plays.map(p => p.player))
  return names.has(active) ? active : names.size === 1 ? plays[0].player : ''
}

export function scoreOverview(plays) {
  const summary = {complete:0, partial:0, unavailable:0, best:null}
  for (const p of plays) {
    if (p.pp != null) {
      summary.complete++
      if (!summary.best || p.pp > summary.best.pp) summary.best = p
    } else if (p.partial_pp != null) summary.partial++
    else summary.unavailable++
  }
  return summary
}

export function scoreRows(plays, view) {
  if (view === 'pp') return [...plays].sort((a,b) => (b.pp ?? -1) - (a.pp ?? -1))
  if (view === 'other') return plays.filter(p => p.pp == null)
  return plays
}

export function choosePlayer(main, plays, {openDaily,showImport,escape,date}) {
  const people = new Map()
  for (const p of plays) {
    if (!people.has(p.player)) people.set(p.player,{latest:p.played,count:0})
    people.get(p.player).count++
  }
  const names = [...people.keys()]
  main.innerHTML = `<section class="panel chooseProfile">
    <h1>Who’s practising?</h1>
    <p>Open your saved routine or sync the replays on this computer. Profiles share one local library and have no passwords.</p>
    ${names.map((name,i) => `<button data-person="${i}"><span>${escape(name)}
      <small>${people.get(name).count} saved plays · Latest ${date(people.get(name).latest)}</small></span>
      <svg aria-hidden="true"><use href="#next"/></svg></button>`).join('')}
    <button class="primary" id="addPlayer">${names.length ? 'Add or sync a player' : 'Sync local profile'}</button>
    <p>Close osu! before syncing. You can also import an exported replay with <b>Import files</b>.</p>
  </section>`
  for (const b of main.querySelectorAll('[data-person]')) b.onclick = () => {
    const name = names[b.dataset.person]
    openDaily(name)
  }
  main.querySelector('#addPlayer').onclick = () => showImport(!names.length)
}

const kinds = {warm:'Warm-up',focus:'Practice',test:'Retest'}
const targets = {wide:'Wide jumps',mid:'Spaced circles',close:'Close circles'}
const metrics = {aim:'Aim offset',gap:'Gap error',accuracy:'Accuracy'}
const dayText = iso => new Date(iso+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'})

export function deltaLabel(value,metric) {
  const rounded = Number(value.toFixed(2))
  const better = metric === 'accuracy' ? rounded > 0 : rounded < 0
  return {direction:rounded === 0 ? 'steady' : better ? 'better' : 'worse',
    text:`${rounded > 0 ? '+' : ''}${rounded.toFixed(2)} ${metric === 'gap' ? 'ms' : 'pts'}`}
}

function change(value,metric,detail=false) {
  const {direction,text} = deltaLabel(value,metric)
  return `<strong class="${direction}">${text}${detail ? ` <small>${direction}</small>` : ''}</strong>`
}

function attemptsPanel(r,date) {
  const rows = r.attempts
  const first = rows[0].pp, last = rows.at(-1).pp
  const points = rows.map((p,i) => `${(i/(rows.length-1))*240},${(100-p.accuracy)*3}`)
  const floor = Math.max(0, Math.floor(rows.reduce((n,p)=>Math.min(n,p.accuracy),100))-1)
  return `<details class="scoreHistory"><summary>${rows.length} attempts and pattern changes</summary>
    <p>Accuracy by attempt · ${floor}% to 100%</p>
    <svg viewBox="0 -2 240 ${(100-floor)*3+4}" preserveAspectRatio="none" aria-hidden="true">
      <polyline vector-effect="non-scaling-stroke" points="${points.join(' ')}"/></svg>
    ${first != null && last != null ? `<p>PP if ranked · ${first.toFixed(1)} → ${last.toFixed(1)} (${last > first ? '+' : ''}${(last-first).toFixed(1)} pp)</p>` : ''}
    <div>${rows.map(p=>`<a href="#play/${p.id}">${date(p.played)} · ${p.accuracy.toFixed(2)}%${p.pp == null ? '' : ' · '+p.pp.toFixed(1)+' pp'} ↗</a>`).join('')}</div>
    <p>First to latest · Only patterns with at least eight shared pairs</p>
    ${Object.entries(r.patterns).sort((a,b)=>b[1].count-a[1].count).map(([key,row])=>{
      const [spacing,gap] = key.split(':')
      return `<div class="bandChange"><span>${targets[spacing]} · ${gap}–${+gap+9} ms · ${row.count} pairs</span>
        <span>Aim ${change(row.aim[1]-row.aim[0],'aim')}</span>
        <span>Gap error ${change(row.gap[1]-row.gap[0],'gap')}</span></div>`
    }).join('') || '<p>No individual pattern reached eight shared pairs.</p>'}
  </details>`
}

export function drillFeedback(result) {
  if (!result) return ''
  const {latest,previous,same_day} = result
  const replay = `<a href="#play/${latest.id}">Latest replay ↗</a>`
  const pp = latest.pp == null ? '' : ` · ${latest.pp.toFixed(1)} pp`
  if (!previous) return `<div class="drillResult"><b>Baseline</b> · ${latest.accuracy.toFixed(2)}% · ${latest.misses} ${latest.misses === 1 ? 'miss' : 'misses'}${pp}
    <p>Repeat this difficulty with the same mods to compare results.</p>${replay}</div>`
  const diff = latest.pp != null && previous.pp != null ? latest.pp - previous.pp : null
  const delta = diff == null ? '' : ` (${diff > 0 ? '+' : ''}${diff.toFixed(1)} pp)`
  const cue = latest.misses > previous.misses ? 'Review the misses before increasing the pace.' :
    latest.accuracy < previous.accuracy ? 'Check the timing chart for early or late clusters before your next run.' :
    'Repeat at the same pace to check whether the result holds.'
  return `<div class="drillResult"><b>${same_day ? 'First to last run that day' : 'Last earlier session → latest run'}</b>
    <p>Accuracy ${previous.accuracy.toFixed(2)}% → ${latest.accuracy.toFixed(2)}% · Misses ${previous.misses} → ${latest.misses}${pp}${delta}</p>
    <p>${cue}</p><a href="#play/${previous.id}">Earlier replay ↗</a> · ${replay}</div>`
}

function progressPanel(data,title,date) {
  const {changes,trend,history} = data
  return `<section class="panel measured">
    <h2><svg aria-hidden="true"><use href="#pulse"/></svg>Progress on repeat plays</h2>
    ${trend ? `<p>Median change across ${changes.length} repeated ${changes.length === 1 ? 'difficulty' : 'difficulties'} · Earliest to latest complete attempt with these mods</p>
      <div class="deltas">${Object.entries(metrics).map(([m,label]) => `<div><small>${label}</small>${change(trend[m],m,true)}</div>`).join('')}</div>
      <p>Lower aim offset and gap error are better. Higher accuracy is better. “pts” means percentage points. Aim uses a percentage of circle radius. PP estimates are shown separately for each attempt.</p>
      <details ${changes.length <= 4 ? 'open' : ''}><summary>Compare individual maps</summary>
      ${changes.map(r => `<div class="compareDay"><div><a href="#play/${r.id}">${title(r)} ↗</a>
        <p>${date(r.first)} → ${date(r.last)} · ${r.count} shared pairs</p></div>
        <div class="mapDeltas">${Object.entries(metrics).map(([m,label]) => `<span>${label} ${change(r[m],m)}</span>`).join('')}</div></div>
        ${attemptsPanel(r,date)}`).join('')}
      <p>Only circle pairs matched in both recordings count for aim and rhythm. Each revision needs eight shared pairs. Accuracy covers the whole play. Each difficulty carries equal weight among the latest 60. Small changes can be normal variation.</p></details>` :
      '<p>Play the same difficulty twice with the same mods and sync both complete attempts. A comparison needs at least eight shared circle pairs.</p>'}
  </section>
  <section class="panel history"><h2>Recent routines</h2>
    ${history.length ? history.map(h=>`<div class="row"><span>${dayText(h.day)}</span><small>${h.done} of ${h.total} blocks · ${h.minutes} planned min completed</small></div>
      ${h.reviews.length ? `<details><summary>Review recorded drills (${h.reviews.length})</summary>
      ${h.reviews.map(r=>`<h3>${title(r)}</h3>${drillFeedback(r.result)}`).join('')}</details>` : ''}`).join('') :
      '<p>Started sessions appear here the next day. Checkmarks track practice. Only replay measurements affect the progress numbers.</p>'}</section>`
}

function block(b,i,started,title,subtitle) {
  const item = b.map
  const test = b.kind === 'test'
  const focus = b.metric === 'gap' ? 'Keep the spacing between taps even.' : 'Settle the cursor near the centre before tapping.'
  const time = test && b.metric ? clock(b.evidence.start) : test ? '' : sectionTime(item)
  const verified = b.played >= b.rounds
  const repeat = b.repeat?.[b.metric]
  const unit = b.metric === 'gap' ? ' ms' : '% of radius'
  return `<li class="routineBlock ${b.done?'finished':''}">
    <div class="duration"><span>${kinds[b.kind]}</span><b>${b.minutes} min</b><small>${b.rounds} × ${clock(b.runMs ?? item.end)}</small></div>
    <div class="drillMap">
      <h3>${title({map:item})}</h3><small>${subtitle({map:item})}</small>
      <p>${b.metric ? `<b>${targets[b.spacing]} · ${b.metric === 'gap' ? 'Rhythm' : 'Aim'}</b> · ${time}${test ? '' : ' · '+item.interval+' ms apart'}` : 'Build a baseline'}</p>
      <p>${test ? 'Finish with the same mods, then sync to compare runs.' : (b.kind === 'warm' ? 'Start slowly. ' : '') + focus}</p>
      ${test && repeat ? `<p>${metrics[b.metric]} on ${b.repeat.count} shared pairs at ${b.band}–${b.band+9} ms went from ${repeat[0].toFixed(2)}${unit} to ${repeat[1].toFixed(2)}${unit}. Aim to bring it below ${repeat[1].toFixed(2)}${unit}.</p>` : ''}
      ${b.metric ? `<small>${b.support} ${b.support === 1 ? 'difficulty showed' : 'difficulties showed'} this pattern · <a href="#play/${b.source}/review/${b.evidence.start}/${b.metric}">Review source at ${clock(b.evidence.start)} ↗</a></small>` : ''}
      ${drillFeedback(b.result)}
    </div>
    <div class="taskTools"><button data-copy="${i}"><svg aria-hidden="true"><use href="#copy"/></svg>Copy search</button>
    <small role="status"></small>
    ${started ? `<label><input type="checkbox" data-mark="${i}" ${b.done?'checked':''} ${verified?'disabled':''}> ${verified?'Replay verified':'Done'}</label>` : ''}
    ${b.played ? `<small>${b.played} complete today</small>` : ''}</div>
  </li>`
}

export async function dailyPanel(main,current,plays,{api,title,subtitle,date,playerScope,valid}) {
  let sequence = 0
  async function render(minutes,body) {
    const n = ++sequence
    const data = await api(`daily/${current.id}/${minutes}`,body && new Blob([JSON.stringify(body)]))
    if (!valid() || n !== sequence) return
    const {day,blocks,started} = data
    const completed = blocks.filter(b=>b.done).length
    const rest = data.minutes - blocks.reduce((sum,b)=>sum+b.minutes,0)
    main.innerHTML = `<div class="heading profileHeading">
      <div><h1>Daily routine</h1><p>${dayText(day)} · Local time</p></div>
      <div class="scope dayScope"><select aria-label="Player and mods"></select>
      <label>Session <select id="budget" ${started?'disabled':''}>${[15,30,45].map(m=>`<option value="${m}" ${m===data.minutes?'selected':''}>${m} min</option>`).join('')}</select></label></div></div>
      <p role="alert" id="routineError"></p>
      ${blocks.length ? `<section class="panel dayPlan">
        <div class="sessionTop"><div><h2>${data.minutes} min · ${blocks.length} ${blocks.length===1?'block':'blocks'}</h2>
          <p>${started ? `${completed} of ${blocks.length} complete · Today’s maps are saved` : 'Choose a session length, then start to save today’s maps.'}</p>
        </div>${started ? `<progress aria-label="Routine completion" value="${completed}" max="${blocks.length}"></progress>` : '<button id="beginDay" class="primary">Start routine</button>'}</div>
        <div class="sessionTrack" aria-hidden="true">${blocks.map((b,i)=>`<span class="${b.done?'done':b.kind}">${i+1} · ${kinds[b.kind]} <b>${b.minutes}m</b></span>`).join('')}
        ${rest ? `<span class="rest">Review <b>${rest}m</b></span>` : ''}</div>
        <ol>${blocks.map((b,i)=>block(b,i,started,title,subtitle)).join('')}</ol>
        <p>${rest ? `Allow ${rest} min for breaks and replay review. ` : ''}Times estimate full runs to the final object plus restart time. Paste a copied search in song select. After playing, close osu! and sync through Import files.</p>
        <p>Use ${current.mods} for this routine. Run lengths include speed mods. Section times and tap intervals follow the map clock. Complete runs today with this revision and mods count automatically after sync. Manual checkmarks record practice only.</p>
        <a class="action" href="#training/${current.id}">Browse practice maps ↗</a>
      </section>` : `<section class="panel"><h2>Build your baseline</h2><p>Import complete plays and their exact maps. Choose a longer session if a full run won’t fit.</p>
        <a class="action" href="#training/${current.id}">Check practice targets and scan Songs ↗</a></section>`}
      ${progressPanel(data,title,date)}`
    main.querySelectorAll('.sessionTrack span').forEach((part,i) => {
      part.style.flex = String(blocks[i]?.minutes ?? rest)
    })
    playerScope(main,current,plays,'daily')
    async function update(m,change,focus) {
      const error = main.querySelector('#routineError')
      for (const control of main.querySelectorAll('#budget,#beginDay,[data-mark]')) control.disabled=true
      try {
        await render(m,change)
        if (valid()) main.querySelector(focus)?.focus({preventScroll:true})
      } catch (e) {
        error.textContent = e.message + ' Reload this page to retry.'
      }
    }
    main.querySelector('#budget').onchange = e => update(+e.target.value,undefined,'#budget')
    const start = main.querySelector('#beginDay')
    if (start) start.onclick = () => update(data.minutes,{day,action:'start'},'[data-mark]')
    for (const input of main.querySelectorAll('[data-mark]')) {
      input.onchange = () => update(data.minutes,{day,action:'check',index:+input.dataset.mark,done:input.checked},`[data-mark="${input.dataset.mark}"]`)
    }
    for (const b of main.querySelectorAll('[data-copy]')) {
      b.onclick = async () => { b.nextElementSibling.textContent = await copySearch(blocks[b.dataset.copy].map,navigator.clipboard) }
    }
  }
  await render(30)
}
