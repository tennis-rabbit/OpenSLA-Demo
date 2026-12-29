# OpenSLA-Demo

Frontend of the OpenSLA demo: one screen with a patient's bedside signals, what OpenSLA read from
them, and a box to ask a language model about it.

It is a static page with no build step. The data and the chat come from
[OpenSLA-backend](https://github.com/tennis-rabbit/OpenSLA-backend).

## Run it locally

Start the backend first (`python server.py` in the backend repo), then serve this folder:

```
python -m http.server 5173 --bind 127.0.0.1
```

Open `http://localhost:5173`. With the backend's defaults you get the synthetic sample bundle and
placeholder chat replies.

## Files

| File | What it holds |
|---|---|
| `index.html` | Page skeleton: the product window, the patient profiles, the record panel |
| `styles.css` | Styles: neutral product-page chrome, a dark monitor in bedside-monitor colours |
| `app.js` | All behaviour: the monitor and its views, the demo conversation, streaming chat, patient profiles, record |
| `config.js` | The backend address, the project page link, the patients, and the decision point the page opens with |

## What is on the page

The first screen is one window with three panes.

- **Patients** (left). The nine patients of the demo, "Patient 01" to "Patient 09"; click to open one.
  Which visits they are is set by `patients` in `config.js`.
- **Monitor** (middle). The patient's real signals, always on, laid out like a bedside monitor.
  Two switches choose what is drawn:
  - *Local / Full horizon*: the last moments before the decision time T0, or the whole 30-minute
    history window.
  - *Waveform / Numeric*: the waveform channels, or the numeric vital signs.

  The page always opens on Local + Waveform, held still: the last ten seconds on a one-second
  grid, drawn exactly as recorded. The play button replays the whole recording, from its first
  sample to T0, in real time: the flag on the right edge shows the time, the numbers show each
  vital sign as of that moment, pause holds the frame, and "T0" (or the end of the recording)
  returns to the still view. Where a bundle has no full-length waveforms, the last seconds are
  looped instead. Full-horizon waveforms show the lowest and highest value in
  each 2-second bin. Numeric shows the recorded points joined, over 30 minutes or the last 5.
  In the full-horizon view, dragging across a stretch of time zooms into it (double-click, or the
  chip that shows the time range, goes back out). Zoomed waveforms are drawn from every recorded
  sample, which the page fetches per channel from `/api/wave/...` the first time they are needed;
  numeric zoom never goes below three minutes, since those values come about once a minute.
  Each lane has its latest value as a large number on the right; in the waveform views the vital
  signs without a wave sit in a row underneath.
- **OpenSLA** (right). "Play demo" runs a short conversation, as on the project page: three
  questions are asked one after another ("What is happening?", "What action follows?", "Why this
  action?") and each is answered from OpenSLA's own output for this decision point: the caption's
  observational, relational and global lines, the prediction for the action window, and the
  action evidence. The visitor's own conversation follows underneath; those answers come from
  the language model behind the backend. "Skip", or simply sending a question, leaves the demo
  out: the pane is empty and the conversation starts right away. A question sent while the demo
  is running ends it. The button at the top of the pane plays the demo at any time.

  Every question comes with the patient's background and the names of the recorded signals; the line
  at the top of the pane says so. "Add to chat" in the composer holds two more boxes to tick, in any
  combination: the CodeAct analysis (computed by code from the signals, where the backend's bundle
  carries one for this decision point) and OpenSLA (its caption and action prediction; with CodeAct
  ticked too, the analysis takes the place of the caption). A question shows what was added to it.
  Each combination keeps its own conversation, so the same question can be asked again with other
  boxes ticked and the answers compared.

`intake` in `config.js` decides how a patient is opened. With `"list"`, everything above holds. With `"drop"` (the
current setting; needs `layout: "pinned"`) the page opens on three columns: the patients as files on the left, an
empty monitor in the middle, the chat at the right.

- A click on a file opens the patient's profile in the left pane (the record's facts and history). The monitor stays
  empty and the language model is given the patient's background only.
- A file dragged onto the monitor (or, once the profile is open, clicked or tapped) brings the signals too. Its channels
  are fetched with their real progress, and the monitor opens on the full horizon. There a drag across a stretch zooms into it, and
  again from there, down to two seconds; the wheel and the plus and minus buttons zoom too; the strip under the traces,
  or scrolling sideways, moves the stretch on screen; a line follows the
  pointer and the numbers are those of that moment, and a channel's name shows it alone. The model is now also given the
  names of the signals.
- "Process by OpenSLA" on the monitor shows a short progress (OpenSLA's output was computed in advance). Then OpenSLA's
  reading of the signals (the WAVEFORM, NUMERIC and TEMPORAL sentences of its caption) appears on the monitor, each
  sentence next to the channels it speaks of, the first one in a line and all of them on hover; a number that was
  checked against the recording (`number_checks`) carries a tick, or a cross where it does not match. "Notes" hides
  them. OpenSLA is added in "Add to chat", and "Play demo" appears at the top of the chat. Moving to another decision
  point of the same patient keeps this; another patient starts again without it.

"Actions" sits under the window from the start, blank ("--") until the signals are on the monitor; then it holds the
treatments recorded in the action window after T0 ("Recorded in the next N min"; "No action" where none was), all dark. Only the chat's answers light it: an
answer that speaks of what is done next turns the recorded treatments it names green, with a check (the words for each
are in `ACTIONS` in `app.js`), whatever was added to the question. OpenSLA's own prediction, in the demo, does not
count. An answer about something else leaves the board as it is; "New chat" or another decision point clears it.
"Show all" adds every other treatment OpenSLA can predict, under "Not recorded", which an answer lights without the
check; "Show fewer" folds it away again. Tests are left out. The "+" on a note on the monitor
opens it, and turns into "−".

No prediction is shown on the page itself. "Patients" at the top of the left pane goes back to the list. Below 1180
pixels the left pane sits above the monitor. `?intake=list` or `?intake=drop` in the address shows either one.

`layout` in `config.js` decides where the OpenSLA pane sits. With `"pinned"` (the current setting) it
leaves the window and is docked at the right of the page, full height, and stays there while the page
scrolls; the window then holds the patients and the monitor. With `"window"` it is the third pane
inside the window.

Below the window is "Patient profiles": one entry per patient, with a persona (who the patient is,
as the record states it) that stays folded until opened. "Record" on the monitor opens a side panel
with the patient's record laid out like a chart: facts, history, and every order and lab result
before T0 on one time axis.

Wording is plain on purpose: no slogans, captions, legends, status lines or disclaimers. A link such as `#mcmed-v086-s1` opens that decision point.

## Deploying

The public page is https://tennis-rabbit.github.io/OpenSLA-Demo/ . GitHub Pages serves the
`gh-pages` branch of this repository, so a change goes live with:

```
git push origin main
git push origin main:gh-pages
```

`apiBase` in `config.js` picks the backend by where the page is opened: on `localhost` it is the
backend on port 8787, anywhere else the Supabase function of the `opensla-demo` project. Adding
`?backend=supabase` to a local address tries the hosted backend from this computer. A site on
another host needs its origin added to the backend's `ALLOWED_ORIGINS`. Visitors sign in with their
email and a code sent to it when the backend offers it (`email_signin` in `/api/health`); the sign-in is
kept in the browser across visits. Otherwise they are asked for an access code, issued with the
backend's `tools/supabase_admin.py`.

This repository holds no patient data. Everything shown comes from the backend at run time.
