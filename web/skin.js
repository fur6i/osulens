// Layer assignments for this viewing session only. The original links stay intact.
export function skinAudio(scene, skin) {
  const names = skin.sounds.filter(name => name.endsWith('hitnormal'))
  if (!names.length) return null
  names.push(...skin.sounds.filter(name => !names.includes(name)))
  const voices = scene?.banks?.map(bank => {
    const [base, ...extra] = bank.map(name => names.indexOf(name))
    const layers = extra.filter(i => i >= 0)
    if (!layers.length || skin.layeredhitsounds) layers.unshift(Math.max(0, base))
    return layers
  })
  return { names, voices, id: skin.id }
}

const headers = { 'X-OsuLens': '1' }
async function request(path = '', init = {}) {
  const response = await fetch('/api/skins' + path, { headers, ...init })
  if (!response.ok) throw new Error(await response.json())
  return response
}

function dispose(skin) {
  for (const sprite of Object.values(skin?.sprites ?? {})) sprite.bitmap.close()
}

async function load(id, signal) {
  const skin = await (await request('/' + id, { signal })).json()
  skin.id = id
  skin.sprites = {}
  const entries = Object.entries(skin.images)
  const pending = entries.slice()
  async function worker() {
    while (!signal.aborted && pending.length) {
      const [key, scale] = pending.pop()
      try {
        const response = await request('/' + id + '/' + key, { signal })
        const bitmap = await createImageBitmap(await response.blob())
        skin.sprites[key] = { bitmap, width: bitmap.width / scale, height: bitmap.height / scale }
      } catch {
        // Missing or damaged assets fall back individually to osu!lens artwork.
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker))
  if (signal.aborted) {
    dispose(skin)
    return null
  }
  if (!Object.keys(skin.sprites).length) throw new Error('Artwork unavailable. Choose the folder again.')
  skin.ballFrames = 0
  while (skin.sprites['sliderb' + skin.ballFrames]) skin.ballFrames++
  return skin
}

export function skinPicker(play, pause, apply) {
  const $ = id => document.getElementById(id)
  const select = $('skin'), choose = $('chooseSkin'), status = $('skinStatus')
  const samples = $('skinSamples'), trail = $('trail'), size = $('cursorSize')
  const key = 'osulens.skin'
  let controller, current, closed = false
  let selected = 'osulens'

  function update() {
    const audio = current && skinAudio(play.scene, current)
    samples.parentElement.hidden = !audio
    const analysis = selected === 'analysis'
    $('cursorLabel').hidden = analysis
    $('path').classList.toggle('gameplay', !analysis)
    $('pathLegend').hidden = !analysis && !Number(trail.value)
    if ($('objectLegend')) $('objectLegend').hidden = !analysis
    apply(analysis ? null : current ?? { sprites: {}, colors: [] }, samples.checked ? audio : null)
  }

  async function selectSkin(value) {
    pause()
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    status.textContent = 'Loading skin…'
    try {
      const skin = /^\d+$/.test(value) ? await load(value, signal) : null
      if (closed || signal.aborted) return
      dispose(current)
      current = skin
      selected = select.value = value
      localStorage.setItem(key, value)
      trail.value = value === 'analysis' ? '1200' : localStorage.getItem('osulens.trail') ?? '0'
      const soundKey = 'osulens.skinSamples.' + (play.scene?.source ?? 'none')
      samples.checked = (localStorage.getItem(soundKey) ?? String(play.scene?.source !== 'Beatmap')) === 'true'
      samples.onchange = () => {
        localStorage.setItem(soundKey, String(samples.checked))
        pause()
        update()
      }
      status.textContent = skin && Object.keys(skin.images).length !== Object.keys(skin.sprites).length ?
        'Some images are unavailable. Using osu!lens artwork where needed.' : ''
      update()
    } catch (error) {
      if (closed || signal.aborted) return
      select.value = selected
      status.textContent = error.message
    }
  }
  async function refresh(id) {
    const list = await (await request()).json()
    if (closed) return
    select.length = 2
    for (const skin of list) select.add(new Option(skin.name, String(skin.id)))
    select.value = selected
    if (id && [...select.options].some(option => option.value === id)) await selectSkin(id)
  }
  choose.onclick = async () => {
    pause()
    choose.disabled = select.disabled = true
    status.textContent = 'Choose a skin folder in the Windows picker…'
    try {
      const id = await (await request('', { method: 'POST', body: new Blob([]) })).json()
      if (closed) return
      status.textContent = ''
      if (id) await refresh(String(id))
    } catch (error) {
      status.textContent = error.message
    } finally {
      choose.disabled = select.disabled = false
    }
  }
  select.onchange = () => selectSkin(select.value)
  size.value = localStorage.getItem('osulens.cursorSize') ?? '1'
  trail.value = localStorage.getItem('osulens.trail') ?? '0'
  trail.addEventListener('change', () => {
    if (selected !== 'analysis') localStorage.setItem('osulens.trail', trail.value)
    $('pathLegend').hidden = !Number(trail.value)
  })
  size.addEventListener('change', () => localStorage.setItem('osulens.cursorSize', size.value))
  refresh(localStorage.getItem(key)).catch(error => { status.textContent = error.message })
  return () => {
    closed = true
    controller?.abort()
    dispose(current)
  }
}
