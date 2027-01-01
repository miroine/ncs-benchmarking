/** The tutorial video, played inside the app. The text is the same as the strip under the picture. */
import { el } from "./util.js";

/** Start of each part in seconds, its name, and what the strip says from which second. */
const PARTS = [
  [0, "Choose a field to benchmark", [[0, "The row at the top sets what you compare: a field in Norway or the UK, a discovery, or your own data."], [17.8, "Each curtain is one field's yearly production. The orange one is in focus, here Oseberg."], [33.4, "The summary describes the peer group: 394 fields, with median peak, oil recovery factor and injectors per producer."], [53.7, "Narrow the group with the filters, or press Compare with the 15 closest fields."]]],
  [67.6, "Benchmark a discovery", [[67.6, "Choose Discoveries and type a name. The list shows each volume and the year it was found."], [83.6, "Wisting is now in focus. It was found in 2013, with 74.4 million Sm³ o.e. in SODIR's estimate."], [100.6, "Its yearly profile, wells and investment are modelled by this app. They are not the operator's plans."], [118.8, "Use the sliders to scale resources and investment. A discovery never counts in the medians."]]],
  [135.2, "Zoom, move and select", [[135.2, "Zoom: drag a box, turn the mouse wheel, or press plus and minus. Double-click to reset."], [150.6, "Move: choose the arrows and drag. Select: drag a box to name the fields inside and compare only those."]]],
  [168.63, "Read the peer band", [[168.6, "Turn off Show each field to see the peer group as a band. The dashed line is the median."], [184.7, "P90 is the low case: nine fields in ten are above it. P10 is the high case: one in ten is above it."], [202.7, "Oseberg peaked at 29.2 million Sm³ o.e. in year 6. To compare shape rather than size, choose % of recoverable."]]],
  [222.77, "See where the field stands", [[222.8, "Open the Position tab. Each dot is a field, the white tick is the median and the orange dot is Oseberg."], [246.7, "Oseberg's oil recovery factor is 57%, higher than 82% of its peers."], [262.2, "A higher value is not always better. Water cut is one example."], [276.6, "Open How this is calculated to see what each measure means."]]],
  [290.53, "Look at one field", [[290.5, "The Fields page gathers what is published about one field, here Oseberg."], [305.5, "The top row shows volumes produced so far. The bars show each year's oil, gas and NGL."], [323.3, "Use the tabs for wells, reserves, investments, economics and the map. Brief makes a one-page summary."]]],
  [344.23, "Find similar fields", [[344.2, "Analogues ranks Norwegian fields by how closely they match. Oseberg Sør comes first, at 86%."], [363.3, "Set how much each trait matters, then press Benchmark against these 10."]]],
  [378.07, "Screen a tieback", [[378.1, "The Tieback page looks for platforms that could take a discovery. Hosts are ranked by breakeven in USD per bbl."], [398.0, "Wisting has no processing platform within 60 km. Widen the search to see hosts farther away."], [414.4, "Change resources, investment and operating cost with the sliders. Open Assumptions for prices and discount rate."], [434.5, "Treat the results as rough screening, not as a basis for an investment decision."]]],
  [448.83, "Compare companies", [[448.8, "Portfolio shows production, investment and outlook by company."], [462.3, "It uses today's published ownership for every year, so past deals are not reflected."], [480.6, "Data comes from SODIR and NSTA. Check important numbers against the source."]]]];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function openTutorial() {
  const video = el("video", { controls: true, preload: "metadata", poster: "media/tutorial.jpg", src: "media/tutorial.mp4" }), now = el("p", { class: "now", "aria-hidden": "true" });
  video.setAttribute("playsinline", "");
  const failed = el("p", { class: "note error", hidden: true }, "The video did not load. Check your connection and open it again. The text below covers the same steps.");
  video.addEventListener("error", () => { failed.hidden = false; });
  const items = PARTS.map(([at, name, text]) => el("li", {}, el("button", { type: "button", onclick: () => { video.currentTime = at + .05; video.play().catch(() => {}); dialog.scrollTo({ top: 0, behavior: "smooth" }); } }, el("span", {}, clock(at)), name), el("p", {}, text.map(([, t]) => t).join(" "))));
  const mark = () => {
    const t = video.currentTime + .1, i = Math.max(0, PARTS.findLastIndex(([at]) => at <= t));
    items.forEach((li, k) => (k === i ? li.setAttribute("aria-current", "true") : li.removeAttribute("aria-current")));
    now.textContent = (PARTS[i][2].findLast(([at]) => at <= t) ?? PARTS[i][2][0])[1];
  };
  video.addEventListener("timeupdate", mark);
  const dialog = el("dialog", { class: "full tutorial", "aria-label": "Tutorial" }, el("header", {}, el("h2", {}, "Tutorial"), el("button", { type: "button", class: "plain", onclick: () => dialog.close() }, "Close")), video, now, failed, el("h3", {}, "Jump to a part"), el("ol", { class: "parts" }, items));
  dialog.addEventListener("close", () => { video.pause(); video.removeAttribute("src"); video.load(); dialog.remove(); });
  mark();
  document.body.append(dialog);
  dialog.showModal();
}
