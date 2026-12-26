// Play only the local files linked to this map. All times outside Web Audio are ms.
export function mapTime(offset, start, now, rate) {
  return offset + Math.max(0, now - start) * 1000 * rate
}

export function pressCues({ frames, objects, map, scene }) {
  const cues = []
  const radius = 54.4 - 4.48 * (map?.cs ?? 5)
  const window = Math.floor(200 - 10 * (map?.od ?? 5)) - 0.5
  let previous = 0, first = 0
  for (const [time, x, y, mask] of frames) {
    const down = mask & 3 & ~previous
    previous = mask
    if (!down) continue
    let layers = [0]
    if (scene?.voices) {
      // This is a sound cue, independent of the statistical matching algorithm.
      while (first < objects.length && objects[first][0] < time - window) first++
      let best = Infinity
      for (let i = first; i < Math.min(first + 32, objects.length); i++) {
        const [t, cx, cy, kind] = objects[i]
        if (t > time + window) break
        const shift = -(scene.stacks?.[i] ?? 0) * radius / 10
        if (kind !== 8 && Math.abs(time - t) < best && Math.hypot(x - cx - shift, y - cy - shift) <= radius) {
          best = Math.abs(time - t)
          layers = scene.voices[i]
        }
      }
    }
    cues.push({ time, layers })
  }
  return cues
}

export function soundtrack(play, skin) {
  if (skin) {
    play = { ...play, hit: true, scene: { ...play.scene, source: 'Selected skin',
      voices: skin.voices, sampleCount: skin.names.length } }
  }
  const status = document.querySelector('#audioStatus')
  const source = play.hit ? play.scene.source + ' hitsounds' : 'no hit sample'
  status.textContent = play.song ? 'Local song · ' + source :
    play.hit ? source + ' · no song' : play.map ? 'Select the original .osu to link audio' : 'Add a beatmap for audio'
  const cues = pressCues(play)
  const extras = []
  const sources = new Set()
  const abort = new AbortController()
  let ctx, loading, start, offset, rate, next
  const tracks = ['song', 'hit'].map((kind, i) => {
    const input = document.getElementById(kind)
    const output = document.getElementById(kind + 'Level')
    const track = { kind, input, gain: null, buffer: null }
    input.disabled = !play[kind]
    const key = 'osulens.volume.' + kind
    input.value = localStorage.getItem(key) ?? (i ? 20 : 25)
    function update() {
      output.value = input.disabled ? 'Off' : input.value + '%'
      if (track.gain) track.gain.gain.value = input.valueAsNumber / 100
    }
    input.oninput = () => {
      update()
      localStorage.setItem(key, input.value)
    }
    update()
    return track
  })
  const [music, hit] = tracks

  async function decode(name) {
    const path = skin && name !== 'song' ?
      `/api/skins/${skin.id}/${skin.names[Number(name.split('/')[1] ?? 0)]}` :
      `/api/plays/${play.id}/${name}`
    const response = await fetch(path, {
      headers: { 'X-OsuLens': '1' }, signal: abort.signal
    })
    if (!response.ok) throw new Error('Missing local audio')
    const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
    if (name !== 'song' && buffer.duration > 5) throw new Error('Invalid hit sample')
    return buffer
  }

  async function load(track) {
    if (!play[track.kind]) return
    const buffer = await decode(track.kind)
    track.gain = ctx.createGain()
    track.gain.connect(ctx.destination)
    track.gain.gain.value = track.input.valueAsNumber / 100
    track.buffer = buffer
    if (track === hit) {
      extras.push(track)
      for (let i = 1; i < play.scene.sampleCount; i++) {
        if (abort.signal.aborted) return
        const layer = await decode('hit/' + i).catch(() => null)
        extras.push(layer ? { buffer: layer, gain: track.gain } : null)
      }
    }
  }

  async function prepare() {
    if (!play.song && !play.hit) return
    try {
      ctx ??= new AudioContext({ latencyHint: 'interactive' })
      await ctx.resume()
      if (abort.signal.aborted) return
      status.textContent = 'Loading local audio…'
      loading ??= Promise.allSettled(tracks.map(load))
      await loading
      if (abort.signal.aborted) return
      const song = music.buffer ? 'Local song' : play.song ? 'Song unavailable · try relinking' : 'No song'
      status.textContent = song + ' · ' + (hit.buffer ? source + (extras.includes(null) ? ' (partial)' : '') : 'no hit sample')
    } catch {
      if (!abort.signal.aborted) status.textContent = 'Audio unavailable · silent playback'
    }
  }

  function playBuffer(track, when, position, speed) {
    const source = ctx.createBufferSource()
    source.buffer = track.buffer
    source.playbackRate.value = speed
    source.connect(track.gain)
    source.onended = () => sources.delete(source)
    sources.add(source)
    source.start(when, position)
  }

  // Keep the time origin fixed throughout playback, even during device suspension.
  const clock = () => ctx && (music.buffer || hit.buffer) ? ctx.currentTime : performance.now() / 1000
  function begin(position, speed) {
    offset = position
    rate = speed
    start = clock()
    if (music.buffer && offset / 1000 < music.buffer.duration) {
      playBuffer(music, start, offset / 1000, rate)
    }
    next = cues.findIndex(cue => cue.time >= offset)
    if (next < 0) next = cues.length
    time()
  }
  function time() {
    const now = clock()
    const position = mapTime(offset, start, now, rate)
    // Schedule just ahead of rendering so jitter in animation frames doesn't shift taps.
    if (hit.buffer) {
      while (next < cues.length && cues[next].time <= position + 120 * rate) {
        const cue = cues[next++]
        const when = start + (cue.time - offset) / (1000 * rate)
        if (when < now - 0.02 || sources.size >= 64) continue
        for (const id of cue.layers) {
          if (extras[id]) playBuffer(extras[id], when, 0, 1)
        }
      }
    }
    return position
  }
  function stop() {
    for (const source of sources) source.stop()
    sources.clear()
  }
  function destroy() {
    stop()
    abort.abort()
    ctx?.close()
  }
  return { prepare, begin, time, stop, destroy }
}
