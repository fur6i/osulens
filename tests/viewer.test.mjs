import test from 'node:test'
import assert from 'node:assert/strict'
import { noteSeries, noteAt, aimDistance } from '../web/lens.js'
import { distribution, binAt, binLabel, nearestSample, ppHistory } from '../web/charts.js'
import { after, cursorAt, inputKeys, sliderAt, visibleObjects, replayRate, hudAt, hudEvents, ppAt } from '../web/playback.js'
import { mapTime, pressCues, soundtrack } from '../web/sound.js'
import { skinAudio } from '../web/skin.js'
import { approach, digitLayout, visualHits, hiddenAlpha } from '../web/field.js'
import { patternRows, attemptTable } from '../web/diagnostics.js'
import { biasLabel, binRange, reviewRange, percent, sharedSection } from '../web/profile.js'
import { sectionTime, copySearch, paceRange, featuredPlans } from '../web/training.js'
import { playerPlays, deltaLabel, scoreOverview, scoreRows, launchPlayer } from '../web/daily.js'
import { drillFeedback } from '../web/daily.js'
import { bio, artworkSize, clearRetiredStorage } from '../web/card.js'
import { clickTrack, clicksAt } from '../web/playback.js'

const tapFrames = changes => changes.map(([time,mask]) => [time,0,0,mask])

test('browser cleanup removes only retired app preferences and card data', () => {
  const removed = []
  const local = {
    'former.skin': '1', 'former.practice.42': '1', 'former.other': '2', 'osulens.skin': '3',
    removeItem(key) { delete this[key] },
    getItem(key) { return this[key] },
    setItem(key, value) { this[key] = value }
  }
  const session = { removeItem: key => removed.push(key) }
  const request = {}
  const db = { deleteDatabase(key) { removed.push(key); return request } }
  for (const prefix of [null, 'osulens', 'bad.key', 'former']) {
    clearRetiredStorage(prefix, local, session, db)
  }
  assert.deepEqual(removed, ['former.player', 'osu-lens-cards'])
  request.onsuccess()
  clearRetiredStorage('former', local, session, db)
  assert.deepEqual(removed, ['former.player', 'osu-lens-cards', 'former.player'])
  assert.equal(local['former.skin'], undefined)
  assert.equal(local['former.practice.42'], undefined)
  assert.equal(local['former.other'], '2')
  assert.equal(local['osulens.skin'], '3')
})

test('click lanes show overlapping holds, releases, rewinds and no paired mouse duplicates', () => {
  const track = clickTrack(tapFrames([[0,0],[10,5],[45,15],[60,10],[70,0],[90,1],[95,0]]),1)
  assert.deepEqual(clicksAt(track,50).keys.K1,{held:true,ms:40,partial:false})
  assert.deepEqual(clicksAt(track,50).keys.K2,{held:true,ms:5,partial:false})
  assert.deepEqual(clicksAt(track,60).keys.K1,{held:false,ms:50,partial:false})
  assert.equal(clicksAt(track,95).keys.M1.ms,5)
  assert.equal(clicksAt(track,95).taps,3)
  assert.equal(clicksAt(track,30).keys.K2,undefined)
  assert.equal(clicksAt(track,30).keys.M1,undefined)
  assert.equal(clicksAt(track,30).taps,1)
})

test('tap BPM uses distinct press times and the original mod speed, then clears on rest', () => {
  const frames = tapFrames([[0,0],[10,15],[60,0],[110,5],[160,0],[210,10],[285,0],
    [385,0],[485,0],[585,0],[685,0],[785,0],[885,0],[985,0],[1085,0],[1185,0],[1285,0],[1385,0],[1485,0],[1585,0],[1685,0],[1785,0]])
  const dt = clickTrack(frames,1.5)
  assert.equal(clicksAt(dt,110).bpm,null)
  assert.equal(clicksAt(dt,220).bpm,225)
  assert.equal(clicksAt(dt,220).taps,4)
  assert.equal(clicksAt(dt,285).keys.K2.ms,50)
  assert.equal(clicksAt(clickTrack(frames,.75),285).keys.K2.ms,100)
  assert.equal(clicksAt(dt,685).bpm,null)
  assert.equal(clicksAt(dt,1785).taps,0)
  assert.equal(clicksAt(dt,1785).keys.K2,undefined)
})

test('replay gaps split holds and do not invent clicks or exact release lengths', () => {
  const track = clickTrack(tapFrames([[0,0],[10,5],[40,5],[400,5],[440,0],[460,1],[470,1]]),1)
  assert.equal(clicksAt(track,50).keys.K1.held,false)
  assert.equal(clicksAt(track,50).keys.K1.partial,true)
  assert.equal(clicksAt(track,440).taps,1)
  assert.deepEqual(clicksAt(track,440).keys.K1,{held:false,ms:40,partial:true})
  assert.deepEqual(clicksAt(track,470).keys.M1,{held:true,ms:10,partial:true})
})

test('same-ms releases and changes of input source do not create an infinite tempo', () => {
  const track = clickTrack(tapFrames([[0,0],[10,5],[10,0],[10,5],[15,1],[30,0]]),1)
  assert.equal(clicksAt(track,10).keys.K1.held,true)
  assert.equal(clicksAt(track,30).taps,2)
  assert.equal(clicksAt(track,30).bpm,null)
  assert.equal(clicksAt(track,30).keys.M1.partial,true)
})

test('public card text includes only supported skills and the selected display name', () => {
  const skills = {aim:{value:7.1234}, streams:{value:200}, bursts:{value:null}, tech:{value:null}}
  const text = bio('Name', {player:'Private',skills,mods:'HD',maps:[{id:12}]})
  assert.match(text,/Name.*HD/)
  assert.match(text,/7\.12★/)
  assert.match(text,/200 BPM/)
  assert.doesNotMatch(text,/Private|Bursts|Tech|undefined|null/)
})

test('artwork dimensions are checked before decoding and unsupported content is refused', () => {
  assert.throws(() => artworkSize(new Uint8Array(8)))
  const png = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,4,0,0,0,2,0])
  assert.deepEqual(artworkSize(png),[1024,512])
  png[16] = 128
  assert.throws(() => artworkSize(png))
  const jpg = new Uint8Array([255,216,255,224,0,4,0,0,255,192,0,11,8,2,0,4,0,1,1,17,0])
  assert.deepEqual(artworkSize(jpg),[1024,512])
  jpg[5] = 0
  assert.throws(() => artworkSize(jpg))
})

test('hit distance uses both axes and the outer quarter matches the profile', () => {
  assert.deepEqual(aimDistance(.3,-.4), {percent:50, outer:false})
  assert.deepEqual(aimDistance(-.75,0), {percent:75, outer:true})
  assert.deepEqual(aimDistance(0,0), {percent:0, outer:false})
})

test('aim display follows presses, timeouts and seeks within the recorded prefix', () => {
  const notes = noteSeries({
    counts: [3,0,0,1], frames: [[0], [1500]],
    objects: [[200,0,0,1],[202,0,0,2],[500,0,0,1],[800,0,0,8],[900,0,0,1]],
    analysis: {judgements: {positions: [[194,0,.2,-.4,'K2'],[194,1,.1,.2,null]],
      events: [[194,0,300,-6],[610,2,0,null]]}}
  })
  assert.equal(notes.length,4)
  assert.equal(noteAt(notes,193),-1)
  assert.equal(noteAt(notes,194),1)
  assert.equal(notes[1].error,-8)
  assert.equal(notes[1].grade,undefined)
  assert.equal(notes[0].x,.2)
  assert.equal(notes[0].grade,300)
  assert.equal(noteAt(notes,1500),3)
  assert.equal(noteAt(notes,610),2)
  assert.equal(notes[2].x,undefined)
  assert.equal(notes[2].grade,0)
  assert.equal(noteAt(notes,609),1)
})

test('library chart picks the closest tap and history uses only full estimates in play order', () => {
  const samples = [[20,-1],[40,4],[100,-2]]
  assert.equal(nearestSample(samples,0),0)
  assert.equal(nearestSample(samples,31),1)
  assert.equal(nearestSample(samples,400),2)
  assert.equal(nearestSample([],40),-1)
  const plays = [{pp:0},{pp:null,partial_pp:250},{pp:160},{pp:110}]
  assert.deepEqual(ppHistory(plays),[110,160,0])
  assert.equal(plays[0].pp,0)
})

test('a practice review uses comparable outcomes and never invents missing PP', () => {
  const latest = {id:5,accuracy:97,misses:2,pp:198}
  assert.equal(drillFeedback(null),'')
  const initial = drillFeedback({latest,previous:null})
  assert.match(initial,/baseline/i)
  const before = {id:4,accuracy:96,misses:5,pp:150}
  const feedback = drillFeedback({latest,previous:before,same_day:false})
  assert.match(feedback,/\+48\.0 pp/)
  assert.match(feedback,/5 → 2/)
  assert.match(feedback,/#play\/5/)
  assert.doesNotMatch(drillFeedback({latest:{...latest,pp:null},previous:before}),/null|NaN|198\.0 pp/)
})

test('startup uses a known player or the sole profile, never a guessed shared profile', () => {
  const rows = [{player:'one'},{player:'one'},{player:'two'}]
  assert.equal(launchPlayer(rows,null),'')
  assert.equal(launchPlayer(rows,'two'),'two')
  assert.equal(launchPlayer(rows.slice(0,2),null),'one')
  assert.equal(launchPlayer([],'old'),'')
})

test('PP sorting and summary separate partial, unavailable and zero PP', () => {
  const rows = [{pp:null,partial_pp:401},{pp:0},{pp:null},{pp:115},{pp:84}]
  assert.deepEqual(scoreOverview(rows),{complete:3,partial:1,unavailable:1,best:rows[3]})
  assert.deepEqual(scoreRows(rows,'pp').map(p=>p.pp),[115,84,0,null,null])
  assert.equal(scoreRows(rows,'recent')[0].partial_pp,401)
  assert.deepEqual(scoreRows(rows,'other'),[rows[0],rows[2]])
})
import { visibleLabels, chartScale, closestPoint, drawLabels } from '../web/judgements.js'

test('hidden fades finish before the circle and speed controls scale the mod clock once', () => {
  assert.equal(hiddenAlpha(600,600),0)
  assert.equal(hiddenAlpha(360,600),1)
  assert.equal(hiddenAlpha(150,600),0)
  assert.equal(replayRate({rate:1.5},.5),.75)
  assert.equal(replayRate({rate:.75},2),1.5)
})

test('PP follows judged map time through seeks and never displays the final result early', () => {
  const points = [[1000,12.4],[2000,44],[2000,39.6],[3000,71.2]]
  assert.equal(ppAt(points,0),0)
  assert.equal(ppAt(points,1000),12.4)
  assert.equal(ppAt(points,3900),71.2)
  assert.equal(ppAt(points,2000),39.6)
  assert.equal(ppAt(points,1500),12.4)
  assert.equal(ppAt([],0),null)
  assert.equal(ppAt(undefined,3000),null)
})

test('HUD follows recorded life samples and estimated circle streak through seeks', () => {
  const rows = [[100,0,300,1],[140,1,100,30],[350,2,0,null],[490,3,50,70]]
  const events = hudEvents(rows)
  const health = [[50,1],[200,.5],[470,.8]]
  assert.deepEqual(hudAt(events,health,350),{life:.5,streak:0})
  assert.deepEqual(hudAt(events,health,500),{life:.8,streak:1})
  assert.deepEqual(hudAt(events,health,140),{life:1,streak:2})
  assert.deepEqual(hudAt(events,health,0),{life:null,streak:0})
})

test('judgement labels follow replay time on seeks, omit 300s and expire', () => {
  const rows = [[100,0,100,-30],[200,1,300,0],[300,2,50,70],[400,3,0,null]]
  assert.deepEqual(visibleLabels(rows, 400), [rows[0],rows[2],rows[3]])
  assert.deepEqual(visibleLabels(rows, 1100), [])
  assert.deepEqual(visibleLabels(rows, 100), [rows[0]])
  assert.deepEqual(visibleLabels(rows, 99), [])
})

test('stacked results are readable and circles fade at their estimated judgement', () => {
  const events = [[830,0,100,30],[1010,1,0,null]]
  const play = {objects:[[800,100,100,1],[900,100,100,1]], map:{cs:4}, scene:{stacks:[1,0]},
    analysis:{samples:[],judgements:{events}}}
  const labels = []
  const c = {save(){}, restore(){}, strokeText(){}, fillText(...args){labels.push(args)}}
  drawLabels(c,play,1010,1)
  assert.equal(labels.length,2)
  assert.ok(Math.abs(labels[0][2] - labels[1][2]) >= 25)
  assert.deepEqual(visualHits(play), [830,1010])
})

test('timeline uses symmetric OD bands, separate miss lane and nearest point in current filter', () => {
  const scale = chartScale(640, 250, 1000, 109.5)
  const rows = [[500,0,100,-30],[501,1,50,70],[501,2,0,null]]
  assert.equal(scale.y(-30)+scale.y(30),2*scale.y(0))
  assert.ok(scale.y(null) > scale.y(109.5))
  assert.equal(closestPoint(rows,scale,scale.x(500),scale.y(null)),rows[2])
  assert.equal(closestPoint(rows.slice(0,2),scale,scale.x(500),scale.y(null)),null)
  assert.equal(closestPoint(rows,scale,scale.x(502),scale.y(-31)),rows[0])
})

test('local players opt in to a library and the direction of progress depends on the metric', () => {
  const plays = [{player:'one',mods:'NM'},{player:'two',mods:'NM'},{player:'one',mods:'HD'}]
  assert.deepEqual(playerPlays(plays,null),[])
  assert.deepEqual(playerPlays(plays,'one'),[plays[0],plays[2]])
  assert.equal(deltaLabel(-1.5,'aim').direction,'better')
  assert.equal(deltaLabel(-1.5,'accuracy').direction,'worse')
  assert.equal(deltaLabel(.003,'gap').direction,'steady')
})

test('focus shortcuts show distinct patterns across repeated maps', () => {
  const first = {target:{spacing:'wide',gap:140}}
  const other = {target:{spacing:'close',gap:80}}
  assert.deepEqual(featuredPlans([first,first,other,first]),[0,2])
  assert.deepEqual(featuredPlans([first]),[0])
})

test('practice timestamps stop at the last object and pace refers to tap intervals', () => {
  assert.equal(sectionTime({start:30000,end:44437}), '0:30–0:40')
  assert.equal(sectionTime({start:170000,end:176500}), '2:50–2:56')
  assert.equal(paceRange(80, 'slower'), '90–99 ms')
  assert.equal(paceRange(80, 'faster'), '70–79 ms')
  assert.equal(paceRange(120, 'same'), '120–129 ms')
})

test('copying a practice search handles denied clipboard access', async () => {
  let text
  const song = {title: 'Song', difficulty: 'Extra'}
  assert.equal(await copySearch(song, {writeText: value => { text = value }}), 'Copied')
  assert.equal(text, 'Song Extra')
  assert.equal(await copySearch(song, {}), 'Search for Song Extra')
})

test('a joint practice example requires the same pattern and time in one play', () => {
  const aim = {metric:'aim',spacing:'close',gap:80,examples:[{start:10000,value:52}]}
  const gap = {...aim,metric:'gap',examples:[{start:10000,value:12}]}
  assert.equal(sharedSection([{practice:[aim]}, {practice:[gap]}]), null)
  assert.equal(sharedSection([{practice:[aim,{...gap,gap:90}]}]), null)
  assert.equal(sharedSection([{practice:[aim,{...gap,examples:[{start:0}]}]}]), null)
  const match = sharedSection([{id:1,practice:[aim,gap]}])
  assert.equal(match.play.id,1)
  assert.equal(match.aim.value,52)
  assert.equal(match.rhythm.value,12)
})

test('profile labels distinguish direction, zero, overflow and missing evidence', () => {
  assert.equal(biasLabel(-2.01), '2.0 ms early')
  assert.equal(biasLabel(.02), '0.0 ms')
  assert.equal(biasLabel(6.41), '6.4 ms late')
  assert.equal(percent(0,0),'—')
  assert.equal(binRange(0),'43+ ms early')
  assert.equal(binRange(9),'−2 to +2 ms')
  assert.equal(binRange(10),'3–7 ms late')
  assert.equal(binRange(18),'43+ ms late')
})

test('review opens the correct map-time window and clamps the last section', () => {
  assert.deepEqual(reviewRange(120000,135000),[120000,130000])
  assert.deepEqual(reviewRange(120000,126010),[120000,126010])
  assert.equal(reviewRange(130000,126010),null)
  assert.equal(reviewRange(-10000,5000),null)
  assert.equal(reviewRange(1,5000),null)
})

test('diagnostic rows omit empty groups and retain the press for review', () => {
  const patterns = {spacing:{wide:{count:3},close:{count:8,examples:{aim:{at:200}}}}}
  const rows = patternRows(patterns,'spacing')
  assert.deepEqual(rows.map(([,stats]) => stats.count),[8,3])
  assert.equal(rows[0][1].examples.aim.at,200)
})

test('paired attempt summary includes both values and handles no intersection', () => {
  const row = {count:3,aim:33.7,interval:7,bias:-4}
  const first = {played:'first'}, second = {id:2,played:'second'}
  const html = attemptTable([row,{...row,aim:24.1,bias:3}],first,second,String)
  for (const text of ['33.7%', '24.1%', '-4.0 ms', '+3.0 ms', '#play/2']) assert.ok(html.includes(text))
  assert.match(attemptTable([null,null],first,second,String),/no eligible/)
})

test('skin samples follow bank choices without touching linked samples', () => {
  const scene = { banks: [['soft-hitnormal','soft-hitclap'], ['drum-hitnormal']], voices: [[1],[2]] }
  const skin = { sounds: ['soft-hitnormal','soft-hitclap'], layeredhitsounds: true }
  assert.deepEqual(skinAudio(scene, skin).voices, [[0,1],[0]])
  assert.deepEqual(skinAudio(scene, {...skin, layeredhitsounds:false}).voices, [[1],[0]])
  assert.deepEqual(scene.voices, [[1],[2]])
  assert.equal(skinAudio(scene, { sounds: [] }), null)
})

test('approach and observed hit fades run on map time, including after seek', () => {
  assert.equal(approach(600, 600).scale, 4)
  assert.equal(approach(0, 600).scale, 1)
  assert.equal(approach(600, 600).alpha, 0)
  assert.equal(approach(250, 600).alpha, 0.875)
  assert.equal(approach(200, 600).alpha, 1)
  const hits = visualHits({objects:[[500,0,0,1],[800,0,0,2]],analysis:{samples:[[500,32,1]]}})
  assert.deepEqual(hits, [532,800])
})

test('digits are horizontally centred using logical widths and signed overlap', () => {
  assert.deepEqual(digitLayout([24, 32], 4), [-14, 10])
  assert.deepEqual(digitLayout([24], -2), [0])
})

test('skin override schedules layers alongside the original song and honors volume', async t => {
  const requested = [], scheduled = [], controls = {}
  const previous = new Map()
  function set(key, value) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { value, configurable: true })
  }
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  set('document', {querySelector: () => ({}), getElementById: key => controls[key] ??= {
    valueAsNumber: key === 'song' ? 25 : 20
  }})
  set('localStorage', {getItem: () => null})
  set('fetch', async path => {
    requested.push(path)
    return {ok: true, arrayBuffer: async () => path}
  })
  set('AudioContext', class {
    currentTime = 0
    resume() {}
    close() {}
    decodeAudioData(path) { return {path, duration: 1} }
    createGain() { return {gain:{}, connect() {}} }
    createBufferSource() { return {
      playbackRate: {},
      connect(node) { this.node = node },
      start(when) { scheduled.push([this.buffer.path, when, this.node.gain.value]) },
      stop() {}
    } }
  })
  const play = {id: 5, song: true, scene:{banks:[['soft-hitnormal','soft-hitclap']]},
    objects:[[80,30,40,1]], frames:[[85,30,40,5]]}
  const audio = soundtrack(play, skinAudio(play.scene, {id:7, sounds:play.scene.banks[0], layeredhitsounds:true}))
  await audio.prepare()
  audio.begin(0, 1)
  assert.deepEqual(requested, ['/api/plays/5/song','/api/skins/7/soft-hitnormal','/api/skins/7/soft-hitclap'])
  assert.deepEqual(scheduled, [[requested[0],0,.25],[requested[1],.085,.2],[requested[2],.085,.2]])
  audio.destroy()
})

test('signed bins round down and preserve actual press timestamps', () => {
  const dist = distribution([[100, -5], [200, -4], [300, -1], [400, 0], [500, 3], [680, 92]])
  assert.deepEqual(dist.bins.get(-1), [{time:196, error:-4}, {time:299, error:-1}])
  assert.deepEqual(dist.bins.get(0), [{time:400, error:0}, {time:503, error:3}])
  assert.equal(binLabel(-1), '−4 to −1 ms')
  assert.equal(binAt(36 + 240, 536, dist.bound), 0)
  assert.equal(binAt(36 + 239, 536, dist.bound), -1)
  assert.equal(binAt(0, 536, dist.bound), null)
  assert.equal(binAt(516, 536, dist.bound), null)
  assert.equal(dist.bound, 24)
})

test('cursor interpolation respects exact key changes, seeks and recording gaps', () => {
  const frames = [[0, 1, 2, 0], [10, 5, 6, 5], [10, 7, 8, 10], [200, 8, 20, 0]]
  assert.equal(after(frames, -1), 0)
  assert.equal(after(frames, 10), 3)
  assert.equal(after(frames, 210), 4)
  assert.equal(cursorAt(frames, -1), null)
  assert.deepEqual(cursorAt(frames, 5), [3, 4, 0])
  assert.deepEqual(cursorAt(frames, 10), [7, 8, 10])
  assert.equal(cursorAt(frames, 120), null)
  assert.deepEqual(cursorAt(frames, 200), [8, 20, 0])
})

test('keyboard flags do not light mouse buttons twice', () => {
  assert.deepEqual(inputKeys(5), ['K1'])
  assert.deepEqual(inputKeys(10), ['K2'])
  assert.deepEqual(inputKeys(11), ['M1', 'K2'])
  assert.deepEqual(inputKeys(16), [])
  assert.deepEqual(inputKeys(31), ['K1', 'K2'])
})

test('repeat direction and constant-speed motion follow path distance', () => {
  const slider = { spans: 2, path: [[0, 0, 0], [20, 0, 20], [20, 80, 100]] }
  assert.deepEqual(sliderAt(slider, 0.25), [20, 30])
  assert.deepEqual(sliderAt(slider, 0.5), [20, 80])
  assert.deepEqual(sliderAt(slider, 0.75), [20, 30])
  assert.deepEqual(sliderAt(slider, 1), [0, 0])
})

test('long sliders and spinners survive seeks past the head', () => {
  const objects = [[0, 0, 0, 2], [3200, 256, 192, 8], [5800, 0, 0, 1]]
  const scene = { ends: [3000, 5700, 5800], preempt: 450 }
  assert.deepEqual(visibleObjects(objects, scene, 2600), [0])
  assert.deepEqual(visibleObjects(objects, scene, 5500), [2, 1])
  assert.deepEqual(visibleObjects(objects, scene, 6000), [])
})

test('song and replay share a clock with independent press edges', () => {
  assert.equal(mapTime(12000, 50, 50.25, 0.5), 12125)
  assert.equal(mapTime(200, 1, 2, 2), 2200)
  assert.deepEqual(pressCues({frames:[[0,0,0,0],[10,0,0,5],[20,0,0,5],[40,0,0,15],[50,0,0,16]]}).map(cue => cue.time), [10,40])
})

test('only nearby circle or slider presses use the linked sound layers', () => {
  const play = {
    objects: [[100,10,5,1], [800,15,30,2], [1500,256,192,8]],
    scene: {voices: [[1,2], [3], [4]]}, map: {cs:4, od:9},
    frames: [[90,10,6,5], [800,12,30,10], [820,300,200,5], [1500,256,192,10]]
  }
  assert.deepEqual(pressCues(play).map(cue => cue.layers), [[1,2], [3], [0], [0]])
})
