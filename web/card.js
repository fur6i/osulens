import { colors, cover, drawCard } from './art.js'
import { clock } from './charts.js'

const descriptions = {
  aim: ['Jump aim','At least 30 jumps of two or more circle diameters within 300 ms, making up at least 25% of consecutive circle pairs.'],
  streams: ['Streams','At least 16 consecutive matched taps in a steady run. A break in a long stream does not turn it into a burst.'],
  bursts: ['Bursts','A complete steady run of 5–15 matched taps. Each tap must be close to the previous circle.'],
  tech: ['Tech','A proxy for technical aim. At least 8 turns of 90° or more with a rhythm change of at least 1.3×, comprising at least 5% of circle pairs. Both steps must span 0.75 diameters or more within 300 ms. Slider control is outside this estimate.']
}

function metrics(stats) {
  return Object.entries(descriptions).map(([key,[title,description]]) => {
    const skill = stats.skills[key]
    const stars = key === 'aim' || key === 'tech'
    const unit = skill.value == null ? '' : stars ? '★' : ' BPM'
    const number = skill.value == null ? '—' : skill.value.toFixed(stars ? 2 : 0)
    return {key,title,description,stars,number,unit,...skill}
  })
}

export function bio(name,stats) {
  const values = metrics(stats).filter(r => r.unit).map(r => r.title+' '+r.number+r.unit)
  return [name+' · osu!standard · '+(stats.mods ?? 'All mods'),values.join('  /  '),
    'osu!lens · Replay estimates'].filter(Boolean).join('\n')
}

// Inspect the bounded file header before passing any image to the browser decoder.
export function artworkSize(bytes) {
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  let w,h
  if (bytes.length >= 24 && data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a &&
      data.getUint32(8) === 13 && data.getUint32(12) === 0x49484452) {
    w = data.getUint32(16)
    h = data.getUint32(20)
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let i=2
    while (i+4 <= bytes.length && bytes[i]===255) {
      if (bytes[i+1]===255) { i++; continue }
      const length = data.getUint16(i+2)
      if (length < 2 || i+2+length > bytes.length) break
      if ([192,193,194].includes(bytes[i+1]) && length>=11) {
        h = data.getUint16(i+5)
        w = data.getUint16(i+7)
        break
      }
      if ([217,218].includes(bytes[i+1])) break
      i += 2+length
    }
  }
  if (!w || !h) throw Error('Choose a valid PNG or JPEG.')
  if (w*h > 20000000 || Math.max(w,h)>8192) throw Error('Use an image up to 20 megapixels and 8,192 px per side.')
  return [w,h]
}

function encode(canvas) {
  return new Promise((resolve,reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(Error('Could not create the PNG.')), 'image/png'))
}

async function artwork(file,kind) {
  if (file.size > 8*1024*1024) throw Error('Choose an image under 8 MiB.')
  artworkSize(new Uint8Array(await file.slice(0,262144).arrayBuffer()))
  const bitmap = await createImageBitmap(file)
  try {
    const out = document.createElement('canvas')
    out.width = kind === 'avatar' ? 480 : 1200
    out.height = kind === 'avatar' ? 480 : Math.max(306, Math.min(1200, Math.round(1200*bitmap.height/bitmap.width)))
    cover(out.getContext('2d'),bitmap,0,0,out.width,out.height)
    return await encode(out)
  } finally { bitmap.close() }
}

// Each browser profile must discard its own old data. Never clear the whole origin.
let cardDatabase = 'osu-lens-cards'
export function clearRetiredStorage(prefix, local, session, db) {
  if (typeof prefix !== 'string' || prefix === 'osulens' || !/^[a-z]{3,24}$/.test(prefix)) return
  session.removeItem(prefix + '.player')
  for (const key of Object.keys(local)) {
    if (!key.startsWith(prefix + '.')) continue
    const suffix = key.slice(prefix.length + 1)
    if (/^(skin|trail|cursorSize|volume\.(song|hit)|skinSamples\..+|practice\..+)$/.test(suffix)) {
      local.removeItem(key)
    }
  }
  cardDatabase = 'osulens.cards'
  if (local.getItem('osulens.cards.reset') !== '1') {
    const request = db.deleteDatabase('osu-lens-cards')
    request.onsuccess = () => local.setItem('osulens.cards.reset', '1')
  }
}

// Store only the resized pixels and presentation choices, keyed by local player.
function preferences(player, value) {
  return new Promise((resolve,reject) => {
    const name = localStorage.getItem('osulens.cards.reset') ? 'osulens.cards' : cardDatabase
    const open = indexedDB.open(name,1)
    open.onupgradeneeded = () => open.result.createObjectStore('players')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('players',value ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('players')
      const query = value ? store.put(value,player) : store.get(player)
      transaction.oncomplete = () => resolve(query.result)
      transaction.onabort = () => reject(transaction.error)
      db.close()
    }
  })
}

function evidence(stats,rows,plays,title) {
  const lookup = new Map(plays.map(p => [p.id,p]))
  const maps = new Map(stats.maps.map(m => [m.id,m]))
  const unrated = stats.maps.filter(m => !m.rated).length
  return `<section class="cardEvidence"><h2>Behind the numbers</h2>
    <p>Latest complete play per difficulty · ${maps.size} of up to ${stats.limit} recent maps · ${stats.mods ?? 'All mods'}</p>
    ${unrated ? `<p>${unrated} without a saved star rating. Refresh PP to include them in star estimates.</p>` : ''}
    ${rows.map(r => {
      const confidence = !r.count ? 'No qualifying maps' : `${r.count} ${r.count===1?'map':'maps'}${r.count < 3 ? ' · Limited evidence' : ''}`
      return `<details><summary><b>${r.title}</b><span>${confidence}</span><strong>${r.number}${r.unit}</strong></summary>
        <p>${r.description}</p>
        <p>${r.stars ? 'Median star rating of up to three highest qualifying maps. Each needs 95% score accuracy and at least 80% of these patterns matched inside the 100 window. Stars rate the whole map.' :
        'Peak sixteenth-note equivalent BPM at the original mod speed. Circle spacing up to 1.5 diameters, mapped gaps of 37.5–125 ms and up to 3 ms variation in map time. Both taps must fall inside the 100 window and each interval within 40% of its mapped length.'}</p>
        ${r.ids.map(id => {
          const hit = maps.get(id)[r.key], p = lookup.get(id)
          const result = r.stars ? `${hit.value.toFixed(2)}★ · ${hit.matched}/${hit.total} patterns` : `${hit.value} BPM · ${hit.notes} notes`
          return `<a href="#play/${id}/note/${hit.at}"><span>${title(p)} · ${p.mods}</span><span>${result} · ${clock(hit.at)} ↗</span></a>`
        }).join('')}</details>`
    }).join('')}</section>`
}

export async function profileCard(main, stats, plays, {api,icon,escape,title}) {
  const rows = metrics(stats)
  const fields = [['avatar','Profile picture'],['banner','Banner']]
  main.innerHTML = `<div class="cardPage">
    <div class="heading"><div><h1>Profile card</h1><p>${escape(stats.player)} · ${stats.maps.length} complete difficulties</p></div>
      <label>Replays <select id="cardMods" aria-label="Card replay mods"><option value="">All mods</option></select></label>
    </div>
    <div class="studio">
      <div class="cardPreview">
        <canvas id="playerCard" width="1200" height="780" role="img"></canvas>
        <div class="cardActions">
          <button class="primary" id="saveCard">${icon('saveIcon')}Save PNG</button>
          <button id="copyCard">${icon('copy')}Copy image</button>
          <button id="copyBio">Copy bio</button>
          <small>1,200 × 780 px</small>
        </div>
        <p id="exportStatus" role="status"></p>
        <textarea hidden id="bioFallback" aria-label="Bio text" readonly rows="4"></textarea>
      </div>
      <fieldset id="cardSettings" disabled><legend>Personalize</legend>
        <label>Display name<input id="displayName" autocomplete="off" maxlength="32"></label>
        <div class="palette" role="group" aria-label="Card color">${Object.keys(colors).map(color=>
          `<button data-tone="${color}" title="${color}" aria-label="${color}"></button>`).join('')}<span id="toneLabel"></span></div>
        ${fields.map(([id,text])=>`<div class="artField"><span>${text}</span>
          <button data-add="${id}" aria-label="Choose ${text.toLowerCase()}">Choose</button>
          <button data-remove="${id}" aria-label="Remove ${text.toLowerCase()}" hidden>${icon('close')}</button>
          <input type="file" id="${id}File" accept="image/png,image/jpeg" hidden></div>`).join('')}
        <label hidden>Banner position<input type="range" min="0" max="100" id="bannerFocus"></label>
        <small>PNG or JPEG up to 8 MiB. Changes stay on this device for this player.</small>
        <button id="resetCard">Reset design</button>
        <p role="status" id="cardStatus"></p>
      </fieldset>
    </div>
    ${stats.maps.length ? '' : '<p class="notice">Import complete replays with matching maps to fill in your skills.</p>'}
    ${evidence(stats,rows,plays,title)}</div>`
  const root = main.querySelector('.cardPage')
  const $ = sel => root.querySelector(sel)
  const mods = $('#cardMods')
  for (const [mod,id] of new Map(plays.map(p=>[p.mods,p.id]))) mods.add(new Option(mod,id,false,mod===stats.mods))
  mods.onchange = () => { location.hash = 'card'+(mods.value ? '/'+mods.value : '') }
  const canvas = $('#playerCard'), name = $('#displayName'), focus = $('#bannerFocus')
  const status = $('#cardStatus'), exported = $('#exportStatus')
  const settings = {name:stats.player,color:'Lagoon',focus:50}
  const images = {}
  const defaults = {...settings}
  const tones = root.querySelectorAll('[data-tone]')
  function paint() {
    drawCard(canvas,settings,images,stats,rows)
    canvas.setAttribute('aria-label',bio(settings.name,stats))
    exported.textContent = ''
    $('#bioFallback').hidden = true
    for (const b of tones) b.setAttribute('aria-pressed',String(b.dataset.tone===settings.color))
    $('#toneLabel').textContent = settings.color
    for (const [key] of fields) {
      $(`[data-remove="${key}"]`).hidden = !images[key]
      $(`[data-add="${key}"]`).textContent = images[key] ? 'Replace' : 'Choose'
    }
    focus.parentElement.hidden = !(images.banner?.height>306)
  }
  function sync() {
    name.value = settings.name
    focus.value = settings.focus
    paint()
  }
  function save() {
    paint()
    status.textContent = ''
    preferences(stats.player,{...settings}).catch(()=>{
      status.textContent = 'Local storage unavailable. Export before leaving.'
    })
  }
  for (const button of root.querySelectorAll('.cardActions button')) button.disabled = true
  try {
    const saved = await preferences(stats.player)
    if (saved && Object.hasOwn(colors,saved.color)) {
      Object.assign(settings,saved)
      for (const [key] of fields) if (saved[key]) images[key] = await createImageBitmap(saved[key])
    }
  } catch { status.textContent = 'Saved design unavailable. Using defaults.' }
  if (!root.isConnected) return
  sync()
  $('#cardSettings').disabled = false
  for (const button of root.querySelectorAll('.cardActions button')) button.disabled = false
  name.oninput = () => { settings.name = name.value.trim() || stats.player; save() }
  name.onblur = () => { name.value = settings.name }
  focus.oninput = () => { settings.focus = focus.valueAsNumber; paint() }
  focus.onchange = save
  for (const button of tones) button.onclick = () => { settings.color = button.dataset.tone; save() }
  function remove(key) {
    images[key]?.close()
    delete settings[key]
    delete images[key]
    if (key === 'banner') focus.value = settings.focus = 50
  }
  for (const [key] of fields) {
    const input = $('#'+key+'File')
    $(`[data-add="${key}"]`).onclick = () => input.click()
    $(`[data-remove="${key}"]`).onclick = () => { remove(key); save() }
    input.onchange = async () => {
      const file = input.files[0]
      if (!file) return
      input.value = ''
      $('#cardSettings').disabled = true
      try {
        const blob = await artwork(file,key)
        const image = await createImageBitmap(blob)
        if (!root.isConnected) { image.close(); return }
        remove(key)
        settings[key] = blob
        images[key] = image
        save()
      } catch (error) {
        status.textContent = error instanceof DOMException ? 'Could not open this image. Choose a valid PNG or JPEG.' : error.message
      } finally { $('#cardSettings').disabled = false }
    }
  }
  $('#resetCard').onclick = () => {
    for (const [key] of fields) remove(key)
    Object.assign(settings,defaults)
    sync()
    save()
  }
  $('#saveCard').onclick = async function () {
    this.disabled = true
    try {
      if (stats.desktop) {
        const pixels = canvas.getContext('2d').getImageData(0,0,1200,780).data
        const path = await api('card/export',new Blob([pixels]))
        exported.textContent = 'Saved to '+path
      } else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(await encode(canvas))
        a.download = 'osu-lens-card.png'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
        exported.textContent = 'Download requested · osu-lens-card.png'
      }
    } catch { exported.textContent = 'Could not save the PNG. Try copying the image.' }
    finally { this.disabled = false }
  }
  $('#copyCard').onclick = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png':encode(canvas)})])
      exported.textContent = 'Image copied'
    } catch { exported.textContent = 'Image copying is unavailable. Use Save PNG.' }
  }
  $('#copyBio').onclick = async () => {
    const text = bio(settings.name,stats)
    try {
      await navigator.clipboard.writeText(text)
      exported.textContent = 'Bio copied'
    } catch {
      const field = $('#bioFallback')
      field.value = text
      field.hidden = false
      field.select()
      exported.textContent = 'Press Ctrl+C to copy your bio.'
    }
  }
}
