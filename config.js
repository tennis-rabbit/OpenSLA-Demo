// Where the page finds the demo backend (the OpenSLA-backend repo). Opened on this computer (localhost) it talks to
// the backend on port 8787; hosted anywhere else it talks to the Supabase function. Adding "?backend=supabase" to a
// local address tries the hosted backend from this computer.
window.OPENSLA_CONFIG = {
  apiBase: /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !/[?&]backend=supabase(&|$)/.test(location.search)
    ? "http://localhost:8787"
    : "https://xrxhoixrwaqwabgqjewf.supabase.co/functions/v1",
  projectUrl: "https://yang-ai-lab.github.io/OpenSLA/",
  // The patients shown, in this order, as "Patient 01" to "Patient 10". Each id is a visit in the backend's bundle:
  // five from the emergency department and five from intensive care. If none of them exists, the first ten visits are used.
  patients: [
    "mcmed-v086", "mcmed-v023", "mcmed-v025", "mcmed-v058", "mcmed-v038",
    "mimiciii-v032", "mimiciii-v001", "mimiciii-v059", "mimiciii-v024", "mimiciii-v063",
  ],
  // Where the OpenSLA pane sits. "pinned": docked at the right of the page, full height, staying put while the page
  // scrolls. "window": the third pane inside the window, as before.
  layout: "pinned",
  // The decision point the page opens with.
  featuredCase: "mcmed-v086-s1",
};
