/* OpenSLA demo frontend. Talks to the OpenSLA-backend API:
     GET  /api/health   GET /api/manifest   GET /api/case/{id}   POST /api/chat (server-sent events)
   Everything that comes from the backend or the language model is inserted as text, never as HTML.

   The page is one product window: patients on the left, a bedside monitor with the patient's real
   signals in the middle, and OpenSLA on the right, reading them and answering questions. */
(() => {
  "use strict";

  const CFG = Object.assign({ apiBase: "http://localhost:8787", projectUrl: "#", featuredCase: "", layout: "window" }, window.OPENSLA_CONFIG || {});
  // intake "drop": the page opens on an empty window and a folder of patients, and one is dragged in. "list": the patients
  // stand in a list beside the monitor and the first is open. "?intake=list" in the address shows the other one.
  const DROP = CFG.layout === "pinned" && ((/[?&]intake=(drop|list)\b/.exec(location.search) || [])[1] || CFG.intake) === "drop";
  const API = CFG.apiBase.replace(/\/+$/, "");
  const CODE_KEY = "opensla-access:" + API;                    // an access code is remembered per backend, for this tab only
  const SESSION_KEY = "opensla-session:" + API;                // a sign-in by email is remembered per backend, across visits
  const EMAIL_KEY = "opensla-email";
  const NOT_APPROVED = "This email does not have approved access yet. Request access below.";
  const PENDING = "Your request for this email is still under review. We will email you when it is approved.";
  const SVG = "http://www.w3.org/2000/svg";
  const REDUCE = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // What a visitor can add for the language model. The patient's background and the names of the recorded signals are
  // always there. Each combination has its evidence profile in the backend; the second name is for a backend from
  // before the checkboxes, which has no profile for CodeAct alone.
  const ADD = [["codeact", "CodeAct analysis", "CodeAct"], ["sla", "OpenSLA", "OpenSLA"]];
  const PROFILE = { "": ["base", "without_sla", "context_only"], codeact: ["base_codeact"], sla: ["base_sla", "caption_head"], "codeact sla": ["base_codeact_sla", "with_sla", "caption_head"] };
  const SUGGESTIONS = ["What is going on here?", "What should happen next, and why?", "Which signals support that?"];
  // The demo's first answer has the caption's three facets: [name, caption sections it is read from, sentences at most].
  const FACETS = [["Observational", ["NUMERIC", "WAVEFORM", "LAB_RESULT"], 2], ["Relational", ["CROSS_SIGNAL", "TEMPORAL"], 1], ["Global", ["GLOBAL"], 1]];
  const DULL = /did not meet|not available|no usable|not interpreted|limited continuity|internally inconsistent|not used for/i;   // caption sentences that only say something is missing
  // How each kind of action is written on the page, and the word that says it in an answer, where the plain id does not do.
  const ACTIONS = {
    airway_extubation: ["Extubation", "extubat"], airway_induction_paralytic: ["Induction agent or paralytic", "induction agent|paralytic"],
    albumin_volume_expander: ["Albumin or volume expander", "albumin|volume expander"], anticoag_antiplatelet: ["Anticoagulant or antiplatelet", "anticoag|antiplatelet"],
    antiviral_antifungal: ["Antiviral or antifungal", "antiviral|antifungal"], cardioversion_pacing: ["Cardioversion or pacing", "cardioversion|pacing"],
    insulin_glucose: ["Insulin or glucose", "insulin"], noninvasive_ventilation: ["Non-invasive ventilation", "non-?invasive"],
    nonopioid_analgesic: ["Non-opioid pain medicine", "non-?opioid"], opioid_analgesic: ["Opioid pain medicine", "(?:^|[^-n])opioid"],
    rate_rhythm_control: ["Rate or rhythm control", "(?:rate|rhythm)[^.\\n]{0,20}control"], respiratory_support_med: ["Respiratory medicine", "respiratory medic"],
    reversal_antidote: ["Reversal agent or antidote", "reversal|antidote"], sedative_anxiolytic: ["Sedative or anxiolytic", "sedat|anxiolytic"],
    inotrope_vasodilator: ["Inotrope or vasodilator", "inotrop|vasodilat"], infectious_test: ["Infection test", "infection test"], chest_xray: ["Chest X-ray", "chest x-?ray"],
    imaging_order: ["Imaging", "imaging"], ecg_order: ["ECG", "\\becg\\b"], echo_order: ["Echocardiogram", "echocardiogra"], eeg_order: ["EEG", "\\beeg\\b"],
    nebulizer_treatment: ["Nebulizer treatment", "nebuli"], fluid_bolus: ["Fluid bolus", "fluid bolus|\\bbolus\\b|iv fluids?"],
    oxygen_support: ["Oxygen support", "oxygen (?:support|therapy)|supplemental oxygen|high[- ]flow"], airway_procedure: ["Airway procedure", "airway procedure|intubat"],
    vasopressor: ["Vasopressor", "(?<!oral )vasopressor|\\bpressors?\\b"], oral_vasopressor: ["Oral vasopressor", "oral vasopressor|midodrine"],
    hemostatic_agent: ["Hemostatic agent", "hemostatic|tranexamic"], ventilator_management: ["Ventilator management", "ventilator"],
  };
  // Tests (an ECG, a blood culture, an X-ray) are among the predicted categories but are not something that is done for the
  // patient, so the page leaves them out: only treatments count as an action here.
  const treatments = (k) => k.sla.categories.filter((c) => c.need_type !== "diagnostic").sort((a, b) => b.probability - a.probability);
  // From this word on, an answer is about what is done next, not about what is already in the record.
  const ABOUT_NEXT = /predict|next (?:step|action|likely)|likely next|\baction|\*\*why/i;
  const NO_ACTION = /\bno (?:\w+ ){0,3}action|\bnot? (?:\w+ ){0,3}(?:predicted|needed)/i;
  const WORDS = { ecg: "ECG", eeg: "EEG", xray: "X-ray", iv: "IV", cbc: "CBC", ct: "CT" };
  const TABLE_KEYS = new Set(["patient_context", "past_actions_orders", "past_actions_orders_recent", "past_actions_orders_older", "past_resulted_labs"]);
  const CARE_UNITS = { CSRU: "Cardiac surgery recovery unit", MICU: "Medical ICU", SICU: "Surgical ICU", CCU: "Coronary care unit", TSICU: "Trauma surgical ICU" };

  // bedside-monitor colours, and how each waveform channel is named
  const TONE = { ecg: "#4ade80", pleth: "#38bdf8", resp: "#facc15", press: "#f87171", trend: "#c4b5fd" };
  const WAVES = { II: ["ECG II", "ecg"], I: ["ECG I", "ecg"], III: ["ECG III", "ecg"], V: ["ECG V", "ecg"], AVR: ["ECG aVR", "ecg"], AVF: ["ECG aVF", "ecg"],
    AVL: ["ECG aVL", "ecg"], MCL1: ["ECG MCL1", "ecg"], MCL: ["ECG MCL", "ecg"], PLETH: ["Pleth", "pleth"], RESP: ["Resp", "resp"],
    ABP: ["ABP", "press"], ART: ["ART", "press"], PAP: ["PAP", "press"], CVP: ["CVP", "press"] };
  const WAVE_ORDER = ["II", "PLETH", "RESP", "ABP", "ART", "V", "I", "III", "AVR", "AVF", "AVL", "MCL1", "MCL", "PAP", "CVP"];
  const TREND_ORDER = ["HR", "SpO2", "RR", "MAP", "SBP", "Temp", "Glucose"];
  const TILE_ORDER = ["MAP", "Temp", "HR", "SpO2", "RR", "Glucose", "CVP", "Perf"];
  const UNITS = { HR: "bpm", SpO2: "%", RR: "/min", SBP: "mmHg", DBP: "mmHg", MAP: "mmHg", CVP: "mmHg" };
  const SECONDS_ON_SCREEN = 6;

  // layout "pinned": the OpenSLA pane leaves the window and stays docked at the right of the page, full height,
  // while the page scrolls. "window" keeps it as the third pane of the window.
  if (CFG.layout === "pinned") {
    const dock = document.createElement("aside");
    dock.className = "dock";
    dock.setAttribute("aria-label", "OpenSLA");
    dock.append(document.querySelector(".agent"));
    document.querySelector("main").append(dock);
    document.body.classList.add("pinned");
    if (DROP) document.body.classList.add("drop");
  }

  const state = {
    health: null, manifest: null, cases: new Map(), visits: [], dataset: null, action: "all", limit: 12,
    caseId: null, kase: null, add: { codeact: false, sla: false }, chat: [], busy: false, abort: null,
    accessCode: "", session: null, gateNote: "", drawer: false, mode: "", mon: null,
    signals: false, processed: "", proc: null, reading: null,   // drop: signals on the monitor; the visit OpenSLA has processed; its progress
  };

  // ---------- small helpers ----------
  const $ = (sel) => document.querySelector(sel);
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) node.append(kid);
    return node;
  }
  function svg(tag, attrs, ...kids) {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    node.append(...kids);
    return node;
  }
  const ICONS = {
    play: "M7 4l13 8-13 8z", minus: "M5 12h14", check: "M5 12l5 5 9-10", cross: "M6 6l12 12M18 6L6 18",
    folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", inbox: "M12 4v10M8 10l4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3", pause: "M8 5v14M16 5v14", up: "M12 19V5M5 12l7-7 7 7", down: "M12 5v14M5 12l7 7 7-7", left: "M15 18l-6-6 6-6", right: "M9 18l6-6-6-6", close: "M6 6l12 12M18 6L6 18",
    end: "M5 4l10 8-10 8zM19 5v14", plus: "M12 5v14M5 12h14",
    file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
  };
  const icon = (name) => svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    svg("path", { d: ICONS[name] }));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const sentence = (s) => { const t = String(s).trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  const pretty = (id) => { if (ACTIONS[id]) return ACTIONS[id][0]; const s = String(id).split("_").map((w) => WORDS[w] || w).join(" "); return s.charAt(0).toUpperCase() + s.slice(1); };
  const initials = (s) => String(s).split(/\s+/).map((w) => w.charAt(0)).join("").toUpperCase();
  const fmtP = (p) => (p == null ? "n/a" : p.toFixed(2));
  const fmtT = (m) => (m === 0 ? "T0" : "T" + (m > 0 ? "+" : "−") + Math.abs(m) + " min");
  const fmtV = (v) => (Math.abs(v) >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
  const r1 = (x) => Math.round(x * 10) / 10;
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } },
  };
  const keep = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };

  // ---------- sign-in by email ----------
  // Supabase Auth sends a code to the visitor's email; the code gives a session, and each request carries its token.
  const auth = (() => {
    let refreshing = null;
    const where = () => state.health && state.health.email_signin;
    async function post(path, body) {
      const at = where();
      const res = await fetch(at.url.replace(/\/+$/, "") + "/auth/v1/" + path, {
        method: "POST", headers: { "Content-Type": "application/json", apikey: at.key }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data, text: String(data.msg || data.message || data.error_description || data.error || "") };
    }
    function save(data) {
      state.session = { access_token: data.access_token, refresh_token: data.refresh_token,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
        email: data.user && data.user.email, user_id: data.user && data.user.id };
      keep.set(SESSION_KEY, state.session);
    }
    function forget() { state.session = null; keep.set(SESSION_KEY, null); }
    /** Ask for a code. Resolves to "" when a code is on its way, else to what the visitor is told (NOT_APPROVED for an
        email without approved access). */
    async function send(email) {
      let r;
      // an email that carries a link instead of a code brings the visitor back to this page, signed in (see fromLink)
      const back = encodeURIComponent(location.origin + location.pathname + location.search);
      try { r = await post("otp?redirect_to=" + back, { email, create_user: true }); } catch (e) { return "The sign-in service is not reachable. Try again in a moment."; }
      if (r.status === 200) return "";
      if (/does not have approved access/i.test(r.text)) return NOT_APPROVED;
      if (/still under review/i.test(r.text)) return PENDING;
      // a code went to this address moments ago and is in the inbox: that is a send, not an error
      if (/only request this after|for security purposes/i.test(r.text)) return "";
      // the demo's own limits on codes come with a sentence for the visitor
      if (/^(A code was sent|Five codes|Ten codes|The demo has sent)/.test(r.text)) return r.text;
      if (/rate limit|too many/i.test(r.text) || r.status === 429) return "Too many sign-in emails were sent just now. Please try again in a few minutes.";
      if (r.status === 400 || r.status === 422) return /signups? not allowed|disabled/i.test(r.text) ? "Sign-up is closed right now." : "Check the email address and try again.";
      if (r.status === 504 || r.status === 408) return "The email server did not answer in time. Try again; if an email arrives, its code works.";
      return "The email could not be sent just now. Please try again in a moment.";
    }
    /** Exchange the code for a session. Resolves to "" when signed in, else to what the visitor is told. */
    async function verify(email, code) {
      let r;
      try { r = await post("verify", { type: "email", email, token: code }); } catch (e) { return "The sign-in service is not reachable. Try again in a moment."; }
      if (r.status === 200 && r.data.access_token) { save(r.data); keep.set(EMAIL_KEY, email); return ""; }
      if (r.status === 429) return "Too many tries. Wait a minute, then try again.";
      return "That code is not right or has expired. Check the email, or send a new code.";
    }
    /** The token for the next request, refreshed when it has less than a minute left. */
    async function token() {
      const s = state.session;
      if (!s) return "";
      if (s.expires_at - Date.now() / 1000 > 60 || !where()) return s.access_token;
      if (!refreshing) {
        refreshing = post("token?grant_type=refresh_token", { refresh_token: s.refresh_token })
          .then((r) => { if (r.status === 200 && r.data.access_token) save(r.data); else if (r.status >= 400 && r.status < 500) forget(); })
          .catch(() => { /* offline: the request goes with the old token */ })
          .finally(() => { refreshing = null; });
      }
      await refreshing;
      return state.session ? state.session.access_token : "";
    }
    /** The session in the address after a sign-in link was opened. Resolves to "" when signed in, else to what the visitor is told. */
    async function fromLink() {
      const p = new URLSearchParams(location.hash.slice(1));
      history.replaceState(null, "", location.pathname + location.search);
      if (!p.get("access_token")) return "That sign-in link has expired or was already used. Send a new code.";
      try {
        const at = where();
        const res = await fetch(at.url.replace(/\/+$/, "") + "/auth/v1/user", { headers: { apikey: at.key, Authorization: "Bearer " + p.get("access_token") } });
        const user = await res.json();
        if (!res.ok || !user.id) return "That sign-in link has expired or was already used. Send a new code.";
        save({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_at: Number(p.get("expires_at")) || 0,
          expires_in: Number(p.get("expires_in")) || 3600, user });
        keep.set(EMAIL_KEY, user.email);
        return "";
      } catch (e) {
        return "The sign-in service is not reachable. Try again in a moment.";
      }
    }
    return { send, verify, token, forget, fromLink };
  })();

  /** "61-year-old M; arrival=Self; chief_complaint="CHEST PAIN"." becomes who / what / where, for display. The backend
      sends "Patient" in place of age and sex; `hidden` says so. */
  function describe(summary) {
    const parts = String(summary || "").replace(/\.\s*$/, "").split(/;\s*/);
    const m = /^(\d+)(\+?)[-\s]year-old(?:\s+([MF])\b)?/i.exec(parts[0] || "");
    const person = m && m[3] ? (m[3].toUpperCase() === "M" ? "man" : "woman") : "patient";
    const lead = (parts[0] || "").includes("=") ? "" : parts[0] || "";
    const who = !m ? lead || "Patient" : m[2] ? sentence(person) + " aged " + m[1] + " or over" : m[1] + "-year-old " + person;
    const hidden = !m && (!lead || /^patient$/i.test(lead));
    const kv = {};
    for (const part of parts.slice(lead || m ? 1 : 0)) {
      const i = part.indexOf("=");
      if (i > 0) kv[part.slice(0, i).trim()] = part.slice(i + 1).trim().replace(/^"|"$/g, "");
    }
    const known = (v) => (v && !/not available/i.test(v) ? v : "");
    const where = known(kv.careunit) ? (CARE_UNITS[kv.careunit] || kv.careunit) : "";
    let what = known(kv.chief_complaint) ? sentence(kv.chief_complaint.replace(/\s*,\s*/g, ", ")) : "";
    if (!what && known(kv.admission_type)) what = sentence(kv.admission_type) + " admission";
    return { who, what, where, kv, hidden };
  }
  /** Where age and sex would be: a few grey pixels, so that a reader sees they were taken out. */
  const mosaic = () => el("span", { class: "mosaic", role: "img", "aria-label": "Age and sex hidden", title: "Age and sex are hidden" });

  async function api(path, options) {
    const opts = Object.assign({ headers: {} }, options);
    const token = state.session && path !== "/api/health" ? await auth.token() : "";
    if (token) opts.headers["Authorization"] = "Bearer " + token;
    else if (state.accessCode) opts.headers["X-Access-Code"] = state.accessCode;
    const res = await fetch(API + path, opts);
    if (res.status === 401) {
      if (token) auth.forget();
      throw Object.assign(new Error("access code required"), { code: 401 });
    }
    // signed in, but the email has no approved access (yet, or any more): the session stays, the sign-in card says why
    if (res.status === 403 && token && (await res.clone().json().catch(() => ({}))).error === "access_not_approved") {
      state.gateNote = NOT_APPROVED;
      throw Object.assign(new Error("access not approved"), { code: 401 });
    }
    return res;
  }
  async function getJson(path) {
    const res = await api(path);
    if (!res.ok) throw Object.assign(new Error("request failed"), { code: res.status });
    return res.json();
  }

  // ---------- the monitor ----------
  // Two switches decide what is drawn: the horizon (the last seconds, or the whole history window) and the kind
  // of signal (waveforms, or the numeric vital signs). In the whole-window view, dragging across a stretch of
  // time zooms into it; the waveforms are then drawn from every recorded sample, fetched on demand.
  const LOCAL_MIN = 5;
  const scene = (() => {
    const scope = $("#scope"), canvas = $("#traces"), ctx = canvas.getContext("2d"), chans = $("#channels");
    const box = el("div", { class: "sel", hidden: true });
    scope.append(box);
    const X0 = 14;
    let w = 0, h = 0, raf = 0, onscreen = true, born = 0, hist = 30, sample = false, zoom = null, onChange = () => {};
    let focus = null, hover = null, onSpan = () => {};             // the one channel shown alone, and the moment under the pointer
    let hl = null;                                                 // the lanes a sentence of OpenSLA's reading speaks of, while it is pointed at
    const mini = DROP ? el("canvas", { class: "mini", "aria-hidden": "true", hidden: true }) : null;
    const cross = DROP ? el("div", { class: "cross", hidden: true }, el("span", {})) : null;
    if (DROP) { scope.append(cross); $(".mon-body").after(mini); }
    let sets = { wave: [], num: [] };
    // Every visit starts the same way: the last ten seconds of the waveforms, held still on their time grid.
    const view = { horizon: DROP ? "full" : "local", kind: "wave", paused: true, notes: false };
    const kind = () => (sample ? "wave" : view.kind), horizon = () => (sample ? "local" : view.horizon);
    const moving = () => !REDUCE && kind() === "wave" && horizon() === "local" && (sample || !view.paused);
    const lanes = () => { const all = sets[kind()]; return focus && all.includes(focus) ? [focus] : all; };
    /** The stretch of time on screen in the whole-window view, in seconds relative to T0. */
    function span() {
      if (!zoom) return [-hist * 60, 0];
      if (kind() !== "num" || zoom[1] - zoom[0] >= 180) return zoom;
      // numeric vital signs come about once a minute: never show less than three minutes of them
      const a = Math.min(-180, Math.max(-hist * 60, (zoom[0] + zoom[1]) / 2 - 90));
      return [a, a + 180];
    }
    const X1 = () => w - 10;

    // Playing the local waveform view replays the recording itself, from its first sample to T0, in real time.
    // `at` is the moment at the right edge of the screen, in seconds relative to T0: 0 is the still view at T0.
    let at = 0, restart = false, lastTick = 0, snap = true, told = null, onTime = () => {};
    const canReplay = () => !sample && sets.wave.length > 0 && sets.wave.every((L) => L.full);
    const loaded = () => sets.wave.every((L) => L.raw);
    const localSecs = () => (sets.wave[0] ? sets.wave[0].n / sets.wave[0].fs : 10);
    const here = () => (hover != null ? Math.round(hover) : kind() === "wave" && horizon() === "local" ? Math.round(at) : 0);
    /** Where the recording begins: the first moment any channel has a sample. */
    function firstSample() {
      let first = 0;
      for (const L of sets.wave) {
        const f = L.full, raw = L.raw;
        let i = 0;
        while (i < f.n && raw[i] === f.missing) i++;
        if (i < f.n) first = Math.min(first, f.start_s + i / f.fs);
      }
      return first;
    }
    /** The flag on the right edge and the numbers beside the waves, as of the moment at that edge. */
    function tell(force) {
      const sec = here();
      if (sec === told && !force) return;
      told = sec;
      $("#vitals").dataset.flag = sec < 0 ? clock(sec) : "T0";
      for (const L of lanes()) if (L.bigNode && L.bigNode.isConnected) L.bigNode.textContent = sec < 0 && L.bigAt ? L.bigAt(sec / 60) : L.big;
      if (!sample) onTime(sec);
    }

    function layout() {
      const dpr = window.devicePixelRatio || 1;
      w = scope.clientWidth; h = scope.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(performance.now());
    }

    const gridStyle = () => { ctx.font = "10px 'Geist Mono', ui-monospace, monospace"; ctx.textBaseline = "bottom"; ctx.lineWidth = 1; ctx.strokeStyle = "#fff"; ctx.fillStyle = "#fff"; };
    /** Vertical time lines for the local views, labelled back from T0 at the right edge. */
    function grid(x0, x1, total, step, unit) {
      gridStyle();
      for (let i = 1; i * step <= total + 1e-9; i++) {
        const x = Math.round(x1 - (i * step / total) * (x1 - x0)) + 0.5;
        ctx.globalAlpha = i % 2 ? 0.07 : 0.15;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        if (i % 2 === 0 && x > x0 + 24) { ctx.globalAlpha = 0.5; ctx.fillText("−" + i * step + unit, x + 4, h - 4); }
      }
      ctx.globalAlpha = 1;
    }
    const clock = (s) => { const v = Math.round(-s); return "−" + (v < 60 ? v + " s" : v % 60 === 0 ? v / 60 + " min" : Math.floor(v / 60) + ":" + String(v % 60).padStart(2, "0")); };
    /** Vertical time lines for any stretch [a, b] of the window, at a round step, labelled with the time before T0. */
    function timeGrid(x0, x1, a, b) {
      const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => (b - a) / s <= 8) || 600;
      gridStyle();
      for (let s = Math.ceil(a / step) * step; s < b - 1e-9; s += step) {
        const x = Math.round(x0 + ((s - a) / (b - a)) * (x1 - x0)) + 0.5;
        if (x < x0 + 2) continue;
        ctx.globalAlpha = 0.12;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        if (x > x0 + 20 && x < x1 - 46) { ctx.globalAlpha = 0.5; ctx.fillText(clock(s), x + 4, h - 4); }
      }
      ctx.globalAlpha = 1;
    }

    /** Undo the scrambling of a waveform response (see scramble in the backend). */
    async function clear(buf, seed) {
      const key = new DataView(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)));
      let [x, y, z, w] = [0, 4, 8, 12].map((i) => key.getUint32(i, true));
      const out = new Uint32Array(Math.ceil(buf.byteLength / 4));
      new Uint8Array(out.buffer).set(new Uint8Array(buf));
      for (let i = 0; i < out.length; i++) {
        const t = x ^ (x << 11);
        x = y; y = z; z = w;
        w = (w ^ (w >>> 19) ^ t ^ (t >>> 8)) >>> 0;
        out[i] ^= w;
      }
      return out.buffer.slice(0, buf.byteLength);
    }
    /** The body of a response, telling how many bytes have arrived. */
    async function readAll(res, onBytes) {
      if (!onBytes || !res.body) return res.arrayBuffer();
      const reader = res.body.getReader(), parts = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        parts.push(value); size += value.length; onBytes(size);
      }
      const out = new Uint8Array(size);
      let pos = 0;
      for (const part of parts) { out.set(part, pos); pos += part.length; }
      return out.buffer;
    }
    /** Fetch every sample of one channel, once, and redraw when it is here. */
    function want(L, onBytes) {
      if (!L.full || L.raw) return Promise.resolve();
      if (!L.loading) L.loading = api(L.url + "?v=2").then((res) => (res.ok ? readAll(res, onBytes) : Promise.reject(new Error("no waveform"))))
        .then((buf) => clear(buf, (state.session ? state.session.user_id : state.accessCode) + "|" + L.seed))
        .then((buf) => { L.raw = new Int16Array(buf); L.loading = null; if (lanes().includes(L)) layout(); })
        .catch(() => { L.loading = null; L.full = null; if (lanes().includes(L)) layout(); });
      return L.loading;
    }
    const wantAll = () => { if (!sample && kind() === "wave" && horizon() === "full") sets.wave.forEach((L) => want(L)); };

    /** One channel from every recorded sample, over [a, b] seconds. */
    function drawSamples(L, a, b, x0, wide, cy, amp) {
      const f = L.full, raw = L.raw, i0 = Math.max(0, Math.floor((a - f.start_s) * f.fs)), i1 = Math.min(f.n - 1, Math.ceil((b - f.start_s) * f.fs));
      if (i1 <= i0) return;
      let lo = 32767, hi = -32767;
      for (let i = i0; i <= i1; i++) { const v = raw[i]; if (v === f.missing) continue; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi < lo) return;
      const mid = (lo + hi) / 2, half = (hi - lo) / 2 || 1, y = (v) => cy - ((v - mid) / half) * amp;
      const xOf = (i) => x0 + ((f.start_s + i / f.fs - a) / (b - a)) * wide;
      ctx.strokeStyle = L.color;
      if ((i1 - i0) / wide <= 3) {                                 // few samples per pixel: the trace itself
        let pen = false;
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const v = raw[i];
          if (v === f.missing) { pen = false; continue; }
          if (pen) ctx.lineTo(xOf(i), y(v)); else { ctx.moveTo(xOf(i), y(v)); pen = true; }
        }
        ctx.globalAlpha = 0.2; ctx.lineWidth = 6; ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.stroke();
        return;
      }
      const fine = DROP ? Math.max(1, window.devicePixelRatio || 1) : 1;
      const cols = Math.max(1, Math.floor(wide * fine));            // many samples per pixel: lowest to highest in each pixel column
      ctx.globalAlpha = 0.9; ctx.lineWidth = 1 / fine;
      ctx.beginPath();
      for (let c = 0; c < cols; c++) {
        const j0 = i0 + Math.floor((c / cols) * (i1 - i0)), j1 = i0 + Math.floor(((c + 1) / cols) * (i1 - i0));
        let mn = 32767, mx = -32767;
        for (let i = j0; i <= j1; i++) { const v = raw[i]; if (v === f.missing) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
        if (mx < mn) continue;
        const x = x0 + (c + 0.5) / fine;
        ctx.moveTo(x, y(mx)); ctx.lineTo(x, y(mn) + 0.8);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    /** One channel from its 2-second summary (lowest and highest value per bin), over [a, b] seconds. */
    function drawBins(L, a, b, x0, wide, cy, amp) {
      const ov = L.overview;
      if (!ov) return;
      const n = ov.lo.length, i0 = Math.max(0, Math.floor((a - ov.start_s) / ov.bin_s)), i1 = Math.min(n - 1, Math.ceil((b - ov.start_s) / ov.bin_s));
      let lo = Infinity, hi = -Infinity;
      for (let i = i0; i <= i1; i++) if (ov.lo[i] != null) { if (ov.lo[i] < lo) lo = ov.lo[i]; if (ov.hi[i] > hi) hi = ov.hi[i]; }
      if (hi < lo) return;
      const mid = (lo + hi) / 2, half = (hi - lo) / 2 || 1, y = (v) => cy - ((v - mid) / half) * amp;
      const x = (i) => Math.min(x0 + wide, Math.max(x0, x0 + ((ov.start_s + (i + 0.5) * ov.bin_s - a) / (b - a)) * wide));
      ctx.beginPath();
      for (let i = i0; i <= i1;) {
        if (ov.lo[i] == null) { i++; continue; }
        let j = i;
        while (j <= i1 && ov.lo[j] != null) j++;
        ctx.moveTo(x(i), y(ov.hi[i]));
        for (let q = i + 1; q < j; q++) ctx.lineTo(x(q), y(ov.hi[q]));
        for (let q = j - 1; q >= i; q--) ctx.lineTo(x(q), y(ov.lo[q]) + 0.7);
        ctx.closePath();
        i = j;
      }
      ctx.globalAlpha = 0.85; ctx.fillStyle = L.color; ctx.fill(); ctx.globalAlpha = 1;
    }

    /** One channel at the playback position: the stretch of the recording that ends at `at`, from every sample. */
    function drawAt(L, secs, x1, wide, cy, amp, live, dt) {
      const f = L.full, raw = L.raw, pps = wide / secs;
      const i0 = Math.max(0, Math.ceil((at - secs - f.start_s) * f.fs)), i1 = Math.min(f.n - 1, Math.floor((at - f.start_s) * f.fs));
      let lo = 32767, hi = -32767;
      for (let i = i0; i <= i1; i++) { const v = raw[i]; if (v === f.missing) continue; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi < lo) return null;
      // the gain follows what is on screen: exactly when held still, eased while playing so the trace does not jump
      if (!live || snap || L.lo == null) { L.lo = lo; L.hi = hi; }
      else {
        const ease = (cur, target, widen) => cur + (target - cur) * (1 - Math.exp(-dt / (widen ? 0.12 : 1.2)));
        L.lo = ease(L.lo, lo, lo < L.lo); L.hi = ease(L.hi, hi, hi > L.hi);
      }
      const mid = (L.lo + L.hi) / 2, half = (L.hi - L.lo) / 2 || 1;
      let pen = false, endY = null, endI = -1;
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const v = raw[i];
        if (v === f.missing) { pen = false; continue; }
        const x = x1 + (f.start_s + i / f.fs - at) * pps, y = cy - Math.max(-1.25, Math.min(1.25, (v - mid) / half)) * amp;
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        endY = y; endI = i;
      }
      ctx.strokeStyle = L.color;
      ctx.globalAlpha = 0.2; ctx.lineWidth = 6; ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.stroke();
      return endI >= i1 - 2 ? endY : null;                         // the bead only where the trace reaches the edge
    }

    /** The bead where a trace meets the right edge; it pulses while the trace moves (t < 0: held still). */
    function bead(x, y, color, t) {
      const pulse = t < 0 ? 0 : (t % 1.6) / 1.6;
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.globalAlpha = 0.5 * (1 - pulse); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 3.5 + pulse * 8, 0, 6.2832); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, 6.2832); ctx.fill();
    }

    function draw(now) {
      const t = (now - born) / 1000, x0 = X0, x1 = X1(), wide = x1 - x0, list = lanes(), full = horizon() === "full";
      const local = !full && kind() === "wave", dt = Math.min(0.5, Math.max(0, (now - lastTick) / 1000));   // real time, but no leap after the page was away
      lastTick = now;
      let ended = false;
      if (local && canReplay() && (restart || at < 0)) {
        if (!loaded()) sets.wave.forEach((L) => want(L));                    // the still view stays until the samples are here
        else {
          if (restart) { restart = false; snap = true; at = Math.min(0, firstSample() + localSecs()); }
          if (moving()) at += dt;
          if (at >= 0) { at = 0; ended = !view.paused; view.paused = true; }   // played through: the still view at T0
        }
      }
      const rec = local && at < 0 && canReplay() && loaded();        // drawn from the recording, at the playback position
      const live = moving() && (rec || !canReplay());                // the trace is moving
      const appear = live && !rec ? Math.min(1, t / 0.9) : 1;
      ctx.clearRect(0, 0, w, h);
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      if (!list.length) {
        ctx.globalAlpha = 0.5; ctx.fillStyle = "#fff"; ctx.font = "13px 'Geist', sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(kind() === "wave" ? "No waveform in this window" : "No numeric signal in this window", w / 2, h / 2);
        ctx.textAlign = "start"; ctx.globalAlpha = 1;
        return;
      }
      const [a, b] = full ? span() : [-LOCAL_MIN * 60, 0];
      if (full) timeGrid(x0, x1, a, b);
      else if (kind() === "num") grid(x0, x1, LOCAL_MIN, 1, " min");
      else if (rec) timeGrid(x0, x1, at - localSecs(), at);
      else if (!live) grid(x0, x1, list[0].n / list[0].fs, 1, " s");

      for (const L of list) {
        const cy = L.y * h, amp = L.amp * h;
        if (kind() === "num") {                                    // numeric vital signs: the recorded points, joined
          const seen = L.series.map((pts) => pts.filter((p) => p[0] * 60 >= a - 1e-6 && p[0] * 60 <= b + 1e-6));
          let lo = Infinity, hi = -Infinity;
          for (const pts of seen) for (const p of pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
          const mid = (lo + hi) / 2, half = Math.max((hi - lo) / 2, Math.abs(mid) * 0.03, 1e-6);
          const px = (p) => x0 + ((p[0] * 60 - a) / (b - a)) * wide, py = (p) => cy - ((p[1] - mid) / half) * amp * 0.8;
          ctx.strokeStyle = L.color; ctx.fillStyle = L.color;
          for (const pts of seen) {
            ctx.beginPath();
            pts.forEach((p, i) => { if (i) ctx.lineTo(px(p), py(p)); else ctx.moveTo(px(p), py(p)); });
            ctx.globalAlpha = 0.2; ctx.lineWidth = 6; ctx.stroke();
            ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.stroke();
            for (const p of pts) { ctx.beginPath(); ctx.arc(px(p), py(p), 2.4, 0, 6.2832); ctx.fill(); }
          }
          continue;
        }
        if (full) {                                                // a waveform over the window, or the stretch zoomed into
          if (L.raw) drawSamples(L, a, b, x0, wide, cy, amp);
          else if (!L.full || DROP) drawBins(L, a, b, x0, wide, cy, amp);
          continue;
        }
        if (rec) {
          const endY = drawAt(L, localSecs(), x1, wide, cy, amp, live, dt);
          if (endY != null) bead(x1, endY, L.color, live ? t : -1);
          continue;
        }
        // the last seconds before T0: held still exactly as recorded, or looped where there is no full recording
        const secs = live ? SECONDS_ON_SCREEN : L.n / L.fs, T = live ? t + L.phase : L.n / L.fs, pps = wide / secs;
        const first = Math.floor((T - secs) * L.fs), last = live ? Math.floor(T * L.fs) : L.n - 1, data = live ? L.loop : L.flat || L.loop;
        let pen = false, endY = null;
        ctx.beginPath();
        for (let i = first; i <= last; i++) {
          const v = data[((i % L.n) + L.n) % L.n];
          if (v !== v) { pen = false; continue; }
          const x = x1 + (i / L.fs - T) * pps;
          if (x < x0) continue;
          const y = cy - v * amp;
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
          endY = y;
        }
        ctx.strokeStyle = L.color;
        ctx.globalAlpha = appear * 0.2; ctx.lineWidth = 6; ctx.stroke();
        ctx.globalAlpha = appear; ctx.lineWidth = 1.6; ctx.stroke();
        if (endY != null && appear === 1) bead(x1, endY, L.color, live ? t : -1);
      }
      ctx.globalAlpha = 1;
      if (hl) {
        const half = (0.94 / list.length / 2) * h;
        ctx.fillStyle = "rgba(10,11,14,.72)";
        for (const L of list) if (!hl.includes(L)) ctx.fillRect(0, L.y * h - half, w, 2 * half);
      }
      if (DROP) drawMini(full);
      if (rec) snap = false;
      tell();
      if (ended) onChange();
      if (!live) return;
      ctx.globalCompositeOperation = "destination-out";            // scrolling: older signal fades out at the left
      const fade = ctx.createLinearGradient(x0 - 8, 0, x0 + 60, 0);
      fade.addColorStop(0, "rgba(0,0,0,1)"); fade.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = fade; ctx.fillRect(0, 0, x0 + 60, h);
      ctx.globalCompositeOperation = "source-over";
    }

    /** The whole window in one strip under the traces, with the stretch on screen marked. */
    function drawMini(full) {
      const on = full && !sample && kind() === "wave" && sets.wave.length > 0;
      if (mini.hidden === on) mini.hidden = !on;
      if (!on) return;
      const dpr = window.devicePixelRatio || 1, mw = mini.clientWidth, mh = mini.clientHeight, c = mini.getContext("2d");
      if (mini.width !== Math.round(mw * dpr)) { mini.width = Math.round(mw * dpr); mini.height = Math.round(mh * dpr); }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, mw, mh);
      const L = lanes()[0], ov = L.overview, wide = X1() - X0, xOf = (s) => X0 + ((s + hist * 60) / (hist * 60)) * wide;
      if (ov) {
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < ov.lo.length; i++) if (ov.lo[i] != null) { if (ov.lo[i] < lo) lo = ov.lo[i]; if (ov.hi[i] > hi) hi = ov.hi[i]; }
        const y = (v) => mh - 5 - ((v - lo) / (hi - lo || 1)) * (mh - 10);
        c.strokeStyle = L.color; c.globalAlpha = 0.55; c.lineWidth = 1; c.beginPath();
        for (let i = 0; i < ov.lo.length; i++) if (ov.lo[i] != null) { const x = xOf(ov.start_s + (i + 0.5) * ov.bin_s); c.moveTo(x, y(ov.hi[i])); c.lineTo(x, y(ov.lo[i]) + 0.8); }
        c.stroke();
      }
      const [a, b] = span(), xa = xOf(a), xb = Math.max(xOf(b), xa + 4);
      c.globalAlpha = 1;
      c.fillStyle = "rgba(10,11,14,.6)";
      c.fillRect(0, 0, xa, mh); c.fillRect(xb, 0, mw - xb, mh);
      c.strokeStyle = "rgba(255,255,255,.75)";
      c.strokeRect(xa + 0.5, 0.5, xb - xa - 1, mh - 1);
    }

    function tick(now) {
      raf = 0;
      if (!onscreen || document.hidden) return;
      draw(now);
      if (moving()) raf = requestAnimationFrame(tick);
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

    /** Lay the current lanes out: a small label on each, and its number in the column on the right, level with it. */
    function relabel() {
      const list = lanes(), n = list.length || 1;
      if (hl) { hl = hl.filter((L) => list.includes(L)); if (!hl.length) hl = null; }
      const canZoom = !sample && horizon() === "full";
      list.forEach((L, i) => { L.y = 0.03 + ((i + 0.5) / n) * 0.94; L.amp = DROP && n < 3 ? 0.36 / n : Math.min(0.16, 0.34 / n); });
      const tag = (L) => ({ class: "ch", style: "--y:" + L.y + ";--a:" + L.amp + ";--c:" + L.color });
      chans.replaceChildren(...list.map((L) => Object.assign(!DROP || sample ? el("div", tag(L), L.name)
        : el("button", Object.assign(tag(L), { type: "button", "aria-pressed": String(focus === L), title: focus === L ? "Show all channels" : "Show only " + L.name,
          onclick: () => { focus = focus === L ? null : L; hover = null; relabel(); layout(); } }), L.name), { lane: L })));
      // what OpenSLA read from a lane, beside its name: the first sentence, and all of them on hover
      if (DROP && !sample && view.notes) for (const L of list) if (L.notes && L.notes.length) {
        const label = [...chans.children].find((c) => c.lane === L);
        const note = el("div", { class: "note", tabindex: "0", style: tag(L).style },
          el("span", { class: "mark", "aria-hidden": "true" }), el("div", {}, L.notes.map((n) => el("p", {}, ...n.nodes()))));
        note.addEventListener("pointerenter", () => mark([L]));
        note.addEventListener("pointerleave", () => mark(null));
        note.addEventListener("click", () => note.classList.toggle("open"));
        note.lane = L;
        chans.append(note);
        const left = label ? label.offsetLeft + label.offsetWidth + 6 : 12;
        note.style.left = left + "px";
        note.style.maxWidth = "min(560px, calc(100% - " + (left + 10) + "px))";
      }
      dim();
      $("#vitals").replaceChildren(...list.filter((L) => L.big).map((L) => el("div", { class: "vital", style: "--y:" + L.y + ";--c:" + L.color },
        L.label && L.label !== L.name ? el("span", {}, L.label) : null, (L.bigNode = el("b", {}, L.big)), L.unit ? el("em", {}, L.unit) : null)));
      scope.classList.toggle("pick", canZoom);
      $("#vitals").classList.toggle("zoomed", canZoom && !!zoom);   // the right edge is T0 only while not zoomed in
      wantAll();
      tell(true);
    }
    /** Bring forward the lanes a sentence speaks of (null: all of them again). */
    function mark(list) {
      const on = list ? lanes().filter((L) => list.includes(L)) : null;
      hl = on && on.length ? on : null;
      dim();
      draw(performance.now());
    }
    function dim() { for (const node of chans.children) node.classList.toggle("dim", !!hl && !hl.includes(node.lane)); }
    function show(next, minutes, isSample) {
      hl = null;
      sets = next; hist = minutes || 30; sample = !!isSample; zoom = null; focus = null; hover = null;
      at = 0; restart = !view.paused; snap = true;                 // still playing from the last patient: start this one over
      relabel();
      born = performance.now();
      layout();
      kick();
      onChange();
    }
    function setView(patch) {
      const was = view.paused;
      hover = null;
      if (patch.kind && patch.kind !== view.kind) focus = null;
      Object.assign(view, patch);
      if (was && !view.paused && at >= 0) restart = true;          // play at T0 starts the recording from its beginning
      if (view.paused) restart = false;
      snap = true;
      if (view.horizon !== "full") zoom = null;
      relabel();
      born = performance.now() - 2000;                             // no fade-in on a switch
      layout();
      kick();
    }
    /** Leave the playback and go back to the still view at T0. */
    function toEnd() {
      at = 0; restart = false; view.paused = true;
      relabel();
      layout();
      onChange();
    }
    function setZoom(next) {
      zoom = next;
      relabel();
      layout();
      onChange();
    }

    // drag across a stretch of time in the whole-window view to zoom into it; double-click to go back out
    // with the drop area: a drag zooms in again from any zoomed view, the wheel zooms around the pointer, and the strip
    // underneath or a sideways scroll moves the stretch that is zoomed into
    const LEAST = 2;
    function glide(a, b) {
      const all = hist * 60, s = Math.max(kind() === "num" ? 180 : LEAST, b - a), was = !!zoom;
      if (s >= all - 0.01) { if (zoom) setZoom(null); return; }
      const from = Math.max(-all, Math.min(-s, a));
      zoom = [from, from + s];
      if (!was) { relabel(); onChange(); } else onSpan();
      kick();
    }
    function scale(f, mid) {
      const [a, b] = span(), m = mid == null ? (a + b) / 2 : mid, from = m - (m - a) * f;
      glide(from, from + (b - a) * f);
    }
    if (DROP) {
      const inFull = () => !sample && horizon() === "full" && lanes().length > 0;
      const lose = () => { if (hover == null) return; hover = null; cross.hidden = true; $("#vitals").classList.toggle("zoomed", inFull() && !!zoom); tell(true); };
      scope.addEventListener("wheel", (ev) => {
        if (!inFull() || ev.ctrlKey) return;
        if (Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) {           // sideways: move along the recording
          if (!zoom) return;
          ev.preventDefault();
          const [a, b] = span(), d = (ev.deltaX / (X1() - X0)) * (b - a);
          return glide(a + d, b + d);
        }
        if (ev.deltaY > 0 && !zoom) return;                       // nothing further out: let the page scroll
        ev.preventDefault();
        scale(Math.exp(Math.max(-0.5, Math.min(0.5, ev.deltaY * 0.0022))), timeAt(ev.clientX - scope.getBoundingClientRect().left));
      }, { passive: false });
      scope.addEventListener("pointermove", (ev) => {
        if (!inFull() || drag || ev.pointerType === "touch") return lose();
        const x = ev.clientX - scope.getBoundingClientRect().left;
        if (x < X0 || x > X1()) return lose();
        hover = Math.min(0, timeAt(x));
        cross.hidden = false;
        cross.style.left = x + "px";
        cross.classList.toggle("flip", x > w - 80);
        cross.firstChild.textContent = clock(hover);
        $("#vitals").classList.add("zoomed");                     // the numbers are those of the moment under the pointer, not of T0
        tell();
      });
      scope.addEventListener("pointerleave", lose);
      let grab = null;
      const moment = (ev) => { const r = mini.getBoundingClientRect(); return -hist * 60 + Math.min(1, Math.max(0, (ev.clientX - r.left - X0) / (X1() - X0))) * hist * 60; };
      mini.addEventListener("pointerdown", (ev) => {
        const s = moment(ev), [a, b] = span();
        mini.setPointerCapture(ev.pointerId);
        grab = zoom && s >= a && s <= b ? { move: s - a, len: b - a } : { from: s };
        ev.preventDefault();
      });
      mini.addEventListener("pointermove", (ev) => {
        if (!grab) return;
        const s = moment(ev);
        if (grab.len) glide(s - grab.move, s - grab.move + grab.len);
        else if (Math.abs(s - grab.from) > 5) glide(Math.min(s, grab.from), Math.max(s, grab.from));
      });
      const letGo = () => { grab = null; };
      mini.addEventListener("pointerup", letGo);
      mini.addEventListener("pointercancel", letGo);
    }

    let drag = null;
    const timeAt = (x) => { const [a, b] = span(); return a + ((Math.min(X1(), Math.max(X0, x)) - X0) / (X1() - X0)) * (b - a); };
    scope.addEventListener("pointerdown", (ev) => {
      if (sample || horizon() !== "full" || ev.button !== 0) return;
      if (DROP && ev.target.closest(".ch, .note")) return;
      drag = { left: scope.getBoundingClientRect().left };
      drag.x = ev.clientX - drag.left;
      scope.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    scope.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      const x = ev.clientX - drag.left, lo = Math.max(X0, Math.min(drag.x, x)), hi = Math.min(X1(), Math.max(drag.x, x));
      box.hidden = hi - lo < 4;
      box.style.left = lo + "px"; box.style.width = (hi - lo) + "px";
    });
    const drop = (ev) => {
      if (!drag) return;
      const x = ev.clientX - drag.left, lo = Math.min(drag.x, x), hi = Math.max(drag.x, x);
      drag = null; box.hidden = true;
      if (hi - lo < 8) return;
      const a = timeAt(lo), b = timeAt(hi);
      if (DROP) glide(a, b);                                       // never closer than two seconds (three minutes for numbers)
      else if (b - a >= 0.5) setZoom([a, b]);
    };
    scope.addEventListener("pointerup", drop);
    scope.addEventListener("pointercancel", () => { drag = null; box.hidden = true; });
    scope.addEventListener("dblclick", () => { if (zoom) setZoom(null); });

    new ResizeObserver(() => { layout(); kick(); }).observe(scope);
    new IntersectionObserver((entries) => { onscreen = entries[0].isIntersecting; if (onscreen) kick(); }).observe(scope);
    document.addEventListener("visibilitychange", kick);
    return { show, setView, toEnd, view, clock, want, scale, mark, set onSpan(fn) { onSpan = fn; }, get zoom() { return zoom && span(); }, resetZoom() { setZoom(null); },
      get time() { return here(); }, get replaying() { return canReplay() && (restart || at < 0); },
      set onChange(fn) { onChange = fn; }, set onTime(fn) { onTime = fn; } };
  })();

  /** Normalise samples to [-1, 1] and make the end run smoothly into the start, so the trace can loop. */
  function loopOf(values, asRecorded) {
    const n = values.length, out = new Float32Array(n);
    let lo = Infinity, hi = -Infinity;
    for (const v of values) if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const mid = (lo + hi) / 2, half = (hi - lo) / 2 || 1;
    for (let i = 0; i < n; i++) out[i] = values[i] == null ? NaN : (values[i] - mid) / half;
    if (asRecorded) return out;                                    // for the still view: nothing smoothed
    const blend = Math.min(40, n >> 3), start = out[0], end = out[n - 1];
    if (start === start && end === end && Math.abs(end - start) > 0.08) for (let j = 0; j < blend; j++) {
      const i = n - blend + j, a = (j + 1) / blend;
      if (out[i] === out[i]) out[i] = out[i] * (1 - a) + start * a;
    }
    return out;
  }
  function lastOf(nums, name) {
    const s = nums && nums[name];
    return s && s.points.length ? s.points[s.points.length - 1][1] : null;
  }

  /** One reading per vital sign and moment. Where two sources recorded the same moment, the device reading is kept: a
      mean pressure worked out from the cuff pressures, (SBP + 2 DBP) / 3, gives way to the measured one. */
  function oneReading(nums) {
    const out = {}, at = (name, t) => { const q = nums[name] && nums[name].points.find((r) => r[0] === t); return q ? q[1] : null; };
    for (const [name, s] of Object.entries(nums)) {
      const by = new Map();
      for (const [t, v] of s.points) { if (!by.has(t)) by.set(t, []); by.get(t).push(v); }
      if (by.size === s.points.length) { out[name] = s; continue; }
      out[name] = Object.assign({}, s, { points: [...by].map(([t, vs]) => {
        const sbp = at("SBP", t), dbp = at("DBP", t), calc = /MAP/.test(name) && sbp != null && dbp != null ? (sbp + 2 * dbp) / 3 : null;
        const measured = vs.filter((v) => calc == null || Math.abs(v - calc) > 0.05);
        const pool = measured.length ? measured : vs;
        return [t, pool.find((v) => Number.isInteger(v)) ?? pool[pool.length - 1]];
      }) });
    }
    return out;
  }

  /** What the monitor can show for one decision point: waveform lanes, numeric lanes, and the vital signs without a wave. */
  function monitorOf(k) {
    const p = k.profile, nums = oneReading(p.numerics || {}), used = new Set(), small = window.innerWidth < 780;
    const points = (name) => (nums[name] ? nums[name].points : []);
    const num = (name) => { const v = lastOf(nums, name); return v == null ? "" : fmtV(v); };
    /** A vital sign as the monitor would show it at a moment (minutes relative to T0): the latest value up to then. */
    const numAt = (name, m) => { let best = null; for (const q of points(name)) if (q[0] <= m + 1e-6 && (!best || q[0] >= best[0])) best = q; return best ? fmtV(best[1]) : "--"; };
    const rank = (name) => { const i = WAVE_ORDER.indexOf(name); return i < 0 ? 99 : i; };
    const usable = Object.entries(p.waveforms || {}).filter(([, wv]) => wv.strip && wv.strip.values
      && wv.strip.values.filter((v) => v != null).length > wv.strip.values.length / 2).sort((a, b) => rank(a[0]) - rank(b[0]));
    const wave = [];
    for (const [name, wv] of usable.slice(0, small ? 3 : 4)) {
      const [label, tone] = WAVES[name] || [name, "press"];
      let big = "", unit = "", numLabel = "", bigAt = null;
      if (tone === "ecg" && !used.has("HR")) { big = num("HR"); unit = "bpm"; numLabel = "HR"; used.add("HR"); bigAt = (m) => numAt("HR", m); }
      else if (tone === "pleth") { big = num("SpO2"); unit = "%"; numLabel = "SpO2"; used.add("SpO2"); bigAt = (m) => numAt("SpO2", m); }
      else if (tone === "resp") { big = num("RR"); unit = "/min"; numLabel = "RR"; used.add("RR"); bigAt = (m) => numAt("RR", m); }
      else if ((name === "ABP" || name === "ART") && lastOf(nums, "SBP") != null && lastOf(nums, "DBP") != null) {
        big = num("SBP") + "/" + num("DBP"); unit = "mmHg"; numLabel = name; used.add("SBP").add("DBP");
        bigAt = (m) => numAt("SBP", m) + "/" + numAt("DBP", m);
      }
      wave.push({ name: label, code: name, tone, label: numLabel, big, bigAt, unit: big ? unit : "", color: TONE[tone], loop: loopOf(wv.strip.values), flat: loopOf(wv.strip.values, true),
        n: wv.strip.values.length, fs: wv.strip.fs, phase: 0, overview: wv.overview || null,
        full: wv.full || null, seed: k.case_id + "|" + name, url: "/api/wave/" + encodeURIComponent(k.case_id) + "/" + encodeURIComponent(name) });
    }

    const numeric = [], taken = new Set();
    const tone = (name) => (name === "HR" ? TONE.ecg : name === "SpO2" ? TONE.pleth : name === "RR" ? TONE.resp : /BP|MAP|CVP|PAP/.test(name) ? TONE.press : TONE.trend);
    const lane = (name, label, series, big, unit) => {
      taken.add(name);
      if (numeric.length < (small ? 4 : 6) && series.some((s) => s.length)) numeric.push({ name: label, label, big, unit, color: tone(name), series,
        bigAt: (m) => series.map((pts) => { let best = null; for (const q of pts) if (q[0] <= m + 1e-6 && (!best || q[0] >= best[0])) best = q; return best ? fmtV(best[1]) : "--"; }).join("/") });
    };
    for (const name of ["HR", "SpO2", "RR"]) if (nums[name]) lane(name, name, [points(name)], num(name), UNITS[name] || "");
    if (nums.SBP && nums.DBP) { lane("SBP", "BP", [points("SBP"), points("DBP")], num("SBP") + "/" + num("DBP"), "mmHg"); taken.add("DBP"); }
    for (const name of TILE_ORDER.concat(Object.keys(nums))) if (nums[name] && !taken.has(name)) lane(name, name.replace(/_/g, " "), [points(name)], num(name), UNITS[name] || "");

    const tiles = [];
    if (!used.has("SBP") && lastOf(nums, "SBP") != null && lastOf(nums, "DBP") != null) { tiles.push(["NIBP", num("SBP") + "/" + num("DBP"), "mmHg", (m) => numAt("SBP", m) + "/" + numAt("DBP", m)]); used.add("SBP").add("DBP"); }
    for (const name of TILE_ORDER.concat(Object.keys(nums))) {
      if (tiles.length >= (small ? 3 : 5) || used.has(name) || lastOf(nums, name) == null) continue;
      used.add(name);
      tiles.push([name.replace(/_/g, " "), num(name), UNITS[name] || "", (m) => numAt(name, m)]);
    }
    return { wave, num: numeric, tiles, series: Object.keys(nums).length };
  }

  // ---------- OpenSLA's reading of the signals: its sentences, each tied to the lanes it speaks of ----------
  const SAYS = {
    HR: /\bheart rate\b|\bHR\b|tachycard|bradycard|pulse rate/i,
    SpO2: /\bSpO2\b|oxygen saturation|desaturat/i,
    RR: /respiratory rate|\bRR\b|tachypn|bradypn|breathing rate/i,
    BP: /\b[SD]BP\b|\bMAP\b|systolic|diastolic|blood pressure|mean arterial|hypotens|hypertens/i,
    MAP: /\bMAP\b|mean arterial/i,
    Perf: /perfusion|\bPerf\b/i,
  };
  const ANY_LEAD = /\blead\s+(i{1,3}|v\d?|av[rlf])\b/i;
  const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const leadOf = (code) => new RegExp("\\blead\\s+" + esc(code) + "\\b|\\b" + esc(code) + "\\b", code.length > 1 ? "i" : "");
  /** Does a sentence speak of this waveform lane? */
  function waveSays(L, text, all) {
    if (L.tone === "ecg") {
      if (L.label === "HR" && SAYS.HR.test(text)) return true;
      if (ANY_LEAD.test(text)) return leadOf(L.code).test(text);   // a lead by name: only that lead's lane
      return /\becg\b/i.test(text) && all.find((o) => o.tone === "ecg") === L;
    }
    if (L.tone === "pleth") return /pleth/i.test(text) || SAYS.SpO2.test(text) || SAYS.Perf.test(text);
    if (L.tone === "resp") return /\bresp/i.test(text) || SAYS.RR.test(text);
    return /arterial|\bABP\b|\bART\b/i.test(text) || SAYS.BP.test(text);
  }
  /** Does a sentence speak of this numeric lane? */
  const numSays = (L, text) => (SAYS[L.name] || new RegExp("\\b" + esc(L.name) + "\\b", "i")).test(text);

  /** The sentence as text and marks: each number OpenSLA wrote that was checked against the recording carries a tick
      (or a cross), and the recorded value on hover. */
  function marked(text, checks, codes) {
    const spans = [], seen = new Set();
    for (const c of checks) {
      const v = Number(c.caption_value), key = c.quantity + "|" + v;
      // the quantity is named in the sentence, or it is the waveform the sentence is about
      const named = new RegExp("\\b" + esc(c.quantity) + "\\b", "i").test(text) || (c.kind === "waveform" && codes.has(String(c.quantity).toUpperCase()));
      if (seen.has(key) || !Number.isFinite(v) || !named) continue;
      const forms = Number.isInteger(v) ? [v.toFixed(1), String(v)] : [String(v), v.toFixed(1), v.toFixed(2)];
      const re = new RegExp("(?<![\\d.])(" + forms.map(esc).join("|") + ")(?!\\.?\\d)", "g");
      for (let m; (m = re.exec(text));) {
        if (spans.some((x) => m.index < x.end && x.start < m.index + m[0].length)) continue;
        spans.push({ start: m.index, end: m.index + m[0].length, c });
        seen.add(key);
        break;
      }
    }
    spans.sort((a, b) => a.start - b.start);
    return () => {
      const out = [];
      let at = 0;
      for (const { start, end, c } of spans) {
        const ok = c.status === "match", unit = c.unit ? " " + c.unit : "";
        out.push(text.slice(at, start), el("mark", { class: ok ? "ok" : "off", title: ok ? "Matches the recording, within 10%" : "The recording shows " + fmtV(Number(c.record_value)) + unit },
          text.slice(start, end), icon(ok ? "check" : "cross")));
        at = end;
      }
      out.push(text.slice(at));
      return out;
    };
  }
  /** What OpenSLA read from the signals of a decision point, sentence by sentence. Each lane gets the sentences that speak
      of it in `notes`, the most telling first. */
  function readingOf(k, mon) {
    const cap = (k.sla && k.sla.caption) || {}, parts = cap.sections || {};
    const checks = ((cap.number_checks || {}).items || []).filter((c) => c.caption_value != null && (c.status === "match" || c.record_value != null));
    const items = [];
    for (const part of ["WAVEFORM", "NUMERIC", "TEMPORAL"]) for (const text of parts[part] || []) {
      const wave = mon.wave.filter((L) => waveSays(L, text, mon.wave)), num = mon.num.filter((L) => numSays(L, text));
      items.push({ part, text, dull: DULL.test(text), wave, num, nodes: marked(text, checks, new Set(wave.map((L) => L.code.toUpperCase()))) });
    }
    const rank = (it, wavy) => (it.dull ? 2 : 0) + ((it.part === "WAVEFORM") === wavy ? 0 : 1);
    for (const L of mon.wave) L.notes = items.filter((it) => it.wave.includes(L)).sort((a, b) => rank(a, true) - rank(b, true));
    for (const L of mon.num) L.notes = items.filter((it) => it.num.includes(L)).sort((a, b) => rank(a, false) - rank(b, false));
    return { items };
  }

  /** A synthetic monitor for the moment before a real record is on screen. Formula-made, no patient. */
  function sampleLanes() {
    const fs = 250, n = fs * 8, gauss = (u, m, s) => Math.exp(-((u - m) * (u - m)) / (2 * s * s));
    const make = (fn) => { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = fn(i / fs); return loopOf(a); };
    const beat = (t) => ((t % 0.8) + 0.8) % 0.8 / 0.8;
    return [
      { kind: "wave", name: "ECG II", color: TONE.ecg, fs, n, phase: 0, loop: make((t) => { const u = beat(t);
        return 0.12 * gauss(u, 0.2, 0.03) - 0.14 * gauss(u, 0.285, 0.01) + gauss(u, 0.31, 0.012) - 0.26 * gauss(u, 0.34, 0.011) + 0.3 * gauss(u, 0.56, 0.05); }) },
      { kind: "wave", name: "Pleth", color: TONE.pleth, fs, n, phase: 0, loop: make((t) => { const u = beat(t - 0.18);
        return gauss(u, 0.22, 0.085) + 0.42 * gauss(u, 0.5, 0.1); }) },
      { kind: "wave", name: "Resp", color: TONE.resp, fs, n, phase: 0, loop: make((t) => Math.sin(2 * Math.PI * t / 4)) },
    ];
  }
  function showSample() {
    $("#mon-views").replaceChildren();
    $("#mon-tools").replaceChildren();
    $("#params").hidden = true;
    lamps.hide();
    scene.show({ wave: sampleLanes(), num: [] }, 30, true);
  }

  // ---------- OpenSLA's panel: the demo is three questions, asked one after another and answered from OpenSLA's
  // own output for this decision point; the visitor's conversation follows underneath ----------
  const agent = (() => {
    const log = $("#log"), anchor = el("span", { hidden: true });
    let run = 0, skip = false, halt = false;
    const bottom = () => { log.scrollTop = log.scrollHeight; };
    /** Change the log and stay at its end, unless the reader has scrolled up. */
    const keep = (change) => { const near = log.scrollHeight - log.scrollTop - log.clientHeight < 90; change(); if (near) bottom(); };
    const stepNode = (label, text, live) => el("div", { class: "step" + (live ? " live" : "") }, el("i", {}), el("div", {}, el("b", {}, label), el("p", {}, text)));

    function still(label, text) {
      run++;
      log.replaceChildren(stepNode(label, text), anchor);
    }

    const clip = (text, most) => { const t = text.trim(); if (t.length <= most) return t; const part = t.slice(0, most - 2); return part.slice(0, part.lastIndexOf(" ")) + "…"; };
    /** The sentences of a caption section that say something, or its first one. */
    function said(sections, name, most) {
      const bullets = sections[name] || [], good = bullets.filter((b) => !DULL.test(b));
      return (good.length ? good : bullets.slice(0, 1)).slice(0, most);
    }
    /** The questions of the demo and what OpenSLA produced for each. */
    function turnsOf(k, mon) {
      const cap = k.sla.caption || {}, sections = cap.sections || {}, names = mon.wave.map((L) => L.name), lines = [];
      for (const [label, from, most] of FACETS) {
        const good = [], dull = [];                               // a sentence that says something from each section, else one that does not
        for (const name of from) { const b = sections[name] || [], g = b.find((t) => !DULL.test(t)); if (g) good.push(g); else if (b.length) dull.push(b[0]); }
        const found = (good.length ? good : dull.slice(0, 1)).slice(0, most);
        if (found.length) lines.push([label, found.map((b) => clip(b, 210)).join(" ")]);
      }
      if (!lines.length) lines.push(["Caption", clip(cap.text || "No caption was produced for this decision point.", 420)]);
      const turns = [
        { q: "What is happening?", kind: "Sensor-state understanding", lines,
          attach: k.setting.history_min + " min before T0: " + (names.length ? names.join(", ") : "no waveform") + (mon.series ? "; " + mon.series + " vital signs" : "") },
        { q: "What action follows?", kind: "Multi-level action prediction", card: true },
      ];
      const why = said(sections, "ACTION_EVIDENCE", 2).map((b) => clip(b, 260));
      if (why.length) turns.push({ q: k.sla.necessity.action_needed ? "Why this action?" : "Why no action?", kind: "Action-evidence grounding", text: why.join(" ") });
      return turns;
    }

    function verdictCard(k) {
      const s = k.sla, need = s.necessity, win = k.setting.action_window_min;
      const top = treatments(k).filter((c) => c.selected).slice(0, 3);
      const wrap = el("div", { class: "verdict" }), fill = el("i", {});
      function fillIn() {
        wrap.replaceChildren(...[
          el("div", { class: "verdict-row" }, el("span", { class: "label" }, win ? "Next " + Math.round(win) + " minutes" : "Next action"),
            el("strong", {}, need.action_needed ? "Action needed" : "No action needed", el("span", {}, fmtP(need.probability)))),
          el("div", { class: "meter", title: "Probability that an action is needed; the tick is the decision threshold" }, fill,
            el("em", { style: "left:" + Math.round(need.threshold * 100) + "%" })),
          el("div", { class: "pills" },
            top.length ? top.map((c) => el("span", { class: "pill" }, pretty(c.id), el("b", {}, fmtP(c.probability)))) : el("span", { class: "pill quiet" }, "No category above its threshold"))]);
      }
      fillIn();
      return { node: wrap, refresh: fillIn, show() { requestAnimationFrame(() => { fill.style.width = Math.round(need.probability * 100) + "%"; }); } };
    }

    /** The demo: each question appears, then OpenSLA's answer to it is typed out, then the next question. */
    async function play(k, mon) {
      const my = ++run;
      skip = REDUCE; halt = false;
      const verdict = verdictCard(k);
      agent.refresh = verdict.refresh;
      made.clear();
      lamps.reset();
      log.replaceChildren(anchor);
      const put = (node) => { keep(() => log.insertBefore(node, anchor)); return node; };
      const wait = async (ms) => { if (!skip) await sleep(ms); return my === run; };
      const type = async (node, text) => {
        if (!skip) {
          const shown = document.createTextNode("");
          node.replaceChildren(shown, el("span", { class: "caret" }));
          for (let n = 0; n < text.length && my === run && !skip; n += 1) { keep(() => { shown.data = text.slice(0, n); }); await sleep(22); }
        }
        if (my === run) keep(() => { node.textContent = text; });
        return my === run;
      };
      for (const turn of turnsOf(k, mon)) {
        if (my !== run || halt) return;                            // the visitor asked something: the demo stops asking
        put(el("div", { class: "msg user" }, turn.attach ? el("span", { class: "attach" }, turn.attach) : null, turn.q));
        if (!(await wait(700))) return;
        const answer = put(el("div", { class: "msg bot ans" }, working(true)));
        if (!(await wait(850))) return;
        const kind = el("p", { class: "kind" }, turn.kind);
        if (turn.card) {
          keep(() => answer.replaceChildren(kind, verdict.node));
          verdict.show();
          lamps.all();
        } else if (turn.lines) {
          const list = el("dl", { class: "facets" });
          keep(() => answer.replaceChildren(kind, list));
          for (const [label, text] of turn.lines) {
            const body = el("dd", {});
            keep(() => list.append(el("div", {}, el("dt", {}, label), body)));
            if (!(await type(body, text)) || !(await wait(260))) return;
          }
        } else {
          const body = el("p", {});
          keep(() => answer.replaceChildren(kind, body));
          if (!(await type(body, turn.text))) return;
        }
        if (!(await wait(1500))) return;
      }
    }

    /** Before anything is played: the way into the demo sits here, in OpenSLA's own pane. */
    function invite(onPlay, onSkip) {
      run++;
      made.clear();
      log.replaceChildren(el("div", { class: "startcard" },
        el("div", { class: "start-actions" },
          el("button", { class: "btn", type: "button", onclick: onPlay }, icon("play"), "Play demo"),
          el("button", { class: "linkbtn", type: "button", onclick: onSkip }, "Skip"))), anchor);
    }

    /** One card in the middle of the pane, such as the access prompt. */
    function card(node) {
      run++;
      made.clear();
      log.replaceChildren(el("div", { class: "startcard" }, node), anchor);
      log.scrollTop = 0;
    }

    /** An empty pane: the conversation starts from nothing. */
    function clear() {
      run++;
      made.clear();
      log.replaceChildren(anchor);
    }

    /** What stands in a bubble until the first word of its answer. OpenSLA is named only where the answer is given its results. */
    function working(sla) { return el("span", { class: "typing" }, sla ? "OpenSLA is working" : "Thinking", el("i", {}), el("i", {}), el("i", {})); }

    // Conversation bubbles are kept and updated in place: rebuilding one for every streamed word replays its entrance.
    const made = new Map();
    function paint(node, m) {
      const cls = m.role === "user" ? "msg user" : m.error ? "msg error" : "msg bot";
      if (node.className !== cls) node.className = cls;
      if (m.role === "user") node.replaceChildren(...(m.given ? [el("span", { class: "attach" }, m.given)] : []), m.content);   // what was added to this question
      else if (m.error) node.textContent = m.error;
      else if (m.content) node.replaceChildren(...richText(m.content));
      else if (!node.firstChild) node.append(working(m.combo.split(" ").includes("sla")));
    }
    function thread() {
      for (const [m, node] of made) if (!state.chat.includes(m)) { node.remove(); made.delete(m); }
      for (const m of state.chat) {
        if (!made.has(m)) { made.set(m, el("div", {})); log.append(made.get(m)); }
        paint(made.get(m), m);
      }
      bottom();
    }
    function last(m) {
      const node = made.get(m);
      if (!node) return;
      const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 90;   // leave the reader alone if they scrolled up
      paint(node, m);
      if (follow) bottom();
    }
    return { play, invite, clear, card, still(label, text) { made.clear(); still(label, text); }, thread, last, finish() { skip = true; halt = true; }, refresh() {} };
  })();

  function richText(text) {
    return text.split(/\n{2,}/).filter((t) => t.trim()).map((para) => {
      const p = el("p", {});
      para.split("\n").forEach((line, i) => {
        if (i) p.append(el("br", {}));
        line.replace(/^\s*[-*]\s+/, "• ").split(/(\*\*[^*]+\*\*)/).forEach((bit) => p.append(/^\*\*[^*]+\*\*$/.test(bit) ? el("b", {}, bit.slice(2, -2)) : bit));
      });
      return p;
    });
  }

  // ---------- boot ----------
  async function boot() {
    $("#project-link").href = CFG.projectUrl;
    state.accessCode = store.get(CODE_KEY) || "";
    state.session = keep.get(SESSION_KEY);
    try {
      state.health = await getJson("/api/health");
    } catch (e) {
      return showOffline();
    }
    if (state.health.email_signin && /^#(?:.*&)?(access_token|error_code)=/.test(location.hash)) {
      const failed = await auth.fromLink();
      if (failed) return showGate(false, failed);
    }
    if (state.health.access_code_required && !state.accessCode && !state.session) return showGate(false);
    try {
      state.manifest = await getJson("/api/manifest");
    } catch (e) {
      return e.code === 401 ? showGate(true) : showOffline();
    }
    for (const c of state.manifest.cases) state.cases.set(c.case_id, c);
    const skip = new Set(CFG.skipCases || []);
    const all = state.manifest.visits.map((v) => Object.assign({}, v, { steps: v.cases.filter((id) => !skip.has(id)).map((id) => state.cases.get(id)) })).filter((v) => v.steps.length);
    const chosen = (CFG.patients || []).map((id) => all.find((v) => v.visit_id === id)).filter(Boolean);
    state.visits = (chosen.length ? chosen : all.slice(0, 10)).map((v, i) => { const no = String(i + 1).padStart(2, "0"); return Object.assign(v, { no, name: "Patient " + no }); });
    const inDemo = (c) => c && state.visits.some((v) => v.steps.includes(c));
    const start = [state.cases.get(decodeURIComponent(location.hash.slice(1))), state.cases.get(CFG.featuredCase)].find(inDemo) || state.visits[0].steps[0];
    $("#nav-cases").hidden = false;
    $("#cases").hidden = false;
    const out = $("#nav-signout");
    out.hidden = !state.session;
    out.title = state.session && state.session.email ? "Signed in as " + state.session.email : "";
    renderCases();
    if (DROP) return intake.open();
    selectCase(start.case_id);
  }

  /** Ends the sign-in by email, also on the server, and starts the page again at the sign-in card. */
  async function signOut() {
    const s = state.session, at = state.health && state.health.email_signin;
    if (s && at) {
      try {
        await fetch(at.url.replace(/\/+$/, "") + "/auth/v1/logout", { method: "POST", headers: { apikey: at.key, Authorization: "Bearer " + s.access_token } });
      } catch (e) { /* the session is forgotten here either way */ }
    }
    auth.forget();
    location.replace(location.pathname + location.search);
  }

  function showGate(rejected, note) {
    $("#nav-signout").hidden = !state.session;                    // a session without approval can still be ended, to try another email
    if (DROP) { state.kase = null; intake.shut(); }
    showSample();
    $("#side").replaceChildren(el("div", { class: "side-head" }, el("span", { class: "label" }, "Patients")));
    $("#ask").replaceChildren();
    $("#agent-base").hidden = true;
    const why = state.gateNote;
    state.gateNote = "";
    if (state.health && state.health.email_signin) return signIn(keep.get(EMAIL_KEY) || "", note || why || (rejected ? "Please sign in again." : ""));
    // the prompt, its field and its button sit together in the middle of the pane, where the eye already is
    const input = el("input", { type: "password", autocomplete: "off", placeholder: "Access code", "aria-label": "Access code", required: true });
    agent.card(el("form", { class: "gatecard", onsubmit: (ev) => { ev.preventDefault(); state.accessCode = input.value.trim(); store.set(CODE_KEY, state.accessCode); boot(); } },
      [el("b", {}, "Enter your access code"),
        el("div", { class: "gate-row" }, input, el("button", { class: "btn", type: "submit" }, "Enter")),
        rejected ? el("p", { class: "gate-note" }, "That code was not accepted.") : null].filter(Boolean)));
    input.focus();                                               // also brings the field into view where the pane sits below the window
  }
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const agreement = () => (state.health && state.health.access && state.health.access.agreement) || null;
  /** The agreement's statements, in a fold that starts closed. */
  const terms = (a) => el("details", { class: "gate-terms" }, el("summary", {}, "Read the agreement"), el("ul", {}, a.items.map((i) => el("li", {}, i.text))));

  /** A field gets the cursor without moving the page; on a phone it waits for a tap, so the keyboard does not open by itself. */
  const quietFocus = (node) => { if (!matchMedia("(pointer: coarse)").matches) node.focus({ preventScroll: true }); };

  /** Sign-in by email in two steps: the address, then the code sent to it. `agreed` ticks the agreement for a visitor who
      has just agreed to it in the request form. */
  function signIn(email, note, agreed) {
    const field = el("input", { type: "email", autocomplete: "email", placeholder: "Email", "aria-label": "Email", required: true, value: email });
    const go = el("button", { class: "btn", type: "submit" }, "Send code");
    const said = el("p", { class: "gate-note" }, note);
    const a = agreement(), approval = !!(state.health && state.health.access && state.health.access.approval);
    const box = a ? el("input", { type: "checkbox", "aria-label": "I agree to the OpenSLA data access agreement" }) : null;
    if (box && agreed) box.checked = true;
    const ask = el("button", { class: "linkbtn", type: "button", onclick: () => requestAccess(field.value.trim().toLowerCase()) }, "Request access");
    const links = el("div", { class: "gate-links" }, el("span", { class: "gate-new" }, "New here? ", ask));
    links.hidden = note === PENDING || (!approval && note !== NOT_APPROVED);
    // the page checks the fields itself, so that every message is in the page's language, not the browser's
    agent.card(el("form", { class: "gatecard", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const address = field.value.trim().toLowerCase();
      if (!EMAIL_RE.test(address)) { said.textContent = "Enter a full email address, like name@example.com."; return; }
      if (box && !box.checked) { said.textContent = "Tick the agreement to continue."; return; }
      go.disabled = true; go.textContent = "Sending…"; said.textContent = "";
      const failed = await auth.send(address);
      if (!failed) return enterCode(address);
      go.disabled = false; go.textContent = "Send code"; said.textContent = failed;
      if (failed === NOT_APPROVED) links.hidden = false;
      if (failed === PENDING) links.hidden = true;
    } }, [el("b", {}, "Sign in to use OpenSLA"),
      el("p", { class: "gate-sub" }, approval ? "Enter your approved email and we will send you a sign-in code." : "Enter your email and we will send you a sign-in code."),
      el("div", { class: "gate-row" }, field, go),
      a ? el("div", { class: "gate-agree" }, el("label", { class: "gate-check" }, box, el("span", {}, "I agree to the OpenSLA data access agreement")), terms(a)) : null,
      said, links].filter(Boolean)));
    quietFocus(field);
  }

  /** Ask for access: who the visitor is, and the agreement, statement by statement. An administrator approves it. */
  function requestAccess(email) {
    const a = agreement();
    const input = (name, label, attrs) => el("input", Object.assign({ name, "aria-label": label, placeholder: label }, attrs));
    const f = {
      name: input("name", "Name", { type: "text", autocomplete: "name", maxlength: "120" }),
      email: input("email", "Email", { type: "email", autocomplete: "email", maxlength: "254", value: email || "" }),
      institution: input("institution", "Institution", { type: "text", autocomplete: "organization", maxlength: "200" }),
      role: el("select", { name: "role", "aria-label": "Role" }, el("option", { value: "" }, "Role"), ["Researcher", "Clinician", "Student", "Other"].map((r) => el("option", { value: r }, r))),
      physionet: input("physionet_username", "PhysioNet username", { type: "text", autocomplete: "username", maxlength: "60" }),
      purpose: el("textarea", { name: "purpose", "aria-label": "Intended use", placeholder: "What will you use the demo for? (at least 10 characters)", rows: "3", maxlength: "1000" }),
    };
    const boxes = (a ? a.items : []).map((i) => [i, el("input", { type: "checkbox", "aria-label": i.text })]);
    const go = el("button", { class: "btn", type: "submit" }, "Send request");
    const said = el("p", { class: "gate-note", role: "alert" });
    const goRow = el("div", { class: "gate-row gate-end" }, go);
    const agree = boxes.length ? el("div", { class: "gate-agree" }, boxes.map(([i, b]) => el("label", { class: "gate-check" }, b, el("span", {}, i.text)))) : null;
    const FIELD = { email: "email", name: "name", institution: "institution", role: "role", physionet_username: "PhysioNet username", purpose: "intended use" };
    const AT = { email: f.email, name: f.name, institution: f.institution, role: f.role, physionet_username: f.physionet, purpose: f.purpose };
    /** Say what is wrong under the field it is about (or under the button), and put the cursor there. */
    const tell = (text, field) => {
      said.textContent = text;
      for (const node of Object.values(f)) node.removeAttribute("aria-invalid");
      if (!field) return goRow.after(said);
      const spot = field.type === "checkbox" ? agree : field;
      if (field.type !== "checkbox") field.setAttribute("aria-invalid", "true");
      spot.after(said);
      field.focus({ preventScroll: true });
      spot.scrollIntoView({ block: "nearest", behavior: REDUCE ? "auto" : "smooth" });
    };
    agent.card(el("form", { class: "gatecard", novalidate: true, oninput: (ev) => ev.target.removeAttribute("aria-invalid"), onsubmit: async (ev) => {
      ev.preventDefault();
      const v = { name: f.name.value.trim(), email: f.email.value.trim().toLowerCase(), institution: f.institution.value.trim(), role: f.role.value,
        physionet_username: f.physionet.value.trim(), purpose: f.purpose.value.trim() };
      const unticked = boxes.find(([, b]) => !b.checked);
      const wrong = v.name.length < 2 ? ["Enter your name.", f.name] : !EMAIL_RE.test(v.email) ? ["Enter a full email address, like name@example.com.", f.email]
        : v.institution.length < 2 ? ["Enter your institution.", f.institution] : !v.role ? ["Choose your role.", f.role]
        : !/^[A-Za-z0-9_.-]{2,60}$/.test(v.physionet_username) ? ["Enter your PhysioNet username: letters, digits, dots, dashes or underscores.", f.physionet]
        : v.purpose.length < 10 ? ["Tell us in a few words what you will use the demo for (at least 10 characters).", f.purpose]
        : unticked ? ["Tick every statement of the agreement.", unticked[1]] : null;
      if (wrong) return tell(wrong[0], wrong[1]);
      go.disabled = true; go.textContent = "Sending…"; tell("");
      let res = null, body = {};
      try {
        res = await fetch(API + "/api/request-access", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.assign(v, { agreement: { version: a && a.version, items: boxes.map(([i]) => i.id) } })) });
        body = await res.json().catch(() => ({}));
      } catch (e) { /* said below */ }
      go.disabled = false; go.textContent = "Send request";
      if (res && res.ok) return requested(v.email, body.status, body.already);
      if (res && res.status === 400 && FIELD[body.detail]) return tell("Check the " + FIELD[body.detail] + ".", AT[body.detail]);
      tell(!res ? "The demo backend is not reachable. Try again in a moment."
        : res.status === 429 ? "Too many requests from this network today. Try again tomorrow."
        : "The request was not accepted (" + res.status + "). Try again in a moment.");
    } }, [el("b", {}, "Request access"),
      el("p", { class: "gate-sub" }, "OpenSLA shows records from MIMIC-III and MC-MED. Access is for PhysioNet credentialed users, approved by the OpenSLA team."),
      el("div", { class: "gate-form" }, f.name, f.email, f.institution, f.role, f.physionet, f.purpose),
      agree,
      goRow,
      said,
      el("div", { class: "gate-links" }, el("button", { class: "linkbtn", type: "button",
        onclick: () => signIn(f.email.value.trim().toLowerCase(), "", boxes.length > 0 && boxes.every(([, b]) => b.checked)) }, "Back to sign in"))].filter(Boolean)));
    (email ? f.name : f.email).focus({ preventScroll: true });
  }
  /** After a request: what happens next. The visitor agreed to every statement in the form, so the sign-in card comes ticked. */
  function requested(email, status, already) {
    const approved = status === "approved";
    agent.card(el("div", { class: "gatecard" },
      el("b", {}, approved ? "Access approved" : already ? "Request already received" : "Request received"),
      el("p", { class: "gate-sub" }, approved ? email + " already has access. Sign in with it."
        : already ? "Your request for " + email + " is still under review. We will email you when it is approved."
        : "We will email " + email + " when your access is approved."),
      el("div", { class: "gate-links" }, el("button", { class: "linkbtn", type: "button", onclick: () => signIn(email, "", true) }, approved ? "Sign in" : "Back to sign in"))));
  }
  function enterCode(email) {
    const field = el("input", { type: "text", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "Code", "aria-label": "Sign-in code",
      maxlength: "12", required: true, oninput: () => { field.value = field.value.replace(/\D/g, ""); } });
    const go = el("button", { class: "btn", type: "submit" }, "Sign in");
    const said = el("p", { class: "gate-note" });
    const again = el("button", { class: "linkbtn", type: "button", onclick: async () => {
      again.disabled = true; said.textContent = "";
      const failed = await auth.send(email);
      again.disabled = false;
      said.textContent = failed || "A new code is on its way.";
    } }, "Send a new code");
    agent.card(el("form", { class: "gatecard", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const code = field.value.replace(/\D/g, "");
      if (code.length < 6) { said.textContent = "Enter the code from the email."; return; }
      go.disabled = true; said.textContent = "";
      const failed = await auth.verify(email, code);
      if (!failed) return boot();
      go.disabled = false; said.textContent = failed;
    } }, [el("b", {}, "Check your email"),
      el("p", { class: "gate-sub" }, "Enter the code sent to " + email + ". If it is not in your inbox, look in spam."),
      el("div", { class: "gate-row" }, field, go),
      el("div", { class: "gate-links" }, again, el("button", { class: "linkbtn", type: "button", onclick: () => signIn(email, "", true) }, "Use another email")),
      said]));
    field.focus({ preventScroll: true });
  }
  function showOffline() {
    if (DROP) { state.kase = null; intake.shut(); }
    showSample();
    agent.still("Offline", "The demo backend is not reachable.");
    $("#agent-base").hidden = true;
    $("#ask").replaceChildren(el("div", { class: "suggest" }, el("button", { type: "button", onclick: boot }, "Try again")));
  }

  // ---------- one decision point in the window ----------
  /** With the drop area, `bring` says whether the signals come too: a click on a patient opens the profile only, a patient
      dropped on the monitor brings the signals as well. Moving between the decision points of the patient on screen keeps
      what is there. */
  async function selectCase(id, bring) {
    const c = state.cases.get(id), was = state.caseId ? state.cases.get(state.caseId).visit_id : "";
    const same = DROP && was === c.visit_id;                      // the patient on screen
    const signals = DROP && (bring === undefined ? same && state.signals : bring);
    const keep = DROP && state.caseId === id && !!state.kase;     // the same decision point: the conversation goes on
    const pull = signals && !(same && state.signals);           // signals that are not on screen yet are brought in
    if (!keep && state.abort) state.abort.abort();
    Object.assign(state, { caseId: id, showAll: false }, keep ? {} : { chat: [], busy: false });
    if (!DROP) {
      history.replaceState(null, "", "#" + id);
      renderSide();
    } else {
      if (!same) Object.assign(state, { kase: null, mon: null, signals: false, processed: "", proc: null, mode: "" });
      if (!keep) { agent.clear(); $("#replay").hidden = true; }
      if (pull || !signals) lamps.empty();
      intake.chosen(c);
      if (pull) intake.loading(c);
      else if (!signals) intake.empty();
    }
    markCurrent();
    let ready = null;
    try {
      const kase = await getJson("/api/case/" + encodeURIComponent(id));
      if (state.caseId !== id) return;
      if (pull) {                                                  // the signals are brought in before the monitor opens
        ready = monitorOf(kase);
        await intake.load(ready);
        if (state.caseId !== id) return;
      }
      state.kase = kase;
    } catch (e) {
      if (e.code === 401) return showGate(true);
      if (DROP) return intake.failed();
      agent.still("Error", "This decision point could not be loaded.");
      return;
    }
    if (DROP) {
      state.signals = signals;
      if (!signals) {                                              // the profile only: the monitor stays empty
        state.mon = null;
        renderAsk();
        if (state.drawer) renderDrawer();
        return;
      }
      intake.shut();
    }
    renderMonitor(ready);
    if (ready) intake.reveal();
    renderAsk();
    if (state.drawer) renderDrawer();
  }

  const visitOf = (k) => state.visits.find((v) => v.visit_id === k.visit_id);
  const datasetOf = (id) => state.manifest.axes.dataset.find((d) => d.id === id);

  function renderMonitor(ready) {
    const k = state.kase, mon = ready || monitorOf(k);
    state.mon = mon;
    if (DROP) state.reading = state.processed === k.visit_id ? readingOf(k, mon) : null;
    scene.show({ wave: mon.wave, num: mon.num }, k.setting.history_min);
    renderTools();
    lamps.show(k);
    if (DROP) {                                                    // the chat is left as it is; the demo needs OpenSLA's output
      $("#replay").hidden = state.processed !== k.visit_id;
      $("#replay").textContent = state.mode === "demo" ? "Replay demo" : "Play demo";
      if (state.mode === "demo") agent.play(k, mon);
      return;
    }
    $("#replay").hidden = false;
    $("#replay").textContent = state.mode === "demo" ? "Replay demo" : "Play demo";
    if (state.mode === "demo") return agent.play(k, mon);
    if (state.mode === "free") return agent.clear();
    agent.invite(() => start("demo"), () => start("free"));
  }

  /** The switches above the monitor: how far back, and which kind of signal. */
  function renderTools() {
    const k = state.kase, visit = visitOf(k), i = visit.steps.findIndex((c) => c.case_id === k.case_id), v = scene.view, tools = [];
    const seg = (key, options) => el("div", { class: "viewseg", role: "group" }, options.map(([id, label]) =>
      el("button", { type: "button", "aria-pressed": String(v[key] === id), onclick: () => { scene.setView({ [key]: id }); renderTools(); } }, label)));
    // zoomed in: the way back out comes first and stands out
    const back = scene.zoom ? el("button", { class: "chip back", type: "button", onclick: () => scene.resetZoom() }, icon("left"), "Back") : null;
    if (DROP && back) back.lastChild.data = "Reset";
    $("#mon-views").replaceChildren(...[back, seg("horizon", [["local", "Local"], ["full", "Full horizon"]]), seg("kind", [["wave", "Waveform"], ["num", "Numeric"]])].filter(Boolean));
    if (v.kind === "wave" && v.horizon === "local" && !REDUCE) tools.push(
      el("button", { class: "chip icon lit", type: "button", "aria-label": v.paused ? "Play" : "Pause", title: v.paused ? "Play" : "Pause",
        onclick: () => { scene.setView({ paused: !v.paused }); renderTools(); } }, icon(v.paused ? "play" : "pause")));
    if (v.kind === "wave" && v.horizon === "local" && scene.replaying) tools.push(                 // out of the playback, back to T0
      el("button", { class: "chip", type: "button", title: "Go to T0", onclick: () => scene.toEnd() }, icon("end"), "T0"));
    if (scene.zoom) tools.push(el("span", { class: "stepno", id: "zoomed-to" }, zoomText()));
    if (DROP && v.horizon === "full") tools.push(
      el("button", { class: "chip icon", type: "button", "aria-label": "Zoom out", title: "Zoom out", disabled: !scene.zoom, onclick: () => scene.scale(2) }, icon("minus")),
      el("button", { class: "chip icon", type: "button", "aria-label": "Zoom in", title: "Zoom in", onclick: () => scene.scale(0.5) }, icon("plus")));
    if (visit.steps.length > 1) tools.push(
      el("span", { class: "stepno", title: "Decision points in this visit" }, (i + 1) + " / " + visit.steps.length),
      el("button", { class: "chip icon", type: "button", "aria-label": "Earlier decision point", disabled: i === 0, onclick: () => selectCase(visit.steps[i - 1].case_id) }, icon("left")),
      el("button", { class: "chip icon", type: "button", "aria-label": "Later decision point", disabled: i === visit.steps.length - 1, onclick: () => selectCase(visit.steps[i + 1].case_id) }, icon("right")));
    tools.push(el("button", { class: "chip lit", type: "button", onclick: openDrawer }, icon("file"), "Record"));
    if (DROP && state.processed === k.visit_id) {
      if (state.reading && state.reading.items.length) tools.push(
        el("button", { class: "chip", type: "button", "aria-pressed": String(!!v.notes), title: v.notes ? "Hide OpenSLA's notes" : "Show OpenSLA's notes",
          onclick: () => { scene.setView({ notes: !v.notes }); renderTools(); } }, "Notes"),
        v.notes ? el("span", { class: "legend" }, el("mark", {}, icon("check")), "Matches the recording, within 10%") : null);
    } else if (DROP) tools.push(state.proc && state.proc.visit === k.visit_id ? state.proc.node
      : el("button", { class: "chip sla", type: "button", onclick: processSignals }, el("span", { class: "mark", "aria-hidden": "true" }), "Process by OpenSLA"));
    $("#mon-tools").replaceChildren(...tools.filter(Boolean));
    renderParams();
  }
  /** OpenSLA's output for these signals was computed in advance; the progress paces its arrival on the page. Once it is
      done, its notes are on the signals and OpenSLA can be added to the chat. */
  async function processSignals() {
    const fill = el("b", {}), mine = { visit: state.kase.visit_id };
    mine.node = el("span", { class: "chip sla busy", role: "progressbar", "aria-label": "Processing by OpenSLA" },
      el("span", { class: "mark", "aria-hidden": "true" }), "Processing", el("i", {}, fill));
    state.proc = mine;
    renderTools();
    const ms = REDUCE ? 0 : 2400;
    requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transitionDuration = ms + "ms"; fill.style.width = "100%"; }));
    await sleep(ms + 150);
    if (state.proc !== mine || !state.kase || !state.mon) return;   // another patient was opened meanwhile
    Object.assign(state, { proc: null, processed: mine.visit });
    state.add.sla = true;
    state.reading = readingOf(state.kase, state.mon);
    scene.setView({ notes: true });
    renderTools();
    renderAsk();
    $("#replay").hidden = false;
  }
  const zoomText = () => scene.clock(scene.zoom[0]) + " to " + (DROP && scene.zoom[1] > -0.5 ? "T0" : scene.clock(scene.zoom[1]));
  scene.onSpan = () => { const node = $("#zoomed-to"); if (node && scene.zoom) node.textContent = zoomText(); };
  /** The last row of the monitor: the actions OpenSLA predicts, dark until the chat speaks of them. An action that
      lights up carries a check if it is among those recorded after T0; what was recorded shows once the row is lit. */
  const lamps = DROP ? (() => {
    /* With the drop area, once the signals are on the monitor: a board under the window with the treatments recorded in
       the action window after T0, dark. Only the chat's answers light it: an answer that speaks of what is done next turns
       the recorded treatments it names green, with a check, and an answer about something else leaves the board as it
       is. OpenSLA's own prediction (the demo) does not count. "Show all" adds every other treatment, which an answer that
       names it lights without the check. */
    const box = el("section", { class: "board", "aria-label": "Actions", hidden: true });
    $("#window").after(box);
    const wordOf = (id) => new RegExp((ACTIONS[id] || [0, id.replace(/_/g, "[ _-]")])[1], "i");
    let items = [], none = null, k = null, wide = false, said = { id: "", ids: [], none: false };
    function draw() {
      const acts = k.recorded.actions || [], kinds = k.sla.categories.filter((c) => c.need_type !== "diagnostic").map((c) => c.id);
      const took = new Set((k.recorded.categories || []).concat(acts.map((a) => a.category)).filter((id) => kinds.includes(id)));
      items = kinds.slice().sort((a, b) => pretty(a).localeCompare(pretty(b)))
        .map((id) => ({ id, node: el("span", { class: "lamp" + (took.has(id) ? " hit" : "") }, pretty(id)) }));
      none = took.size ? null : { node: el("span", { class: "lamp hit" }, "No action") };
      const win = k.setting.action_window_min;
      const row = (label, nodes) => el("div", { class: "brow" }, el("span", {}, label), el("div", {}, nodes));
      box.replaceChildren(...[
        el("div", { class: "board-top" }, el("b", {}, "Actions"),
          el("button", { class: "linkbtn", type: "button", "aria-expanded": String(wide), onclick: () => { wide = !wide; draw(); } }, wide ? "Show fewer" : "Show all")),
        row(win ? "Recorded in the next " + Math.round(win) + " min" : "Recorded after T0", none ? none.node : items.filter((it) => took.has(it.id)).map((it) => it.node)),
        wide ? row("Not recorded", items.filter((it) => !took.has(it.id)).map((it) => it.node)) : null].filter(Boolean));
      apply();
      box.hidden = false;
    }
    function apply() {
      const ok = !!k && said.id === k.case_id;
      for (const it of items) it.node.classList.toggle("on", ok && said.ids.includes(it.id));
      if (none) none.node.classList.toggle("on", ok && said.none);
    }
    function show(kase) {
      if (k && k.case_id === kase.case_id) return;
      k = kase;
      draw();
    }
    /** No signals on the monitor yet: the board is there, with nothing on it. */
    function empty() {
      k = null; items = []; none = null;
      box.replaceChildren(el("div", { class: "board-top" }, el("b", {}, "Actions")),
        el("div", { class: "brow" }, el("span", {}, "Recorded after T0"), el("div", {}, el("span", { class: "blank" }, "--"))));
      box.hidden = false;
    }
    /** An answer from the chat, as it streams in. What it names is kept for its decision point, also while the board is hidden. */
    function read(text) {
      const kase = state.kase;
      if (!kase) return;
      const from = text.search(ABOUT_NEXT);
      if (from < 0) return;
      const rest = text.slice(from);
      const ids = kase.sla.categories.filter((c) => c.need_type !== "diagnostic" && wordOf(c.id).test(rest)).map((c) => c.id);
      said = { id: kase.case_id, ids, none: !ids.length && NO_ACTION.test(text) };
      apply();
    }
    return { show, empty, read, all() {}, reset() {}, clear() { said = { id: "", ids: [], none: false }; apply(); }, hide() { k = null; box.hidden = true; } };
  })() : (() => {
    const box = $("#actions");
    let pills = [];
    function show(k) {
      const need = k.sla.necessity.action_needed, win = k.setting.action_window_min, acts = k.recorded.actions || [];
      const kinds = treatments(k), isTest = new Set(k.sla.categories.filter((c) => !kinds.includes(c)).map((c) => c.id));
      const took = new Set((k.recorded.categories || []).concat(acts.map((a) => a.category)).filter((id) => !isTest.has(id)));
      // two things are predicted: whether an action is needed ("" below), and of which categories
      const ids = [""].concat(need ? kinds.filter((c) => c.selected).map((c) => c.id) : []);
      pills = ids.map((id) => ({ id, need, node: el("span", { class: "lamp" + ((id ? took.has(id) : need === !!took.size) ? " hit" : "") }, id ? pretty(id) : need ? "Action needed" : "No action") }));
      const row = (cls, label, nodes) => el("div", { class: "act " + cls }, el("span", {}, label), el("div", {}, nodes));
      box.replaceChildren(row("pred", win ? "OpenSLA, next " + Math.round(win) + " min" : "OpenSLA, next action", pills.map((p) => p.node)),
        row("rec", "Recorded", [el("span", { class: "lamp" }, took.size ? "Action" : "No action")].concat(
          [...new Set([...ids, ...took])].filter((id) => took.has(id)).map((id) => el("span", { class: "lamp" }, pretty(id))))));
      box.hidden = false;
      reset();
    }
    function light(some) {
      for (const p of some) p.node.classList.add("on");
      if (some.length) box.classList.add("lit");
    }
    function reset() {
      for (const p of pills) p.node.classList.remove("on");
      box.classList.remove("lit");
    }
    /** Light what an answer names, reading only from where it starts to speak of what is done next. */
    function read(text) {
      const from = text.search(ABOUT_NEXT);
      if (from < 0) return;
      const rest = text.slice(from);
      const said = pills.filter((p) => p.id && new RegExp((ACTIONS[p.id] || [0, p.id.replace(/_/g, "[ _-]")])[1], "i").test(rest));
      const yesno = pills.filter((p) => !p.id && (p.need ? said.length > 0 : NO_ACTION.test(text)));
      light(yesno.concat(said));
    }
    return { show, reset, clear: reset, read, all() { light(pills); }, hide() { box.hidden = true; } };
  })();

  /** The way in, with the drop area: the patients as files in the left pane, an empty monitor in the middle, the chat on
      the right. A click on a file opens the patient's profile in the left pane; a file dropped on the monitor brings the
      patient's signals as well, fetched channel by channel. */
  const intake = DROP ? (() => {
    const zone = el("div", { class: "zone" }), side = $("#side"), mon = $(".monitor");
    mon.append(zone);
    const title = $(".win-title"), plain = title.textContent;
    const body = document.body.classList;
    let noteTimer = 0, current = "";                             // the patient whose profile was opened last

    const place = (v) => { const d = describe(v.steps[0].summary); return d.kv.chief_complaint ? d.what : d.where || d.what || d.who; };
    const channelNames = (c) => { const n = (c.waveforms || []).slice().sort((a, b) => order(a) - order(b)).map((x) => (WAVES[x] || [x])[0]); return n.slice(0, 3).join(", ") + (n.length > 3 ? " +" + (n.length - 3) : ""); };
    const order = (x) => { const i = WAVE_ORDER.indexOf(x); return i < 0 ? 99 : i; };
    const onScreen = () => (state.caseId ? state.cases.get(state.caseId).visit_id : "");

    /** The last seconds of two of the patient's own waveforms, as the picture on the file. */
    function picture(canvas, k) {
      const list = monitorOf(k).wave.slice(0, 2), dpr = window.devicePixelRatio || 1, cw = canvas.clientWidth, ch = canvas.clientHeight, c = canvas.getContext("2d");
      if (!cw || !list.length) return;
      canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      list.forEach((L, j) => {
        const n = Math.min(L.n, Math.round(L.fs * 5)), from = L.n - n, cy = ch * (j + 0.5) / list.length, amp = ch * 0.34 / list.length;
        let pen = false;
        c.strokeStyle = L.color; c.lineWidth = 1.2; c.lineJoin = "round"; c.beginPath();
        for (let i = 0; i < n; i++) {
          const val = L.flat[from + i];
          if (val !== val) { pen = false; continue; }
          const x = (i / n) * cw, y = cy - val * amp;
          if (pen) c.lineTo(x, y); else { c.moveTo(x, y); pen = true; }
        }
        c.stroke();
      });
    }

    /** A click on a file in the list opens the profile; the signals stay where they are. */
    function choose(v) {
      if (onScreen() === v.visit_id) return profile(v);
      selectCase(v.steps[0].case_id, false);
    }
    /** A file dropped on the monitor: the patient's signals, at the decision point on screen if it is this patient's. */
    function bring(v) {
      if (onScreen() === v.visit_id && (state.signals || body.contains("loading"))) return;
      selectCase(onScreen() === v.visit_id ? state.caseId : v.steps[0].case_id, true);
    }

    function fileCard(v, inProfile) {
      const c = v.steps[0], canvas = el("canvas", { "aria-hidden": "true" });
      const node = el("button", { class: "fcard", type: "button", "data-visit": v.visit_id, "aria-label": (inProfile ? "Bring the signals of " : "Open ") + v.name },
        el("span", { class: "fpic" }, canvas), el("span", { class: "fname" }, icon("file"), v.name), el("span", { class: "fsub" }, place(v)), el("span", { class: "fsub fch" }, channelNames(c)));
      if (!personas.has(v.visit_id)) personas.set(v.visit_id, getJson("/api/case/" + encodeURIComponent(c.case_id)));
      personas.get(v.visit_id).then((k) => picture(canvas, k)).catch(() => personas.delete(v.visit_id));
      let g = null, down = null, dragged = false;
      const over = (ev) => { const r = mon.getBoundingClientRect(); return ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top && ev.clientY < r.bottom; };
      // the window follows the drag, so that it ends wherever the button is let go, also when the card has lost the pointer
      const mine = (ev) => down && ev.pointerId === down.id;
      const end = () => {
        if (g) g.remove(); g = null; down = null; node.classList.remove("lifted"); zone.classList.remove("over", "wait"); mon.classList.remove("over");
        window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", cancel, true); window.removeEventListener("blur", end); window.removeEventListener("keydown", esc, true);
      };
      const up = (ev) => {
        if (!mine(ev)) return;
        const hit = !!g && over(ev);
        end();
        if (dragged) setTimeout(() => { dragged = false; }, 0);   // the click that may follow this drag is skipped; a later one is not
        if (hit) bring(v);
      };
      const cancel = (ev) => { if (mine(ev)) end(); };
      const esc = (ev) => { if (ev.key === "Escape") end(); };
      node.addEventListener("dragstart", (ev) => ev.preventDefault());  // no native drag of the card's text or picture
      node.addEventListener("pointerdown", (ev) => {
        if (ev.pointerType === "touch" || ev.button !== 0) return;   // on a touch screen a tap opens the file, so that the list can still be scrolled
        if (down) end();
        const r = node.getBoundingClientRect();
        down = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, dx: ev.clientX - r.left, dy: ev.clientY - r.top, w: r.width };
        dragged = false;
        try { node.setPointerCapture(ev.pointerId); } catch (e) { /* the window still follows the drag */ }
        window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", up, true);
        window.addEventListener("pointercancel", cancel, true); window.addEventListener("blur", end); window.addEventListener("keydown", esc, true);
      });
      function move(ev) {
        if (!mine(ev)) return;
        if (!g) {
          if (Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 6) return;
          dragged = true;
          g = ghostOf(node, down.w);
          node.classList.add("lifted");
          zone.classList.add("wait");
        }
        g.style.transform = "translate(" + (ev.clientX - down.dx) + "px," + (ev.clientY - down.dy) + "px) rotate(-2deg)";
        const hit = over(ev);
        zone.classList.toggle("over", hit);
        mon.classList.toggle("over", hit);
      }
      node.addEventListener("click", (ev) => {
        if (dragged) { dragged = false; return; }
        if (!inProfile) return choose(v);
        if (onScreen() === v.visit_id && state.signals) return;
        if (REDUCE || ev.detail === 0) return bring(v);            // from the keyboard
        fly(node, () => bring(v));
      });
      return node;
    }
    function ghostOf(node, width) {
      const g = node.cloneNode(true), from = node.querySelector("canvas"), to = g.querySelector("canvas");
      to.width = from.width; to.height = from.height;
      if (from.width && from.height) to.getContext("2d").drawImage(from, 0, 0);
      g.className = "fcard fghost";
      g.removeAttribute("aria-label"); g.setAttribute("aria-hidden", "true"); g.tabIndex = -1;
      g.style.width = width + "px";
      document.body.append(g);
      return g;
    }
    /** A clicked file makes the same way onto the monitor by itself. */
    function fly(node, then) {
      const r = node.getBoundingClientRect(), z = mon.getBoundingClientRect(), g = ghostOf(node, r.width);
      const to = "translate(" + (z.left + z.width / 2 - r.width / 2) + "px," + (z.top + z.height / 2 - r.height / 2) + "px)";
      g.style.transform = "translate(" + r.left + "px," + r.top + "px)";
      zone.classList.add("over");
      let done = false;
      const finish = () => { if (done) return; done = true; g.remove(); zone.classList.remove("over"); then(); };
      const a = g.animate([{ transform: g.style.transform, opacity: 1 }, { transform: to + " scale(.95)", opacity: 1, offset: 0.8 }, { transform: to + " scale(.6)", opacity: 0 }],
        { duration: 460, easing: "cubic-bezier(.2,.7,.2,1)" });
      a.onfinish = finish;
      setTimeout(finish, 700);                                     // also where animations are paused, as in a page in the background
    }

    /** The left pane: every patient, or the profile of one. */
    function list() {
      side.replaceChildren(el("div", { class: "files-top" }, icon("folder"), el("b", {}, "Patients"), el("span", {}, String(state.visits.length))),
        el("div", { class: "files-grid" }, state.visits.map((v) => fileCard(v, false))));
      mark();
    }
    function profile(v) {
      current = v.visit_id;
      const into = el("div", { class: "side-profile" }, el("p", {}, "Loading"));
      side.replaceChildren(el("div", { class: "files-top" }, el("button", { class: "win-back", type: "button", onclick: list }, icon("left"), "Patients")),
        el("div", { class: "files-grid" }, fileCard(v, true), into));
      persona(v, into);
      mark();
    }
    function mark() {
      for (const node of side.querySelectorAll(".fcard")) node.setAttribute("aria-current", String(node.dataset.visit === onScreen()));
    }

    /** The monitor with no signals on it: an empty screen and blank readings, with `inner` in the middle. */
    function screen(top, inner) {
      zone.replaceChildren(el("div", { class: "zone-top" }, top),
        el("div", { class: "zone-body" }, el("div", { class: "zone-scope" }, inner),
          el("div", { class: "zone-vitals", "aria-hidden": "true" }, ["HR", "SpO2", "RR"].map((x) => el("div", { class: "zone-vital" }, el("span", {}, x), el("b", {}, "--"))))));
    }
    function empty(note) {
      body.remove("loading");
      body.add("picking");
      zone.className = "zone";
      const touch = window.matchMedia("(hover: none)").matches;
      screen(state.caseId ? "No signal" : "No patient", el("div", { class: "zone-in" }, icon("inbox"),
        el("strong", {}, !touch ? "Drop a patient here" : state.caseId ? "Tap the file to bring in the signals" : "Choose a patient"),
        el("span", { class: "zone-note", role: "status" }, note || "")));
    }
    /** No patient: the list, an empty monitor, and a chat that waits for a patient. */
    function open(note) {
      if (state.abort) state.abort.abort();
      Object.assign(state, { caseId: null, kase: null, mon: null, chat: [], busy: false, mode: "", signals: false, processed: "", proc: null });
      current = "";
      agent.clear();
      $("#agent-base").hidden = true;
      $("#replay").hidden = true;
      $("#ask").replaceChildren(el("form", { class: "composer off", onsubmit: (ev) => ev.preventDefault() },
        el("textarea", { rows: "1", placeholder: "Please select a case", "aria-label": "Your question", disabled: true }),
        el("div", { class: "composer-row" }, el("span", {}), el("button", { class: "send", type: "button", "aria-label": "Send", disabled: true }, icon("up")))));
      title.textContent = plain;
      empty(typeof note === "string" ? note : "");
      lamps.empty();
      list();
      markCurrent();
    }
    /** A patient was opened: the name in the title bar, and the profile in the left pane when the patient is new there. */
    function chosen(c) {
      const v = state.visits.find((x) => x.visit_id === c.visit_id);
      title.textContent = v.name;
      if (current !== v.visit_id) profile(v); else mark();
    }
    /** Signals are on their way: the monitor shows each channel as it arrives. */
    function loading(c) {
      const v = state.visits.find((x) => x.visit_id === c.visit_id);
      body.remove("picking");
      body.add("loading");
      zone.className = "zone busy";
      screen("Loading signals", el("div", { class: "zone-in" }, el("strong", {}, v.name), el("span", { class: "zone-sub" }, place(v)), el("div", { class: "zlanes" })));
    }
    async function load(m) {
      const box = zone.querySelector(".zlanes"), started = performance.now();
      await Promise.all(m.wave.map((L) => {
        const fill = el("b", {}), row = el("div", { class: "zlane", style: "--c:" + L.color }, el("span", {}, L.name), el("i", {}, fill)), whole = L.full ? L.full.n * 2 : 1;
        box.append(row);
        return scene.want(L, (bytes) => { fill.style.width = Math.min(100, Math.round((bytes / whole) * 100)) + "%"; })
          .then(() => { fill.style.width = "100%"; row.classList.add("done"); });
      }));
      if (!REDUCE) await sleep(Math.max(250, 700 - (performance.now() - started)));     // long enough to be seen when everything is already here
    }
    function failed() { open("This patient could not be loaded. Try again."); }
    /** Nothing in the way of the monitor. */
    function shut() { body.remove("picking", "loading"); }
    function reveal() {
      if (REDUCE) return;
      const node = $("#traces");
      node.classList.remove("sweep");
      void node.offsetWidth;
      node.classList.add("sweep");
    }

    // a file from the visitor's own computer: say what can be opened, and keep the browser from leaving the page
    const own = (ev) => [...((ev.dataTransfer || {}).types || [])].includes("Files");
    document.addEventListener("dragover", (ev) => { if (own(ev)) ev.preventDefault(); });
    document.addEventListener("drop", (ev) => {
      if (!own(ev)) return;
      ev.preventDefault();
      const note = zone.querySelector(".zone-note");
      if (!note) return;
      note.textContent = "Only the patients on this page can be opened.";
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => { note.textContent = ""; }, 4000);
    });
    return { open, chosen, empty, loading, load, failed, shut, reveal, mark };
  })() : null;

  /** The vital signs without a wave, as of the moment the monitor is showing. */
  function renderParams() {
    const sec = scene.time, tiles = state.mon && scene.view.kind === "wave" ? state.mon.tiles : [];
    $("#params").hidden = tiles.length === 0;
    $("#params").replaceChildren(...tiles.map(([label, value, unit, valueAt]) =>
      el("div", { class: "param" }, el("span", {}, label), el("b", {}, sec < 0 ? valueAt(sec / 60) : value), unit ? el("em", {}, unit) : null)));
  }

  scene.onChange = () => { if (state.kase && state.mon) renderTools(); };
  scene.onTime = () => { if (state.kase && state.mon) renderParams(); };

  /** "demo" types OpenSLA's reading out step by step; "free" leaves the pane empty, ready for the first question. */
  function start(mode) {
    state.mode = mode;
    $("#replay").textContent = mode === "demo" ? "Replay demo" : "Play demo";
    if (!state.kase) return;
    if (mode === "demo") return agent.play(state.kase, state.mon);
    agent.clear();
    const box = $("#chat-input");
    if (box) box.focus({ preventScroll: true });
  }

  function renderSide() {
    const cur = state.cases.get(state.caseId);
    $("#side").replaceChildren(el("div", { class: "side-head" }, el("span", { class: "label" }, "Patients")),
      el("div", { class: "side-list" }, state.visits.map((v) => {
        const d = describe(v.steps[0].summary);
        return el("button", { class: "pt", type: "button", "aria-current": String(!!cur && cur.visit_id === v.visit_id), onclick: () => selectCase(v.steps[0].case_id) },
          el("b", {}, v.name), el("span", {}, d.kv.chief_complaint ? d.what : d.where || d.what || d.who));
      })));
  }

  // ---------- asking ----------
  function renderAsk() {
    const h = state.health, typed = ($("#chat-input") || {}).value || "";      // what has been typed stays
    const box = el("textarea", { id: "chat-input", rows: "1", placeholder: "Ask about this patient…", "aria-label": "Your question", maxlength: String(h.limits.message_chars),
      oninput: () => { box.style.height = "auto"; box.style.height = box.scrollHeight + "px"; go.disabled = state.busy || !box.value.trim(); },
      onkeydown: (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); submit(); } } });
    const go = el("button", { class: "send", type: "submit", "aria-label": "Send", disabled: state.busy || !typed.trim() }, icon("up"));
    box.value = typed;
    const submit = () => { const text = box.value.trim(); if (text && !state.busy) send(text); };
    const reset = () => { if (state.abort) state.abort.abort(); state.busy = false; state.chat = []; lamps.clear(); agent.thread(); renderAsk(); };
    $("#agent-base").hidden = false;
    const chips = el("span", { class: "chips" });
    const showChips = () => chips.replaceChildren(...added().map((id) => el("span", { class: "added" }, ADD.find((a) => a[0] === id)[2])));
    // the menu stays open while boxes are ticked, and what has been typed is left alone
    const tick = (id) => (ev) => { state.add[id] = !state.add[id]; ev.currentTarget.setAttribute("aria-checked", String(state.add[id])); showChips(); };
    const menu = el("div", { class: "addmenu", role: "menu", hidden: true },
      el("button", { type: "button", role: "menuitemcheckbox", "aria-checked": "true", disabled: true },
        DROP && !state.signals ? "Patient background" : "Patient background + signal names (" + state.kase.setting.history_min + " min)"),
      ADD.map(([id, label]) => el("button", { type: "button", role: "menuitemcheckbox", "aria-checked": String(added().includes(id)), disabled: !canAdd(id), onclick: tick(id) }, label)));
    showChips();
    const add = el("div", { class: "addctx" },
      el("button", { class: "addbtn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false",
        onclick: (ev) => { const open = menu.hidden; menu.hidden = !open; ev.currentTarget.setAttribute("aria-expanded", String(open)); } }, icon("plus"), "Add to chat"),
      chips, menu);
    $("#ask").replaceChildren(...[
      state.chat.length ? null : el("div", { class: "suggest" }, SUGGESTIONS.map((q) => el("button", { type: "button", onclick: () => !state.busy && send(q) }, q))),
      el("form", { class: "composer", onsubmit: (ev) => { ev.preventDefault(); submit(); } }, box,
        el("div", { class: "composer-row" }, add, go)),
      state.chat.length || !h.reader.connected ? el("p", { class: "ask-note" }, el("span", {}, h.reader.connected ? "" : "No language model is connected, so replies are placeholders."),
        state.chat.length ? el("button", { class: "linkbtn", type: "button", onclick: reset }, "New chat") : null) : null,
    ].filter(Boolean));
  }
  function closeAdd() {
    const menu = $("#ask .addmenu"), btn = $("#ask .addbtn");
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("click", (ev) => { if (!ev.target.closest(".addctx")) closeAdd(); });
  function setBusy(busy) {
    state.busy = busy;
    const box = $("#chat-input"), go = $("#ask .send");
    if (go) go.disabled = busy || !(box && box.value.trim());
  }

  const profileOf = (combo) => PROFILE[combo].find((p) => (state.health.evidence_profiles || []).includes(p));
  /** CodeAct can be added where this decision point has an analysis and the backend knows how to send it. With the drop
      area, both need the signals on the monitor, and OpenSLA needs them processed. */
  const canAdd = (id) => (!DROP || (id === "sla" ? state.processed === state.kase.visit_id : state.signals))
    && (id !== "codeact" || (state.kase.signal_evidence === "analysis" && !!profileOf("codeact")));
  /** Before the signals are on the monitor, the language model gets the patient's background only. */
  const profileFor = (combo) => (DROP && !state.signals && (state.health.evidence_profiles || []).includes("context_only") ? "context_only" : profileOf(combo));
  /** What is added to the next question, in the order of the menu. */
  const added = () => ADD.map((a) => a[0]).filter((id) => state.add[id] && canAdd(id));

  /** One streamed answer from the backend. Resolves to "" when it went well, else to what the visitor is told. */
  async function answerFrom(profile, caseId, messages, signal, onText) {
    const res = await api("/api/chat", { method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id: caseId, evidence_profile: profile, messages }) });
    if (res.status === 429) {
      const scope = (await res.json()).scope, most = (state.health.limits || {}).chat_per_visitor_day;
      if (scope === "visitor_day") return "You have reached today's limit" + (most ? " of " + most + " questions" : "") + ". Please come back tomorrow.";
      return scope === "day" ? "The demo has used up its questions for today. Please come back tomorrow." : "Too many questions in a short time. Wait a minute and ask again.";
    }
    if (!res.ok) return "The question was not accepted (" + res.status + "). Try a shorter question or start a new chat.";
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buffer = "", got = false, failed = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 2);
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5));
        if (event.delta) { got = true; onText(event.delta); }
        if (event.error) failed = event.error;
      }
    }
    return failed || (got ? "" : "The language model returned an empty answer.");
  }

  async function send(text) {
    const caseId = state.caseId, first = state.chat.length === 0;
    const given = added(), combo = given.join(" ");
    const question = { role: "user", combo, content: text, given: given.map((id) => ADD.find((a) => a[0] === id)[2]).join(" + ") };
    const reply = { role: "assistant", combo, content: "", error: "" };
    // Each combination has its own conversation, so that an answer never draws on what was only given to another one.
    const asked = state.chat.filter((m) => m.combo === combo && m.content && !m.error).concat([question]).map(({ role, content }) => ({ role, content }));
    if (!state.mode) {                             // a question asked from the opening starts the conversation directly
      state.mode = "free";
      agent.clear();
    }
    state.chat.push(question, reply);
    lamps.reset();                                 // the row follows the answer that is being given
    state.abort = new AbortController();
    const signal = state.abort.signal;
    agent.finish();
    agent.thread();
    if (first) renderAsk();
    const box = $("#chat-input");
    if (box) { box.value = ""; box.style.height = "auto"; }
    setBusy(true);
    try {
      reply.error = await answerFrom(profileFor(combo), caseId, asked, signal, (piece) => {
        reply.content += piece;
        if (DROP || given.includes("sla")) lamps.read(reply.content);   // the row of predictions lights only for an answer given them; the board for any
        agent.last(reply);
      });
    } catch (e) {
      if (e.code === 401) return showGate(true);
      reply.error = "The connection to the demo was lost. Ask again in a moment.";
    }
    if (signal.aborted) return;
    if (state.caseId !== caseId) return;
    agent.thread();
    setBusy(false);
    const input = $("#chat-input");
    if (input) input.focus({ preventScroll: true });
  }

  // ---------- second screen: the patients of this demo, each with a persona that opens on request ----------
  function markCurrent() {
    const c = state.cases.get(state.caseId);
    for (const node of document.querySelectorAll(".profile")) node.setAttribute("aria-current", String(!!c && node.dataset.visit === c.visit_id));
    if (intake) intake.mark();
  }

  /** Who the patient is, as the record states it before T0. Shared by the persona and the record tab. */
  function factsOf(k) {
    const p = k.profile, d = describe(p.summary), field = (key) => (p.context.find((f) => f.key === key) || {}).text || "";
    const known = (v) => (v && !/not available/i.test(v) ? v : "");
    const dx = /admission diagnosis="([^"]*)"/i.exec(field("admission_context"));
    return {
      facts: [
        ["Patient", d.hidden ? mosaic() : d.who],
        ["Setting", datasetOf(k.dataset).setting],
        ["Chief complaint", known(d.kv.chief_complaint) && sentence(d.kv.chief_complaint.replace(/\s*,\s*/g, ", "))],
        ["Arrival", known(d.kv.arrival)],
        ["Admission", [known(d.kv.admission_type) && sentence(d.kv.admission_type), known(d.kv.admission_location) && d.kv.admission_location.toLowerCase()].filter(Boolean).join("; ")],
        ["Admission diagnosis", dx && known(dx[1]) && sentence(dx[1].replace(/\s*;\s*/g, "; ").replace(/-/g, ", "))],
        ["Care unit", d.where],
      ].filter((f) => f[1]),
      history: historyLists(field("history_context")),
    };
  }
  const factList = (facts) => el("dl", { class: "facts" }, facts.map(([label, value]) => [el("dt", {}, label), el("dd", {}, value)]));
  const historyCols = (history) => el("div", { class: "cols" }, history.map(([label, items]) => el("div", {}, el("b", {}, label), el("ul", {}, items.map((it) => el("li", {}, it))))));

  const personas = new Map();
  /** Fill one persona from the record at the patient's first decision point. Fetched the first time it is opened. */
  async function persona(v, into) {
    if (!personas.has(v.visit_id)) personas.set(v.visit_id, getJson("/api/case/" + encodeURIComponent(v.steps[0].case_id)));
    try {
      const { facts, history } = factsOf(await personas.get(v.visit_id));
      into.replaceChildren(...[factList(facts), history.length ? historyCols(history) : null].filter(Boolean));
    } catch (e) {
      personas.delete(v.visit_id);
      into.replaceChildren(el("p", {}, "Could not be loaded."));
    }
  }

  function renderCases() {
    const current = state.cases.get(state.caseId);
    $("#case-grid").replaceChildren(...state.visits.map((v) => {
      const body = el("div", { class: "persona-body" });
      const fold = el("details", { class: "persona", ontoggle: () => { if (fold.open && !body.firstChild) { body.replaceChildren(el("p", {}, "Loading")); persona(v, body); } } },
        el("summary", {}, "Persona"), body);
      return el("div", { class: "profile", "data-visit": v.visit_id, "aria-current": String(!!current && current.visit_id === v.visit_id) },
        el("div", { class: "profile-head" }, el("h3", {}, "Patient profile " + v.no),
          el("button", { class: "btn ghost", type: "button", onclick: () => { selectCase(v.steps[0].case_id); window.scrollTo({ top: 0, behavior: REDUCE ? "auto" : "smooth" }); } }, "Open")),
        fold);
    }));
  }

  // ---------- the record panel ----------
  // --- the record, laid out like a chart: who, history, then everything before T0 on one time axis ---
  const KEEP_UPPER = new Set(("IV PO IM SQ SC PRN STAT CBC CT ECG EKG MRI XR US LR NS PCR RT SARS COV POC ISTAT WBC RBC MD ED ICU BMP CMP INR PTT PT UA HCG TSH BNP "
    + "ABG VBG PO2 PCO2 HCO3 TCO2 CO2 O2 HIV EEG NPO DNR CPR TPN PICC IVF KCL NACL BUN AST ALT LDH CK MB CRP ESR").split(" "));
  const UNIT_CASE = { ML: "mL", MG: "mg", MCG: "mcg", MEQ: "mEq", GM: "g", KG: "kg", MMOL: "mmol", HR: "hr", MIN: "min", PH: "pH" };
  /** Orders arrive in capitals. Lower-case them for reading, keeping abbreviations and units as clinicians write them. */
  function orderText(s) {
    const text = String(s || "").trim().replace(/[:\s]+$/, "");
    if (/[a-z]/.test(text)) return text;
    const out = text.split(/([^A-Za-z0-9]+)/).map((tok) => (!/[A-Z]/.test(tok) ? tok : UNIT_CASE[tok] || (KEEP_UPPER.has(tok) || tok.length === 1 ? tok : tok.toLowerCase()))).join("");
    return out.replace(/^([^A-Za-z]*)([a-z])/, (all, lead, ch) => lead + ch.toUpperCase());
  }
  const TEST_RE = /lab|culture|test|panel|xray|x_ray|ct_|mri|echo|ecg|imaging|ultrasound|swab|diagnostic/;
  const NURSE_RE = /nursing|monitor|consult|communication|diet|discharge|access|admission|transfer/;
  const bucketOf = (group) => (NURSE_RE.test(group) ? "nursing" : TEST_RE.test(group) ? "tests" : "treat");

  function listOf(text) {
    return String(text).split(/;\s*/).map((s) => s.trim().replace(/\.$/, "")).filter((s) => s && !/^(none|not available)/i.test(s));
  }
  /** "past_history_examples=A; B; home_med_examples=C." becomes labelled lists. */
  function historyLists(text) {
    const out = [], re = /([a-z_]+)=/g, marks = [];
    let m;
    while ((m = re.exec(text))) marks.push([m[1], m.index, re.lastIndex]);
    marks.forEach(([key, , from], i) => {
      const items = listOf(text.slice(from, i + 1 < marks.length ? marks[i + 1][1] : text.length));
      const label = { past_history_examples: "Past medical history", home_med_examples: "Home medications" }[key] || pretty(key);
      if (items.length) out.push([label, items]);
    });
    return out;
  }
  /** "nursing/other at T-105min: text | ct_head at T-105min: text" becomes dated entries. */
  function datedEntries(text) {
    if (/^none\b/i.test(text.trim())) return [];
    return text.split(/\s\|\s/).map((part) => {
      const m = /^(.{1,60}?)\s+at\s+T-(\d+)min:\s*([\s\S]*)$/.exec(part.trim());
      return m ? { kind: pretty(m[1].replace(/\//g, " / ")), t: -Number(m[2]), text: m[3].trim() } : { kind: "", t: null, text: part.trim() };
    }).filter((e) => e.text);
  }

  /** Everything timed before T0 on one axis: one row per distinct order or result, a dot for each time it occurs. */
  function timeline(p) {
    const rows = new Map();
    const add = (bucket, label, tag, t, value) => {
      const key = bucket + "|" + label;
      if (!rows.has(key)) rows.set(key, { bucket, label, tag, times: [], value: "" });
      const row = rows.get(key);
      row.times.push(t);
      if (value) row.value = value;
    };
    for (const a of p.prior_actions) add(bucketOf(a.group), orderText(a.label), pretty(a.group), a.t_min, "");
    for (const l of p.labs) add("results", orderText(l.name), "", l.t_min, l.value);
    if (!rows.size) return null;
    const earliest = Math.min(...[...rows.values()].flatMap((r) => r.times));
    const span = Math.max(60, Math.ceil(-earliest / 60) * 60), hours = span / 60;
    const every = hours <= 6 ? 1 : hours <= 12 ? 2 : hours <= 24 ? 4 : Math.ceil(hours / 6);
    const x = (t) => Math.min(100, Math.max(0, ((t + span) / span) * 100));
    const ticks = [];
    for (let hr = hours; hr > 0; hr -= every) ticks.push(el("span", { style: "left:" + x(-hr * 60) + "%" }, "−" + hr + " h"));
    const when = (r) => (r.times.length > 1 ? "×" + r.times.length : "−" + Math.abs(Math.max(...r.times)) + " min");
    const rowNode = (r) => el("div", { class: "tl-row" },
      el("span", { class: "tl-name", title: r.label + (r.tag ? " · " + r.tag : "") }, r.label),
      el("span", { class: "tl-track" }, r.times.map((t) => el("i", { style: "left:" + x(t) + "%", title: "T−" + Math.abs(t) + " min" }))),
      el("span", { class: "tl-when" }, r.bucket === "results" ? r.value : when(r)));
    const group = (bucket, title, closed) => {
      const list = [...rows.values()].filter((r) => r.bucket === bucket).sort((a, b) => Math.min(...a.times) - Math.min(...b.times));
      if (!list.length) return null;
      const body = list.map(rowNode);
      return closed
        ? el("details", { class: "tl-group " + bucket }, el("summary", {}, title, el("span", {}, String(list.length))), body)
        : el("div", { class: "tl-group " + bucket }, el("div", { class: "tl-title" }, title, el("span", {}, String(list.length))), body);
    };
    return el("div", { class: "tl", style: "--ticks:" + (100 / (hours / every)) + "%" },
      el("div", { class: "tl-row tl-axis" }, el("span", { class: "tl-name" }), el("span", { class: "tl-track" }, ticks), el("span", { class: "tl-when" }, "T0")),
      group("treat", "Medications and treatments"), group("tests", "Tests ordered"), group("results", "Results"), group("nursing", "Nursing and other", true));
  }

  function recordTab(k) {
    const p = k.profile, d = describe(k.profile.summary), ds = datasetOf(k.dataset), field = (key) => (p.context.find((f) => f.key === key) || {}).text || "";
    const { facts, history } = factsOf(k);
    const notes = datedEntries(field("pre_t0_note_context")), findings = datedEntries(field("prior_diagnostic_results"));
    const handled = new Set(["patient_context", "history_context", "admission_context", "pre_t0_note_context", "prior_diagnostic_results"]);
    const other = p.context.filter((f) => !TABLE_KEYS.has(f.key) && !handled.has(f.key) && f.text && !/^none\b/i.test(f.text.trim()));
    const entry = (e, long) => {
      const text = el("p", { class: long && e.text.length > 420 ? "clamp" : "" }, e.text);
      const more = long && e.text.length > 420 ? el("button", { class: "linkbtn", type: "button", onclick: () => { more.textContent = text.classList.toggle("clamp") ? "Show all" : "Show less"; } }, "Show all") : null;
      return el("div", { class: "note" }, e.kind || e.t != null ? el("b", {}, [e.kind, e.t != null ? "T−" + Math.abs(e.t) + " min" : ""].filter(Boolean).join(" · ")) : null, text, more);
    };
    const line = timeline(p);
    return el("article", { class: "chart" },
      el("header", { class: "chart-head" }, el("h3", {}, d.who)),
      factList(facts.slice(1)),
      history.length ? el("section", {}, el("h4", {}, "History"), historyCols(history)) : null,
      findings.length ? el("section", {}, el("h4", {}, "Diagnostic findings"), findings.map((e) => entry(e, false))) : null,
      line ? el("section", {}, el("h4", {}, "Orders and results before T0"), line) : null,
      p.prior_actions_unparsed && p.prior_actions_unparsed.length ? el("p", { class: "legend" }, p.prior_actions_unparsed.join(" | ")) : null,
      notes.length ? el("section", {}, el("h4", {}, "Notes"), notes.map((e) => entry(e, true))) : null,
      other.length ? el("section", {}, el("h4", {}, "Other context"), other.map((f) => entry({ kind: f.label, t: null, text: f.text }, true))) : null);
  }

  function renderDrawer() {
    const k = state.kase;
    $("#drawer").replaceChildren(
      el("div", { class: "drawer-top" },
        el("div", { class: "drawer-title" }, el("h2", {}, visitOf(k).name + " · Record"),
          el("button", { class: "xbtn", type: "button", "aria-label": "Close the record", onclick: closeDrawer }, icon("close")))),
      el("div", { class: "drawer-body" }, recordTab(k)));
  }
  function openDrawer() {
    state.drawer = true;
    $("#scrim").hidden = false; $("#drawer").hidden = false;
    document.body.style.overflow = "hidden";
    renderDrawer();
  }
  function closeDrawer() {
    state.drawer = false;
    $("#scrim").hidden = true; $("#drawer").hidden = true;
    document.body.style.overflow = "";
  }

  // ---------- page chrome ----------
  function toCases() { $("#cases").scrollIntoView({ behavior: REDUCE ? "auto" : "smooth" }); }
  $("#nav-cases").addEventListener("click", toCases);
  $("#nav-signout").addEventListener("click", signOut);
  $("#brand").addEventListener("click", (ev) => { ev.preventDefault(); window.scrollTo({ top: 0, behavior: REDUCE ? "auto" : "smooth" }); });
  $("#scrim").addEventListener("click", closeDrawer);
  $("#replay").addEventListener("click", () => {            // play OpenSLA's reading again, as a fresh conversation
    if (!state.kase) return;
    if (!state.mode) return start("demo");
    if (state.abort) state.abort.abort();
    Object.assign(state, { chat: [], busy: false });
    renderAsk();
    start("demo");
  });
  document.addEventListener("keydown", (ev) => { if (ev.key !== "Escape") return; closeAdd(); if (state.drawer) closeDrawer(); });
  const onScroll = () => $("#nav").classList.toggle("scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  if (!DROP) window.addEventListener("hashchange", () => {
    const c = state.cases.get(decodeURIComponent(location.hash.slice(1)));
    if (c && c.case_id !== state.caseId && state.visits.some((v) => v.visit_id === c.visit_id)) selectCase(c.case_id);
  });

  boot();
})();
