# osu!lens

A local replay library and post-play analyzer for osu!standard. The skill profile shows aim and tapping distributions. Practice focus connects replay loops and drills to similar patterns in your local Songs folder. All calculations run locally, without skill ratings or ML.

## Start on Windows 11

1. Use Python 3.13 with SQLite and LZMA support (tested with 3.13.14) and a recent Edge or Chrome. The viewer needs no frontend build. For PP on a fresh installation, run `python -m pip install --only-binary=:all: --no-deps --target local/pp rosu-pp-py==4.0.2` in the project directory once. The rest of the app works without it.
2. Double-click **Start osu!lens.cmd** or run `python app.py` from this folder. Leave the console open. If already running, go to [the library](http://127.0.0.1:8765/). For a port conflict use `python app.py --port 8766`.
3. Pick a local player or enter your exact osu! name. Sync or choose **Continue without syncing**. For individual files select **Import files → Choose files**. Multi-select .osr replays and .osu difficulties, or add them in separate batches. Duplicate replay bytes are skipped. A new play remains available without its beatmap.
4. For missing maps, choose **Match from folder** and select a beatmap folder. Only .osu files go to the local process. It saves exact matches and stops when every missing hash is found. Large Songs folders can take time to enumerate. Choosing the specific map folder is faster.
5. Open a row. Hover over the timing distribution to see counts and percentages. Click a bar or choose a range from the menu to highlight those presses on the timeline and pause at the first one. Use the arrows beneath the chart to visit each press and read its timestamp and signed error. Select **All bins** to clear the filter. Summary statistics always cover the full sample.
6. Stop the process with Ctrl+C in its console. The library survives restart.

### Desktop window

On Windows 11 x64, run `python desktop/build.py --shortcut` to build the local development window. This uses the installed .NET Framework compiler, a cached or digest-checked Microsoft WebView2 SDK from NuGet and the Windows WebView2 runtime. Open the **osu!lens** desktop shortcut or **Start osu!lens Desktop.cmd**. Closing the window stops its private server. The desktop and browser share the replay library. They remember skin and volume settings separately.

The left sidebar switches between Replays, Skill profile, Today, Training and the profile card. Import files and the local player selector sit at the bottom. On narrow screens the icons keep the same order.

### Private data

The source checkout starts empty. Keep the entire `local/` directory private. It can contain the shared SQLite library, file links, desktop browser data, card exports and local dependencies. Each browser profile also stores preferences and card artwork for the local site. Exports saved outside the app stay in the location you chose.

To erase a library, close both versions and remove `local/history.sqlite3` and its SQLite sidecar files. Remove `local/window-data/` to clear the desktop profile. Clear the local site's storage in each browser profile you used. This removes saved artwork and preferences. Close old tabs before reopening the site.

## Import local history after a session

Every launch or page reload opens **Sync your scores**. The tab remembers your player selection. Consent lasts for one scan. To scan, close osu!, choose a player and folder, confirm that osu! will stay closed until the scan finishes, then choose an action.

- **Sync replays and PP** checks Data\r for saved replays, matches maps and missing audio links in Songs and refreshes PP for the selected player.
- **Refresh PP from Songs only** checks .osu files for saved plays, including missing maps. This skips Data\r and audio.
- **Continue without syncing** opens the saved library and requires no confirmation. The player name in the header reopens the chooser. Profiles are local filters on shared data.

For a new player or a different installation, open **Import files → Import local history**. Choose **Add another player**, enter the exact replay name and choose the folder containing Data and Songs. Confirm the game is closed and select **Import new replays**. On a new installation use **Training → Scan Songs** to index practice candidates.

osu!lens checks the saved .osr files in `C:\osu!\Data\r` and finds missing exact difficulties under `C:\osu!\Songs`. It never needs a login. Import starts only on request, with no background watcher. **Stop after this file** or closing the dialog requests cancellation. Already saved files stay available. Run again to finish matching and pick up new attempts.

The replay list sorts by play date. Identical replay bytes are skipped. Alternate exports also count once when all stored score metadata and decoded frames match. Older duplicate copies stay stored. Missing or unsupported beatmap revisions remain visible as **Beatmap needed**.

## PP if ranked

The replay library, score panel, HUD and repeat-play history show estimated raw PP. **PP breakdown** lists star difficulty, maximum combo and aim, speed, accuracy and applicable Flashlight components. They combine nonlinearly. The local [rosu-pp-py calculator](https://pypi.org/project/rosu-pp-py/4.0.2/) uses stable scoring with the recorded mods, judgements, max combo and total score. PP does not depend on estimated circle positions.

Choose **Highest PP first** to sort full estimates or **Partial or unavailable** to investigate other scores. For early stops, partial PP estimates cover only the judged prefix using `passed_objects`. They are excluded from best scores and drill comparisons. A replay ending over one second after the next unjudged object fails this consistency check. Missing timing evidence, mismatched counts, impossible combos and unsupported calculations can leave PP unavailable.

The estimate assumes a ranked map, including for practice difficulties. Current ranking status, score submission, account weighting and actual PP awards are unknown offline. The calculator version may differ from the server. In **Today**, expand a repeated difficulty to compare estimates alongside accuracy. Aim and accuracy changes marked **pts** are percentage points.

The **Full combo** row shows hypothetical map PP for 95%, 97%, 98%, 99% and 100% accuracy with the replay mods, no misses and the map's maximum combo. Exact percentages may be unreachable on short maps. These scenarios can be calculated even when the recorded score is inconsistent. See the [open-source bindings](https://github.com/MaxOhn/rosu-pp-py), [rosu-pp](https://github.com/MaxOhn/rosu-pp) and osu!lens's `performance.py`.

Older imports may lack scoring fields and HP drain settings. Use **Refresh PP from Songs only** at startup or under **Import files** to backfill them or retry calculations. A refresh checks the original file against the replay checksum and retains earlier successful estimates if the file is absent or the calculation fails. You can also import the exact .osu again.

## Profile card

Choose **Profile card** in the sidebar. The default card combines all supported mods for the active player. Use **Replays** to limit it to a single mod set. The latest complete play of each difficulty counts once, up to 60 difficulties. Open a row under **Behind the numbers** to inspect qualifying replay moments. A dash means insufficient evidence. Fewer than three qualifying difficulties are marked as limited evidence.

- **Jump aim** uses maps with at least 30 wide jumps covering at least a quarter of consecutive circle pairs. Each jump spans at least two diameters in 300 ms or less.
- **Tech** estimates technical aim from rhythm changes and sharp turns. The pattern requires two steps of at least 0.75 diameters within 300 ms each, a turn of at least 90° and a ratio of at least 1.3 between intervals. A map needs eight such turns covering at least 5% of pairs. This rule misses other technical skills such as slider control.
- Both star estimates use the median of up to three highest qualifying whole-map star ratings from the saved mod-adjusted PP calculations. Require 95% score accuracy and 80% of qualifying patterns matched inside the 100 window or better. The values describe recent evidence. They cannot predict a pass on a particular map.
- **Streams** require 16 or more successive matched taps. **Bursts** require a complete run of 5–15. Detect runs on map objects before checking taps. Use circles at most 1.5 diameters apart with 37.5–125 ms intervals after mods and gaps within 3 ms of the initial gap in map time. Require consecutive reliable pairs, taps inside the 100 window and interval errors at most 40% of the mapped gap. Report the fastest equivalent sixteenth-note BPM from map intervals at the original mod speed, rounded to the nearest integer. Short runs are sensitive to timestamp rounding.

The display name, color and optional PNG or JPEG artwork are personal to each local player and browser profile. **Reset design** restores the illustrated banner and initial. **Save PNG** exports a 1,200 × 780 card through the browser download manager or to `local/exports` in the Windows app. **Copy image** and **Copy bio** use the clipboard when available. Paste the result where you want to share it.

## Daily routine and progress

Open **Today** and preview 15, 30 or 45 minutes. **Start routine** saves the current maps and time budget for that player, mod set and local calendar date. A new day rotates suggestions among close matches. osu!lens looks for a slower warm-up and two different patterns, then prioritises a retest on a pattern whose measured error increased. It compares increases relative to the existing aim and rhythm thresholds. If evidence or map choices are limited, the plan can be shorter or suggest a baseline play.

Times are estimates from the last object plus ten seconds per run, rounded up per block. After playing, close osu! and sync. Complete attempts on the assigned exact revision with matching mods count for that local day. Use the checklist for other practice. Recent routines show the last 14 saved days and completed blocks, including manual marks. Minutes describe planned time, not measured play time.

**Progress on repeat plays** compares the earliest and latest complete scores on each of the 60 most recently completed revisions within the player and mod group. Aim and rhythm use at least eight circle pairs shared by both attempts. Accuracy uses whole scores. The summary gives each qualifying revision one vote in the median. Expand a map for accuracy by attempt and changes by pattern. These comparisons describe available replays and cannot prove that a routine caused improvement.

Each recorded drill compares the latest complete run that day with the most recent complete run on an earlier date for the same player, mods and difficulty revision. With no earlier date, the first run that day provides the baseline. Reviews show accuracy, misses, available PP estimates and replay links. Expand saved days under **Recent routines** to revisit them. Manually marking a block complete adds no performance data.

## Watch a replay

**Key presses** sits below the hit target. Each keyboard or mouse input used in the replay gets its own lane. Bars move left across one second of recorded play. A longer bar means a longer hold. The number gives the current or most recent duration in milliseconds. Outlines and ≥ indicate incomplete observations at the beginning or end of the recording, a gap over 100 ms in map time or a switch between mouse and keyboard on the same input channel. Replays contain no pressure readings.

The tap total counts recorded press edges over the last second, including both keys on a simultaneous press. The BPM estimate uses the mean interval between the most recent 3–9 distinct tap times in that second, treating four taps as one beat. A gap or a pause longer than 300 ms resets the estimate. These readings use the original mod speed even when watching in slow motion. The displayed tempo can differ from the song BPM.

**Hit positions** shows where presses landed relative to each circle or slider head. The cross marks the stacked centre and the rim is 100% of the radius. Mint dots cover the inside, violet dots the outer quarter. Repeated presses in a small area brighten its dot. A white ring shows the current recorded press at full precision. The note arrows pause and seek, including between presses recorded at the same millisecond. Select **All so far**, **Last 50** notes or **Latest**. The target follows seeks, speed changes and practice loops. The library preview covers the latest matched replay.

The cursor coordinates and input edges come from the replay. Matching an edge to a note and estimating a grade are separate steps. A slider head or a circle with an uncertain grade can have a dot without a grade. Spinners, estimated misses and unlocated notes add no dot. Timing here uses milliseconds at the original mod speed. The timing charts use map time. These viewer estimates do not affect PP, the skill profile or training.

Press **Play** to follow the cursor. Adjust playback speed and trail length or expand the viewer to fill the browser window. Escape restores the report. Select a time on the lower graph or scrub the slider to pause and seek. The buttons jump five seconds. On the slider, left and right move one second, or one millisecond with Shift held.

The 16:9 playfield shows combo numbers, approach rings, stacks, slider paths and spinner previews. **Cursor** changes cursor size. **Trail** overlays the recorded path and white press markers. **Analysis** in the skin menu restores the grid, ring markers and timing arcs. Keys reflect recorded inputs. The cursor interpolates across gaps of up to 100 ms.

**HUD** shows the last recorded life sample where available, final score and accuracy, active keys, estimated PP at the playhead and recent timing errors. Life changes between samples are unknown. The overlay uses osu!lens artwork.

Replay PP starts at zero and follows completed objects through playback and seeks. osu!lens uses gradual map difficulty, estimated circle results and the replay's grade totals. It spreads unlocated grades proportionally across unresolved objects for this calculation alone. It assumes full slider ticks on non-misses and caps estimated peak combo at the recorded maximum. Break locations and intermediate scores are uncertain. The last value comes from the full or partial calculation with the recorded legacy score. Only the displayed estimate uses this reconstruction. Judgement markers, coaching and saved scores remain independent.

The header displays AR, CS, OD and HP after difficulty adjustments. The viewer shows approach time and the 300 window in real milliseconds at the replay’s original speed. DT and NC play at 1.5×, HT at 0.75×. The speed selector multiplies this rate for both cursor and audio. Chart timestamps, measurements and practice intervals stay in map time. Routine lengths include speed mods. HR and EZ change geometry, timing and stacking. HR reflects targets and slider paths vertically. The practice index adjusts saved spacing medians for the modded circle size, so section membership is approximate.

Skinned playback applies Hidden fades, approximate Flashlight visibility based on the estimated streak, and approximate Spun Out rotation. Analysis mode exposes targets for inspection. NF, SD and PF rely on the recorded ending. NC uses sped-up audio without extra percussion. References include [Hidden](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Mods/OsuModHidden.cs), [Hard Rock](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Mods/OsuModHardRock.cs) and [Flashlight](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Mods/OsuModFlashlight.cs).

In expanded view, **Hide controls** gives the playfield the whole window. Press Space to pause or resume while the controls are hidden. Click anywhere or press Escape to bring them back.

### Find a judgement

In **Timing error (ms)**, select **300**, **100**, **50** or **Miss** to pause at the first located circle of that grade. Step through results with the arrows. Hover over a point for the object number, timestamp and timing error. Select it to seek, then choose **View in replay** to bring the viewer into focus. **Show all** restores every grade. The viewer can display green 100, purple 50 and red MISS labels over the playfield. Clear **Estimated 100 / 50 / Miss** to hide them.

The large totals come from the replay header and include all object types. The smaller counts show how many circle locations osu!lens could estimate. Cyan, green and purple bands follow the map’s [OD timing windows](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs). Early taps are above zero. Late taps are below. Red crosses mark estimated window closures, so they have no timing error.

`judgements.py` matches presses to stacked centres in time order. Slider heads consume taps and an unresolved circle can block the following press. A possible miss needs a closed window within the judged prefix and recorded frames without gaps over 100 ms through the window. If estimates exceed a recorded grade total, osu!lens discards potentially blocked candidates, then borderline taps and then taps without agreement from the timing sample as needed. Remaining conflicts are withheld. Sliders and spinners have no individual grade markers. These locations can be wrong even when counts agree. They have no effect on coaching or timing statistics. Selecting a timing distribution bin highlights its own stricter sample in white.

### Local skins

Choose **Add skin…** and select one unpacked skin folder inside your osu! Skins directory. Use the **Skin** menu to switch between folders. The selection persists in this browser. Add the same folder again to refresh it after changing files. A skin switch pauses playback and keeps your position.

- osu!lens reads selected [skin.ini settings](https://github.com/ppy/osu-wiki/blob/master/wiki/Skinning/skin.ini/en.md) and [playfield PNGs](https://github.com/ppy/osu-wiki/blob/master/wiki/Skinning/osu!/en.md), preferring @2x. Supported artwork includes the cursor and trail, hit circles, overlays, numbers, approach circles, follow points, slider heads, tails, balls and spinner layers. Some elements use a single frame. Missing artwork falls back to osu!lens drawings.
- **Skin sounds** appears when a selected skin has a base hit sample. By default, beatmap samples stay active where linked. Otherwise the chosen skin supplies hitsounds. Clear the checkbox to use the previous links.
- Colour and number changes use [map combo flags](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md). Circle fades use estimated judgement times where available and scheduled times elsewhere. The [approach timing reference](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs) guides the preview. Rendering does not change the analysis. Slider motion, stacks, cursor effects and spinner rotation are approximations. The viewer omits backgrounds.
- If an older report lacks numbers, import its exact .osu again. Skin settings up to 256 KiB and PNGs up to 2048 pixels per side and 4 MiB each are supported, with a combined artwork budget of 24 million pixels and 32 MiB.

### Local audio

Local archive sync automatically links the audio named in the exact .osu file, including for previously imported maps without music. The archive stores replays in Data\r. The audio stays beside each difficulty in Songs. For a manual link, moved files or map-specific hitsounds, choose **Link audio** or **Relink audio** and select the exact difficulty. The picker needs Python's bundled Tk support.

- **Music** and **Hitsounds** adjust independently. The browser remembers both settings. The status identifies beatmap or skin samples. Skin links reference the specific local files authorized when linked. Changing the active skin later does not automatically change them. A new map without linked or selected samples plays with music only.
- Press **Play** to decode audio locally. The first start may take a moment. The Web Audio clock drives playback, cursor position and press scheduling. Speed changes also change song pitch. Seek to pause, then press Play to resume. Device latency and game-specific audio offsets are not calibrated.
- Hitsounds mark recorded presses. Nearby circles and slider heads select a sample bank and clap, whistle or finish layers. A press outside a target uses the base sample. These cues include mistaps. They do not reconstruct judgement sounds, slider ticks, loops, tails, spinner bonuses or custom sample filenames.
- If files move, use **Relink audio**. The song must be a local MP3, OGG or WAV up to 48 MiB in the same folder. Sample files are limited to 1 MiB and five seconds each. Without a matching map, cursor and input playback still work.

## Reading the numbers

- **Recorded score** uses the header's counts, max combo and score. Accuracy is `100 × (6 × n300 + 2 × n100 + n50) / (6 × (n300 + n100 + n50 + misses))`. The play date is shown in local time. Duration uses the last frame's map timestamp.
- **Observed input** uses accumulated frame deltas, including stable's skip markers. Setup positions and the RNG seed are excluded. A new M1/M2 bit is one press frame, including paired keyboard flags. Simultaneous edges count once. Lines break at gaps over 100 ms.
- **Estimated pairing** uses raw circle and slider-head positions. Candidate presses must fall within `54.4 − 4.48 × CS` playfield units and `floor(200 − 10 × OD) − 0.5` ms. CS is circle size and OD is overall difficulty. Overlapping candidates form groups. A group must have equal numbers of presses and distinct candidate objects, and every pair in chronological order must satisfy both tests. Only circles contribute to statistics.
- **Timing error** is press time minus target time. Negative is early. The distribution counts circles in 4 ms bins. Zero belongs to the first nonnegative bin. Sample unstable rate (UR) is ten times the population standard deviation of these errors, withheld below two samples. Mean distance averages Euclidean distance to the unstacked centre at the press.
- **Possible notelock.** If the immediately preceding object is a circle without an accepted match and its outer hit window is still open at the press, we withhold that sample. This can continue across a stream. The rule conservatively filters some [notelock](https://github.com/ppy/osu-wiki/blob/master/wiki/Gameplay/Judgement/Notelock/en.md) cases and can also omit valid hits.
- **Coverage matters.** The denominator is all circles on the map, including unplayed sections. Exclusions can bias estimates toward easier hits. A skipped circle does not imply a miss. Stacking, notelock, slider tracking, spinners, offsets and missing frames can change the game's actual judgements. Sample UR is specific to this matching method. A mean error alone cannot diagnose a mechanical problem or calibrate your offset.

## Aim, tapping and skill profile

Open **Aim & tapping** beneath the replay timeline. Group by spacing, mapped interval or second input. Select a timestamp to pause at that group's largest aim offset or absolute gap error. The viewer shows the second press and both tap intervals.

- A pair requires two adjacent, unshifted circles with accepted matches and two consecutive, uniquely identified press edges in increasing time order. The mapped interval must be 1–500 ms. Sliders, extra presses, simultaneous edges and missing stacking data break the sequence. Pairs can overlap.
- **Aim offset** averages the second press's distance to the centre, divided by that map's circle radius and expressed as a percentage. **Gap error** averages the absolute difference between the recorded interval and the map interval in milliseconds. **Timing bias** averages the signed error of the second press. **Key switches** is the share of keyboard-only pairs that went from K1 to K2 or vice versa.
- Centre spacing uses circle diameters with boundaries at 1 and 2. Interval groups end at 100, 160 and 500 ms. These are descriptive bins chosen for inspection. They do not determine difficulty or identify a specific weakness.
- **Compare attempts** uses only pairs at the same object indices in both plays by the same player, exact map revision and mod combination. Partial attempts are eligible. No common pairs means no comparison.
- **Skill profile** uses the most recent complete attempt per exact difficulty, up to 60 recent difficulties for the selected player and mods. Complete means the replay header's judgement total equals the map object count. Pairs have equal weight. The map filter changes the charts, practice suggestions and pattern breakdown. All source maps remain available below.
- These measurements describe the matched subset. Sparse groups, overlapping pairs, excluded presses and different maps limit generalization. Neither per-object judgements nor a player's underlying ability can be recovered from these numbers alone.

## Reading the profile and choosing practice

- **Aim plot** overlays second presses using signed horizontal and vertical displacement divided by the radius. The plot groups locations to the nearest 1/30 of a radius. Brighter dots mean denser areas. Counts use the original distances. The inner zone extends through 50% of the radius and the outer zone starts at 75%.
- **Timing** uses 5 ms groups centred on zero with the tails collected at ±43 ms and beyond. Hover, tap or move across the chart with the arrow keys to inspect a group. Early, exact and late counts use individual timestamps. The 90% ranges use the nearest-rank 90th percentile of absolute timing or gap errors. The 10 ms gap summary is descriptive and has no scoring significance.
- **Practice focus** groups second targets by map time in non-overlapping 10-second windows, circle spacing and 10 ms interval bands. At least four windows with eight eligible pairs each are required per pattern on one difficulty. The baseline is the median of the window medians. A pattern appears when two or more windows exceed the baseline by at least 10 percentage points of radius or 3 ms of absolute gap error. These are inspection heuristics. They do not establish the cause of an error or generalize across plays.
- The two largest qualifying deviations per topic link to paused replay loops. A shared highlight requires both measures to flag the same displayed section and pattern. Seeking outside disables looping. Use the checklist to track practice in this browser. Import a new attempt on the same revision and mods to compare shared pairs.

## Finding practice maps

Open **Training** or **Find practice maps** in your skill profile. Choose **Scan Songs** and select the local Songs directory. This builds a separate index of supported osu!standard v14 difficulties. Rescan after adding or removing maps. You can leave the page during a scan while keeping the server running.

1. Choose a focus from your profile. Training prioritises topics with local matches and repeated aim or rhythm deviations across difficulties in the same spacing and interval band. The two shortcuts show different patterns. **All practice targets** lists every qualifying source. Review links open the source replay at the largest deviation for each measure.
2. Choose **Slower**, **Match pace** or **Faster**. These options use neighbouring 10 ms tap interval bands. They change the suggested maps without modifying playback speed.
3. **Copy search** copies the title and difficulty for song select. The time shown is the busiest matching section, measured from the start of the map clock. The gap and spacing medians cover all qualifying sections.
4. Play normally, then import attempts for comparison. Titles already imported for the player drop out of future recommendations.

Each suggestion needs two qualifying sections. The matcher ranks by the sum of absolute differences in tap interval, distance in circle diameters, pair density, circle size, overall difficulty and approach time, each divided by its tolerance. See **How matches work** for limits. A close match covers a specific pattern. Other sections may be much harder. This does not predict a pass or estimate star rating.

## Supported inputs and limits

Use standard stable exports with a date version from 20140721 onward, an eight-byte score ID, and a UTF-8 v14 .osu file. NM, NF, EZ, HD, HR, SD, DT, HT, NC, FL, SO and PF are accepted. Conflicting speed and difficulty settings, Relax, Autopilot and unknown flags are rejected. Lazer's extended replay format and v128 maps are out of scope. An old export indistinguishable from stable cannot be identified by origin.

The reader validates the fields needed for analysis, without validating every unused map section or authenticating the score. Maps match the raw file MD5 in the replay. Editing even the line endings can prevent a match. Replay deduplication uses SHA-256 of the entire file. Limits include 8 MiB per file, 16 MiB expanded text, a 64 MiB decoder budget and 100,000 objects. Timing is withheld for more than 32 objects in a candidate window or more judgements than objects.

## Code and decisions

- `formats.py` decodes files, `analysis.py` computes measurements, `diagnostics.py` groups circle pairs, `coaching.py` summarizes distributions and locates passages to review, `training.py` indexes and ranks local practice maps, and `library.py` stores data in SQLite. `scene.py` builds viewer geometry using the [stacking rules](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs) and [slider path reference](https://github.com/ppy/osu/blob/master/osu.Game/Rulesets/Objects/SliderPath.cs). `media.py` resolves local audio and `app.py` serves the loopback API and bundled `web/` files. No separate frontend runtime is required.
- The [replay format](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osr_(file_format)/en.md), [map format](https://github.com/ppy/osu-wiki/blob/master/wiki/Client/File_formats/osu_(file_format)/en.md), [legacy decoder](https://github.com/ppy/osu/blob/master/osu.Game/Scoring/Legacy/LegacyScoreDecoder.cs), [lazer version boundary](https://github.com/ppy/osu/blob/master/osu.Game/Scoring/Legacy/LegacyScoreEncoder.cs), [hit windows](https://github.com/ppy/osu/blob/master/osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs) and [UR definition](https://github.com/ppy/osu-wiki/blob/master/wiki/Gameplay/Unstable_rate/en.md) inform the implementation.
- [osrparse](https://github.com/kszlim/osu-replay-parser) (MIT, [7.0.1](https://pypi.org/project/osrparse/7.0.1/), 2024) covers more formats. Its [decoder](https://github.com/kszlim/osu-replay-parser/blob/master/osrparse/replay.py) did not offer the needed expansion limits. [slider](https://pypi.org/project/slider/0.8.4/) (LGPLv3+, 2026) brings NumPy, SciPy and requests for broader functionality. This narrow reader uses Python's maintained built-ins. [Circleguard](https://github.com/circleguard/circleguard) provided context on separating calculations from visualization. No third-party implementation, artwork or music is bundled.
- Run `python -m unittest -v` in the project folder. Tests construct tiny inputs in memory and use temporary databases. For viewer logic, run `node --test tests/viewer.test.mjs` with Node 24. Node is only needed for these developer tests.

See [compliance and data handling](COMPLIANCE.md) and the [milestone checklist](egm_lite_checklist.md). Whether a drill leads to improvement remains unverified. Experimental generation, ML and distribution require separate review.
