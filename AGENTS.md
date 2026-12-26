# Working on osu!lens

- Read README.md, COMPLIANCE.md and egm_lite_checklist.md before changing scope. Keep the checklist current.
- Target Windows 11 and Python 3.13. Prefer the standard library and browser APIs. Keep measurements independent of storage and presentation.
- Preserve exact byte matching, bounded decoding, explicit unsupported states and the distinction between recorded data and estimated samples.
- Use only files the player explicitly supplies or authorizes. Never commit personal files, databases, screenshots or secrets. Construct small test inputs in memory. Never show test data in the app.
- Add a failing regression test before changing a metric or parser. Run `python -m unittest -v` and `node --test tests/viewer.test.mjs`. For UI changes run `python app.py`, check desktop and narrow layouts, keyboard use, invalid files and a real authorized pair.
- No live assistance, online integration, map generation, ML, publishing or packaging in the MVP.
