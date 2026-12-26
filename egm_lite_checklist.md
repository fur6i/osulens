# osu!lens · Implementation checklist

## Clean source distribution

- [x] Use osu!lens names for both launchers, the window, local API and saved preferences.
- [x] Exclude personal history, media, builds and local paths from source control.
- [x] Scope browser cleanup to the previous app preferences and card database on opted-in installations.

## Replay key presses

- [x] Raise the hit target and show a rolling second of keyboard and mouse holds below it. Use the same viewer and replay clock in the browser and Windows app.
- [x] Show hold milliseconds, tap totals and estimated sixteenth-note BPM at original mod speed. Flag incomplete holds. Respect reduced motion and hide the panel in clean mode.

## Profile card

- [x] Add an offline sidebar editor with per-player artwork, editable display name, four colors and mod filtering. Save the design separately from score data.
- [x] Estimate jump aim and technical aim from successful patterns on rated maps. Separate complete bursts from stream runs and adjust BPM for speed mods. Show evidence, confidence limits and replay links.
- [x] Export a PNG or copy the card or bio locally. Keep external posting outside the app.

## osu!lens interface and hit positions

- [x] Apply the Unslop design review to the desktop and browser interface. Use near-black surfaces, quiet typography, an outlined lens and a persistent left sidebar.
- [x] Build the local Windows development window and shortcut. Block external web navigation and keep the game separate.
- [x] Match stored input edges to stacked circles and slider heads. Keep the current position precise, bin the history and show unresolved notes without inserting dots. Keep these positions separate from PP and coaching.
- [x] Check playback, seeking, note stepping, view expansion, keyboard input, library preview, narrow layouts and malformed files on the local server.

**Architecture** — One Python 3.13 process serves bundled HTML, CSS and JavaScript on loopback. SQLite holds replay bytes and normalized map geometry. No framework, package manager or hosted service is required. See README for design evidence.

- [x] Decode bounded stable replay and v14 map inputs in formats.py. Test corrupt data, version and mod limits, initial time reset and seed.
- [x] Measure header accuracy and ordered circle press estimates in analysis.py. Test windows, geometry, sample exclusions, spread, key masks and missing data.
- [x] Add SQLite history in library.py and a same-origin local server in app.py. Test duplicates, wrong revisions, late pairing, restart and upload boundaries.
- [x] Build the library and analysis views in web/. Verify imports, mobile and wide layouts, errors, empty states and chart interaction using authorized data.
- [x] Run the suite, review trust boundaries and document startup, metrics, limitations and next steps.

## Before Milestone 2

- [x] Check No Mod timing, press positions and spread against raw frames and independent calculations.
- [x] Investigate timing buckets exceeding recorded totals. Withhold potentially blocked presses. Aggregate consistency cannot establish individual judgements.
- [x] Link interactive 4 ms bins and the timeline to target previews, press dots, key states, playback speed, trails, seeking and window expansion.

More validation against independent judgement data is still needed before scoring or diagnosing weaknesses.

## Replay viewer follow-up

- [x] Add 16:9 normal and expanded views, approach-rate previews, slider geometry with repeats and inherited speed changes, v14 stacking and spinner duration.
- [x] Verify checksum-matched songs and local hitsounds. Keep paths out of web responses and version control.
- [x] Verify MP3, OGG and WAV decoding in the browser, playback, speed changes, seeking, independent volume controls and narrow and expanded layouts. Browser audio checks ran with app volumes at zero. Device output latency has not been measured. Existing timing sample counts were unchanged.

## Local replay skins

- [x] Add an explicit native folder picker, registered local skin names, restricted asset routes, optional skin samples and remembered viewer preferences.
- [x] Render skin assets alongside map combos, approach rings, follow points, slider and spinner previews. Keep Analysis and optional cursor trails available. Add a full-window view with controls hidden.
- [x] Check that scene upgrades preserve timing, input frames and prior media links.
- [x] Check skin switching, reloads and PNG tinting. Exact parity with the game remains unverified.

## Milestone 2 · Advanced diagnostics

- [x] Keep accepted circle identities and press order. Test paired aim and tapping measures and explicit exclusions.
- [x] Group consecutive pairs by spacing, mapped interval and input. Link examples to replay time.
- [x] Compare shared pairs across matching player, mods and exact map. Label partial coverage.
- [x] Build a descriptive skill profile with complete plays, map context, sample counts and uncertainty.
- [x] Verify numeric results against authorized frames, test layout and controls, document limits.

## Profile detail and first coaching step

- [x] Explain the distributions behind aim, timing, rhythm and input numbers with map-specific evidence.
- [x] Compare repeated sections within a single saved difficulty. Expose thresholds, counts and uncertainty.
- [x] Offer local review loops and a practice checklist. Verify calculations, keyboard actions and responsive layouts.

## Milestone 3 · Local practice maps

- [x] Index user-selected .osu files independently of imported replays and media.
- [x] Match practice sections to profile evidence and show pace, spacing and difficulty context.
- [x] Verify matches against installed difficulties and test training controls, empty states and rescanning.

## Local replay archive

- [x] Read only regular local replay and difficulty files, following explicit closed-game confirmation.
- [x] Deduplicate, match exact revisions, report progress and skipped data, and support interruption.
- [x] Broaden and verify the profile and recommendations with player and mod separation.

## Daily routines and local profiles

- [x] Plan timed drills from recurring evidence and preserve a started day across imports.
- [x] Compare complete attempts on shared objects by player, revision and mods. Separate adherence from measurements.
- [x] Support player selection and first sync on launch with the closed-game safeguard.
- [x] Auto-link named audio from exact maps, test safety, verify real results and both layouts.

## Replay judgement timeline

- [x] Show recorded totals and estimated circle locations separately, with OD bands, a miss lane, grade filters and keyboard seeking.
- [x] Share event times between the timeline and optional viewer labels. Keep estimates independent of skill and training measurements.
- [x] Check boundaries, blocked presses, stacking, partial attempts, recording gaps, conflicting counts and backward seeks.

## Mod-aware replay review and PP

- [x] Apply HR and EZ geometry and difficulty, DT/NC and HT playback rates, Hidden fades and approximate FL and SO rendering. Expose recorded health, final score, estimated streak and timing feedback.
- [x] Estimate stable PP with a pinned local calculator, withhold incomplete plays and keep ranking status unknown. Support exact map refresh with the existing closed-game confirmation.
- [x] Compare PP in daily repeat history, account for mod speed in session budgets and adjust practice spacing medians for modded circle size.
- [x] Validate older scores against the original .osu files after closed-game confirmation.
- [ ] Compare HR, EZ, FL, SO and speed effects against authorized real examples when available.

## Launch sync and drill review

- [x] Offer full sync, Songs-only refresh and skip on each load. Require new confirmation for each scan and preserve good PP when a refresh fails.
- [x] Match long split sliders within geometry limits. Separate partial PP and unavailable scores from full estimates and sorting.
- [x] Compare complete drill attempts by player, mods, exact map and local date. Include reviews in recent routine history.

## Replay PP and full-combo estimates

- [x] Remove the visible streak counter. Keep map numbers and recorded max combo in the report.
- [x] Calculate mod-specific full-combo estimates independently of replay eligibility. Update the HUD at each judged prefix and on seeks.
- [x] Keep inferred grades and slider combo estimates separate from saved results, markers and coaching.
