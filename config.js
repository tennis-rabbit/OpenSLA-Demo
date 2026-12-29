// Where the page finds the demo backend (the OpenSLA-backend repo). Opened on this computer (localhost) it talks to
// the backend on port 8787; hosted anywhere else it talks to the Supabase function. Adding "?backend=supabase" to a
// local address tries the hosted backend from this computer; the tab keeps that choice, also when a sign-in link
// brings it back without the query.
window.OPENSLA_CONFIG = {
  apiBase: /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !(() => {
    const hosted = /[?&]backend=supabase(&|$)/.test(location.search) || /^#(?:.*&)?(access_token|error_code)=/.test(location.hash);
    try {
      if (hosted) sessionStorage.setItem("opensla-backend", "supabase");
      return sessionStorage.getItem("opensla-backend") === "supabase";
    } catch (e) {
      return hosted;
    }
  })()
    ? "http://localhost:8787"
    : "https://xrxhoixrwaqwabgqjewf.supabase.co/functions/v1",
  projectUrl: "https://yang-ai-lab.github.io/OpenSLA/",
  // The patients shown, in this order, as "Patient 01" to "Patient 09". Each id is a visit in the backend's bundle:
  // eight from intensive care and one from the emergency department. If none of them exists, the first ten visits are used.
  patients: [
    "mcmed-v075", "mimiciii-v043", "mimiciii-v005", "mimiciii-v010", "mimiciii-v041",
    "mimiciii-v038", "mimiciii-v066", "mimiciii-v002", "mimiciii-v031",
  ],
  // Where the OpenSLA pane sits. "pinned": docked at the right of the page, full height, staying put while the page
  // scrolls. "window": the third pane inside the window, as before.
  layout: "pinned",
  // How a patient is opened. "drop": dragged from a folder into the window. "list": from a list beside the monitor.
  // Adding "?intake=list" or "?intake=drop" to the address shows either one.
  intake: "drop",
  // Decision points left out of the page.
  skipCases: ["mimiciii-v038-s4"],
  // The decision point the page opens with.
  featuredCase: "mcmed-v075-s1",
};
