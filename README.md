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
another host needs its origin added to the backend's `ALLOWED_ORIGINS`. Visitors are asked for
an access code on arrival; codes are issued with the backend's `tools/supabase_admin.py`.

This repository holds no patient data. Everything shown comes from the backend at run time.
