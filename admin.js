/* OpenSLA access requests: the administrators' page. Lists the access requests from the backend and approves,
   rejects or revokes them. Everything a requester typed is inserted as text, never as HTML. */
(() => {
  "use strict";

  const CFG = window.OPENSLA_CONFIG || {};
  const API = String(CFG.apiBase || "").replace(/\/+$/, "");
  const SESSION_KEY = "opensla-session:" + API;                // shared with the demo page
  const EMAIL_KEY = "opensla-email";
  const STATUSES = [["pending", "Pending"], ["approved", "Approved"], ["rejected", "Rejected"], ["revoked", "Revoked"], ["all", "All"]];
  const $ = (s) => document.querySelector(s);
  const main = $("#main");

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
  const keep = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  const when = (s) => { if (!s) return ""; const d = new Date(s); return isNaN(d) ? String(s) : d.toLocaleString(); };

  let at = null;                                                // Supabase Auth: { url, key }
  let session = keep.get(SESSION_KEY);
  let requests = [];
  let filter = "pending";

  // ---------- sign-in by email, as on the demo page ----------
  async function post(path, body) {
    const res = await fetch(at.url.replace(/\/+$/, "") + "/auth/v1/" + path, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: at.key }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, text: String(data.msg || data.message || data.error_description || data.error || "") };
  }
  function save(data) {
    session = { access_token: data.access_token, refresh_token: data.refresh_token,
      expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
      email: data.user ? data.user.email : session && session.email, user_id: data.user ? data.user.id : session && session.user_id };
    keep.set(SESSION_KEY, session);
  }
  function forget() { session = null; keep.set(SESSION_KEY, null); }
  let refreshing = null;
  async function token() {
    if (!session) return "";
    if (session.expires_at - Date.now() / 1000 > 60) return session.access_token;
    if (!refreshing) {
      refreshing = post("token?grant_type=refresh_token", { refresh_token: session.refresh_token })
        .then((r) => { if (r.status === 200 && r.data.access_token) save(r.data); else if (r.status >= 400 && r.status < 500) forget(); })
        .catch(() => { /* offline: the request goes with the old token */ })
        .finally(() => { refreshing = null; });
    }
    await refreshing;
    return session ? session.access_token : "";
  }
  async function send(email) {
    let r;
    try { r = await post("otp", { email, create_user: true }); } catch (e) { return "The sign-in service is not reachable. Try again in a moment."; }
    if (r.status === 200) return "";
    if (/only request this after|for security purposes/i.test(r.text)) return "";
    if (r.status === 403 || r.status === 429) return r.text || "This email cannot get a code right now.";
    if (r.status === 400 || r.status === 422) return "Check the email address and try again.";
    return "The email could not be sent just now. Please try again in a moment.";
  }
  async function verify(email, code) {
    let r;
    try { r = await post("verify", { type: "email", email, token: code }); } catch (e) { return "The sign-in service is not reachable. Try again in a moment."; }
    if (r.status === 200 && r.data.access_token) { save(r.data); keep.set(EMAIL_KEY, email); return ""; }
    if (r.status === 429) return "Too many tries. Wait a minute, then try again.";
    return "That code is not right or has expired. Check the email, or send a new code.";
  }
  /** Whether the session is still a valid sign-in, so that a refused request can tell "not an administrator" from "signed out". */
  async function valid() {
    const t = await token();
    if (!t) return false;
    try {
      const res = await fetch(at.url.replace(/\/+$/, "") + "/auth/v1/user", { headers: { apikey: at.key, Authorization: "Bearer " + t } });
      return res.ok || res.status >= 500;
    } catch (e) {
      return true;
    }
  }
  async function call(path, options) {
    const opts = Object.assign({ headers: {} }, options);
    const t = await token();
    if (t) opts.headers.Authorization = "Bearer " + t;
    return fetch(API + path, opts);
  }

  // ---------- screens ----------
  function header() {
    $("#who").textContent = session ? session.email || "" : "";
    $("#signout").hidden = !session;
  }
  function card(...kids) { main.replaceChildren(el("div", { class: "card gate" }, kids)); }

  function signIn(email, note) {
    header();
    const field = el("input", { type: "email", autocomplete: "email", placeholder: "Email", "aria-label": "Email", value: email });
    const go = el("button", { class: "btn", type: "submit" }, "Send code");
    const said = el("p", { class: "note", role: "status" }, note || "");
    card(el("form", { class: "gate-form", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const address = field.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) { said.textContent = "Enter a full email address, like name@example.com."; return; }
      go.disabled = true; said.textContent = "";
      const failed = await send(address);
      go.disabled = false;
      if (!failed) return enterCode(address);
      said.textContent = failed;
    } }, el("b", {}, "Sign in"), el("p", { class: "sub" }, "Administrators only. A code is sent to your email."),
      el("div", { class: "row" }, field, go), said));
    field.focus();
  }
  function enterCode(email) {
    const field = el("input", { type: "text", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "Code", "aria-label": "Sign-in code", maxlength: "12",
      oninput: () => { field.value = field.value.replace(/\D/g, ""); } });
    const go = el("button", { class: "btn", type: "submit" }, "Sign in");
    const said = el("p", { class: "note", role: "status" });
    const again = el("button", { class: "link", type: "button", onclick: async () => {
      again.disabled = true; said.textContent = "";
      const failed = await send(email);
      again.disabled = false;
      said.textContent = failed || "A new code is on its way.";
    } }, "Send a new code");
    card(el("form", { class: "gate-form", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const code = field.value.replace(/\D/g, "");
      if (code.length < 6 || code.length > 10) { said.textContent = "Enter the code from the email."; return; }
      go.disabled = true; said.textContent = "";
      const failed = await verify(email, code);
      go.disabled = false;
      if (!failed) return load();
      said.textContent = failed;
    } }, el("b", {}, "Check your email"), el("p", { class: "sub" }, "Enter the code sent to " + email + "."),
      el("div", { class: "row" }, field, go),
      el("div", { class: "links" }, again, el("button", { class: "link", type: "button", onclick: () => signIn(email, "") }, "Use another email")),
      said));
    field.focus();
  }
  function notAdmin() {
    header();
    card(el("b", {}, "This email is not an administrator."), el("p", { class: "sub" }, session ? session.email : ""),
      el("div", { class: "links" }, el("button", { class: "link", type: "button", onclick: signOut }, "Sign out")));
  }
  function problem(text, retry) {
    header();
    card(el("b", {}, text), el("div", { class: "links" }, el("button", { class: "link", type: "button", onclick: retry || load }, "Try again")));
  }
  function signOut() {
    const email = session ? session.email : "";
    forget();
    signIn(email || keep.get(EMAIL_KEY) || "", "");
  }

  async function load() {
    header();
    main.replaceChildren(el("p", { class: "empty" }, "Loading"));
    let res;
    try { res = await call("/api/admin/requests"); } catch (e) { return problem("The backend is not reachable."); }
    if (res.status === 401) { const email = session ? session.email : ""; forget(); return signIn(email, "Please sign in again."); }
    if (res.status === 403 && !(await valid())) res = { status: 401 };
    if (res.status === 401) { const email = session ? session.email : ""; forget(); return signIn(email, "Please sign in again."); }
    if (res.status === 403) return notAdmin();
    if (!res.ok) return problem("The requests could not be loaded (" + res.status + ").");
    const body = await res.json().catch(() => ({}));
    requests = Array.isArray(body.requests) ? body.requests : [];
    render();
  }

  // ---------- the list ----------
  const order = (a, b) => (a.status === "pending") - (b.status === "pending");
  const newest = (r) => Date.parse(r.updated_at || r.created_at || "") || 0;
  const counts = () => {
    const n = { all: requests.length };
    for (const r of requests) n[r.status] = (n[r.status] || 0) + 1;
    return n;
  };
  let chips = null;
  function drawChips() {
    const n = counts();
    chips.replaceChildren(...STATUSES.map(([key, label]) => el("button", { class: "chip", type: "button", "aria-pressed": String(filter === key),
      onclick: () => { filter = key; render(); } }, label, el("span", {}, String(n[key] || 0)))));
  }
  function render() {
    header();
    chips = el("div", { class: "bar-chips", style: "display:contents" });
    drawChips();
    const shown = requests.filter((r) => filter === "all" || r.status === filter)
      .sort((a, b) => -order(a, b) || newest(b) - newest(a));
    main.replaceChildren(
      el("div", { class: "bar" }, chips, el("button", { class: "btn ghost", type: "button", onclick: load }, "Refresh")),
      adder(),
      shown.length ? el("div", { class: "list" }, shown.map(item))
        : el("p", { class: "empty" }, filter === "all" ? "No requests yet." : "No " + filter + " requests."));
  }

  // an administrator gives an email access without a request; the person still ticks the agreement when signing in
  let added = "";
  function adder() {
    const email = el("input", { type: "email", placeholder: "Email", "aria-label": "Email to add", autocomplete: "off" });
    const name = el("input", { type: "text", placeholder: "Name (optional)", "aria-label": "Name", maxlength: "120" });
    const notify = el("input", { type: "checkbox", checked: true });
    const go = el("button", { class: "btn ok", type: "submit" }, "Add as approved");
    const said = el("p", { class: "note", role: "status" });
    const done = el("p", { class: "done", role: "status" }, added);
    added = "";
    return el("form", { class: "card add", novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const address = email.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) { said.textContent = "Enter a full email address, like name@example.com."; return; }
      go.disabled = true; said.textContent = ""; done.textContent = "";
      let res;
      try {
        res = await call("/api/admin/add", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: address, name: name.value.trim(), notify: notify.checked }) });
      } catch (e) {
        res = null;
      }
      go.disabled = false;
      if (res && res.status === 403 && !(await valid())) res = { status: 401 };
      if (res && res.status === 401) { const me = session ? session.email : ""; forget(); return signIn(me, "Please sign in again."); }
      if (res && res.status === 403) return notAdmin();
      if (!res || !res.ok) { said.textContent = res ? "That did not work (" + res.status + "). Try again." : "The backend is not reachable."; return; }
      added = address + " now has access" + (notify.checked ? "; an email is on its way." : ".");
      filter = "approved";
      load();
    } }, el("b", {}, "Add an email"),
      el("p", { class: "sub" }, "Gives access without a request. They still tick the agreement when they sign in."),
      el("div", { class: "row" }, email, name, go),
      el("label", { class: "check" }, notify, "Email them that access is approved"), said, done);
  }

  function item(r) {
    const node = el("article", { class: "card" });
    fill(node, r);
    return node;
  }
  function fill(node, r) {
    const rows = [
      ["Email", r.email], ["Institution", r.institution], ["Role", r.role], ["PhysioNet username", r.physionet_username],
      ["Intended use", r.purpose],
      ["Agreement", [r.agreement_version, when(r.agreed_at)].filter(Boolean).join(" · ")],
      ["Requested", when(r.created_at)],
      ["Decided", [r.decided_by, when(r.decided_at)].filter(Boolean).join(" · ")],
      ["Note", r.note],
    ].filter(([, v]) => v);
    node.replaceChildren(
      el("div", { class: "req-head" }, el("h2", {}, r.name || "(no name)"), el("span", { class: "sub" }, r.email || ""),
        el("span", { class: "badge " + (r.status || "") }, r.status || "")),
      el("dl", {}, rows.map(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v))])),
      actions(node, r));
  }
  function actions(node, r) {
    const box = el("div", { class: "act" });
    const note = el("input", { type: "text", maxlength: "300", placeholder: "Note (optional)", "aria-label": "Note" });
    const said = el("p", { class: "note", role: "status" });
    const button = (label, decision, kind, confirm) => el("button", { class: "btn " + kind, type: "button", onclick: () => {
      if (!confirm) return decide(node, r, decision, note.value, box, said);
      box.replaceChildren(el("p", { class: "ask" }, confirm + " " + (r.email || "") + "?"),
        el("button", { class: "btn bad", type: "button", onclick: () => decide(node, r, decision, note.value, box, said) }, "Yes, " + label.toLowerCase()),
        el("button", { class: "btn ghost", type: "button", onclick: () => fill(node, r) }, "Cancel"), said);
    } }, label);
    const buttons = r.status === "pending" ? [button("Approve", "approve", "ok"), button("Reject", "reject", "bad", "Reject the request from")]
      : r.status === "approved" ? [button("Revoke", "revoke", "bad", "Revoke the access of")]
      : [button("Approve", "approve", "ok")];
    box.append(note, ...buttons, said);
    return box;
  }
  async function decide(node, r, decision, note, box, said) {
    for (const b of box.querySelectorAll("button")) b.disabled = true;
    said.textContent = "";
    let res;
    try {
      res = await call("/api/admin/decide", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: r.id, decision, note: String(note || "").trim() }) });
    } catch (e) {
      res = null;
    }
    if (res && res.status === 403 && !(await valid())) res = { status: 401 };
    if (res && res.status === 401) { const email = session ? session.email : ""; forget(); return signIn(email, "Please sign in again."); }
    if (res && res.status === 403) return notAdmin();
    if (!res || !res.ok) {
      for (const b of box.querySelectorAll("button")) b.disabled = false;
      said.textContent = res ? "That did not work (" + res.status + "). Try again." : "The backend is not reachable.";
      return;
    }
    const body = await res.json().catch(() => ({}));
    const got = body.request || {};
    Object.assign(r, { status: got.status || { approve: "approved", reject: "rejected", revoke: "revoked" }[decision],
      decided_by: session ? session.email : r.decided_by, decided_at: new Date().toISOString(), note: String(note || "").trim(),
      updated_at: new Date().toISOString() });
    fill(node, r);                                              // the row stays where it is until the next refresh
    drawChips();
  }

  // ---------- start ----------
  $("#signout").addEventListener("click", signOut);
  (async () => {
    const again = () => location.reload();
    if (!API) return problem("No backend is set in config.js.", again);
    try {
      const health = await (await fetch(API + "/api/health")).json();
      at = health.email_signin || null;
    } catch (e) {
      return problem("The backend is not reachable.", again);
    }
    if (!at) return problem("This backend has no sign-in by email.", again);
    if (!session) return signIn(keep.get(EMAIL_KEY) || "", "");
    load();
  })();
})();
