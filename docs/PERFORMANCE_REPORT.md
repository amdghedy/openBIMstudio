# Performance report

Measured numbers only. Each block says which file, which build and which machine
it came from; a number without those three is not a measurement and does not
belong here. Nothing in this file is a budget or a target - it is what the
application did when it was timed.

Method: the deployed application was driven in headless Chromium (SwiftShader,
1600x1000 viewport) by the probes named in each block. Times are wall clock in the
browser process: the file is handed to the drafting engine's own Open control, and
"entities readable" is the moment the engine's own entity count is non-zero.
Interaction times are the input round trip plus two animation frames and a 120 ms
quiet period, so they include one composited frame of work.

## 2027-01-01 - the user's sheet drawing, 4.8 MB DWG, 96,936 entities

- Build: `index-Da9kkDbJ` (the deploy of #1165), `https://openbimstudio.amdghedy.workers.dev/`
- File: `NEW_LAYOUT_CRVAN22-d3445af8.dwg`, 4,827,530 bytes, 96,936 entities, 249 layers, 2 paper-space sheets
- Machine: this Linux sandbox, headless Chromium with SwiftShader (software GL), so treat every number as a floor: a machine with a GPU and no container overhead will be faster.

| What | Cold | Warm (assets cached) |
| --- | --- | --- |
| App home screen ready | 12,622 ms | 9,920 ms |
| File handed over to entities readable | - | 9,776 ms |
| Render settled after the count was readable | - | 446 ms |
| Open, total | 11,669 ms | 10,670 ms |
| Per entity | 0.120 ms | 0.110 ms |
| QSAVE (DXF) write | 3,687 ms for 27,502,689 bytes | 3,834 ms for 27,502,689 bytes |

Interaction at that size, three samples each:

| Action | Input round trip | Settle after input |
| --- | --- | --- |
| Pan (middle-button drag, 8 move steps) | 1,747 / 2,136 / 2,397 ms | 189 / 313 / 242 ms |
| Zoom (one wheel step) | 542 / 570 / 961 ms | 249 / 254 / 321 ms |
| Select all, as Ctrl+A | 551 / 630 / 621 ms | 293 / 296 / 301 ms - **no selection resulted** |

At the time of these samples Ctrl+A was not bound: the drafting editor's key
handler covered undo, redo, copy and the tool keys, and the select-all door was
the `SELECTALL` command (or the ribbon's All button). So the Ctrl+A row above
records a keystroke that did nothing. PR #1169 binds Ctrl+A on the drafting
editor to that same `SELECTALL`, so the row above is a before-the-fix number,
and the 832 / 860 / 892 ms below is what the keystroke now costs.

Measured properly, by typing `SELECTALL` in the command line and waiting for the
status bar to report a count, three runs: **832 / 860 / 892 ms** to select
**92,271 of the 96,936 objects** (the rest are on locked or hidden layers, which
select-all skips by design) - about 0.0093 ms per selected object.

Fixed overhead, from the same probe on a 7,758-byte drawing with 1 entity:
entities readable 2,177 ms, total open 2,902 ms, QSAVE 2,589 ms for 2,400 bytes.
So roughly 2.2 s of any open is engine start-up, and the marginal cost of the
96,935 extra entities is about 7.6 s, or 0.078 ms per entity.

## What this does and does not say

- It says what this drawing costs on this build on this machine.
- It does not say what a 16 MB drawing costs today: the row's earlier "about 70
  seconds" was measured on 2026-12-26 on an older bundle, and that file is not in
  this environment any more, so it cannot be re-measured here.
- It does not establish a regression gate for interaction. The CI performance
  budget job gates what it gates; the numbers above are not wired into it.
