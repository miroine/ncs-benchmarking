import { state, el, api, title, note, smart, focusKey, focusName } from "./util.js";
import { peers } from "./plot.js";
import { restore } from "./mine.js";
import { short } from "./shelfmap.js";
import { openTutorial } from "./tutorial.js";
import { fieldsView } from "./fields.js";
import { benchmarkView, openDiscoveries, forget } from "./benchmark.js";
import { portfolioView } from "./portfolio.js";
import { tiebackView } from "./tieback.js";

const main = document.getElementById("main"), input = document.getElementById("field"), list = document.getElementById("field-list");
const VIEWS = { benchmark: benchmarkView, fields: fieldsView, portfolio: portfolioView, tieback: tiebackView };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked: the choice lasts for this page only */ } };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
let names = [], loadedDb = null;
/** The choice of what to look at. It sits in the top bar for Fields and at the head of the page for Benchmark. */
export const picker = document.querySelector(".picker");

const address = () => ({
  benchmark: state.subject ? `#/benchmark/${state.subject.kind}/${encodeURIComponent(state.subject.key)}` : `#/benchmark/${state.db}/${encodeURIComponent(state.field ?? "")}`,
  fields: `#/fields/${state.db}/${encodeURIComponent(state.field ?? "")}/${state.section}`,
  portfolio: "#/portfolio",
  tieback: "#/tieback" + (state.target ? "/" + state.target : ""),
})[state.space];

/** Everything that depends on one field is dropped when the field changes; benchmark and portfolio settings stay. */
export function go(change) {
  const before = `${state.db}|${state.field}`;
  if (!("subject" in change) && ("field" in change || "db" in change)) state.subject = null;
  Object.assign(state, change);
  if (before !== `${state.db}|${state.field}`) state.econ = null, delete state.files.prognosis;
  if (location.hash !== address()) location.hash = address(); else route();
}

/** Settles which discovery or own case an address means. Returns null when there is none, and the page falls back to a field. */
async function settle(kind, key) {
  if (kind === "MINE") { restore(); const c = state.mine.find((m) => m.name === key) ?? state.mine[0]; return c ? { kind, key: c.name, name: c.name } : null; }
  const all = await openDiscoveries(), want = key || recall("ncs-discovery"), d = all.find((x) => String(x.id) === want) ?? [...all].sort((a, b) => b.oe - a.oe)[0];
  if (d) remember("ncs-discovery", String(d.id));
  return d ? { kind, key: String(d.id), name: short(d.name) } : null;
}

async function names_(db) {
  if (loadedDb === db) return;
  const data = await api("fields", { db });
  names = data.fields;
  loadedDb = db;
}

let turn = 0;
async function route() {
  const mine = ++turn;
  const [, space = "benchmark", db, field, section] = location.hash.split("/");
  state.space = VIEWS[space] ? space : "benchmark";
  const fielded = ["benchmark", "fields"].includes(state.space);
  if (state.space === "tieback") state.target = /^\d+$|^-?[\d.]+,-?[\d.]+$/.test(decodeURIComponent(db ?? "")) ? decodeURIComponent(db) : null;
  peers.use = null;
  const special = state.space === "benchmark" && ["DISC", "MINE"].includes(db);
  if (["NCS", "UKCS"].includes(db)) { state.db = db; if (state.space === "benchmark") state.subject = null; }
  if (special) {
    if (db === "DISC") main.replaceChildren(el("div", { class: "loading", role: "status" }, "Loading the open discoveries."));
    try { state.subject = await settle(db, decodeURIComponent(field ?? "")); } catch (error) { if (mine === turn) { home(); main.replaceChildren(el("h1", {}, "Discovery list unavailable"), note(error.message, "error"), el("button", { type: "button", class: "act", onclick: route }, "Try again")); } return; }
    if (mine !== turn) return;
    // The address always names what is shown, without adding a step to the browser history.
    if (location.hash !== address()) history.replaceState(null, "", address());
  } else if (field) state.field = decodeURIComponent(field);
  if (state.space === "fields") state.section = section || "overview";
  document.querySelectorAll("[data-space]").forEach((a) => (a.dataset.space === state.space ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  picker.querySelectorAll("[data-db]").forEach((b) => { const own = ["DISC", "MINE"].includes(b.dataset.db); b.hidden = own && state.space !== "benchmark"; b.setAttribute("aria-pressed", String(b.dataset.db === (state.space === "benchmark" && state.subject ? state.subject.kind : state.db))); });
  picker.hidden = !fielded;
  if (state.space !== "benchmark") home();
  if (special && state.subject) input.value = shown();
  else if (fielded) {
    if (special) return go({ subject: null });
    try {
      if (loadedDb !== state.db) main.replaceChildren(el("div", { class: "loading", role: "status" }, "Loading the field list."));
      await names_(state.db);
      if (mine !== turn) return;
      if (!names.includes(state.field)) state.field = names.includes(recall("ncs-field-" + state.db)) ? recall("ncs-field-" + state.db) : names.includes("OSEBERG") ? "OSEBERG" : names[0];
      remember("ncs-field-" + state.db, state.field);
      input.value = shown();
    } catch (error) {
      if (mine !== turn) return;
      if (state.space === "fields") { main.replaceChildren(el("h1", {}, "Field list unavailable"), note(error.message, "error"), el("button", { type: "button", class: "act", onclick: route }, "Try again")); return; }
    }
  }
  document.title = (state.space === "portfolio" ? "Portfolio" : state.space === "tieback" ? "Tieback" : state.space === "fields" ? title(state.field) : "Benchmark") + " | ncs-benchmarking";
  VIEWS[state.space](main);
}

// ---------------------------------------------------------------- field search box

const home = () => document.querySelector(".top").insertBefore(picker, document.querySelector(".tools"));
const subjectOf = () => (state.space === "benchmark" ? state.subject : null), shown = () => (subjectOf() ? focusName() : title(state.field));
/** What the search box offers: fields of one shelf, open discoveries, or own cases. */
function entries() {
  const kind = subjectOf()?.kind;
  if (kind === "MINE") return state.mine.map((c) => ({ key: c.name, text: c.name, find: c.name }));
  if (kind === "DISC") return (openDiscoveries.last ?? []).map((d) => ({ key: String(d.id), text: short(d.name), find: d.name, more: `${smart(d.oe)} million Sm³ o.e., found ${d.year ?? "—"}` })).sort((a, b) => a.text.localeCompare(b.text, "nb"));
  return names.map((n) => ({ key: n, text: title(n), find: n }));
}
let options = [], active = -1;
function suggest(text) {
  const q = text.trim().toLowerCase();
  options = entries().filter((n) => n.find.toLowerCase().includes(q)).sort((a, b) => b.text.toLowerCase().startsWith(q) - a.text.toLowerCase().startsWith(q));
  active = options.length && q ? 0 : -1;
  list.replaceChildren(...(options.length ? options.map((n, i) => el("li", { role: "option", id: "opt" + i, "aria-selected": String(i === active), onpointerdown: (e) => { e.preventDefault(); choose(n); } }, n.text, n.more ? el("small", {}, n.more) : null)) : [el("li", {}, "Nothing with that name")]));
  open(true);
}
function open(on) { list.hidden = !on; input.setAttribute("aria-expanded", String(on)); if (!on || active < 0) input.removeAttribute("aria-activedescendant"); else input.setAttribute("aria-activedescendant", "opt" + active); }
function choose(entry) { open(false); input.value = entry.text; const s = subjectOf(); input.blur(); go(s ? { subject: { kind: s.kind, key: entry.key, name: entry.text } } : { field: entry.key }); }
input.addEventListener("focus", () => { input.select(); suggest(""); });
input.addEventListener("input", () => suggest(input.value));
input.addEventListener("blur", () => { open(false); if (state.field || state.subject) input.value = shown(); });
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && options[active]) choose(options[active]);
  else if (e.key === "Escape") input.blur();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!options.length) return;
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    list.children[active].scrollIntoView({ block: "nearest" });
    open(true);
  }
});

picker.querySelectorAll("[data-db]").forEach((b) => b.addEventListener("click", () => { 
  const kind = b.dataset.db, now = subjectOf()?.kind ?? state.db;
  if (kind === now) return;
  if (kind === "MINE") { restore(); if (!state.mine.length) { const panel = main.querySelector(".mine"); if (panel) { panel.open = true; panel.scrollIntoView({ block: "center", behavior: "smooth" }); } return; } }
  if (kind === "DISC" || kind === "MINE") return go({ subject: { kind, key: "", name: "" } });
  go(kind === state.db ? { subject: null } : { db: kind, field: null });
}));
const theme = document.getElementById("theme"), root = document.documentElement;
const label = () => (theme.textContent = root.dataset.theme === "dark" ? "Light mode" : "Dark mode");
theme.addEventListener("click", () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; remember("ncs-theme", root.dataset.theme); label(); dispatchEvent(new Event("themechange")); });
label();
document.getElementById("refresh").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { await api("refresh"); loadedDb = null; forget(); await route(); } catch (error) { main.prepend(note(error.message, "error")); } finally { e.target.disabled = false; }
});
document.querySelectorAll("[data-space]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); scrollTo(0, 0); go({ space: a.dataset.space, target: null }); }));
// Shown until the reader has opened the video or hidden the line. The link in the top bar always stays.
const welcome = document.getElementById("welcome"), met = () => { welcome.hidden = true; remember("ncs-welcome", "seen"); };
welcome.hidden = recall("ncs-welcome") === "seen";
document.getElementById("hide").addEventListener("click", met);
[welcome.querySelector(".name"), document.getElementById("tutorial")].forEach((b) => b.addEventListener("click", () => { met(); openTutorial(); }));
addEventListener("hashchange", route);
api("meta").then((m) => { state.meta = m; document.getElementById("demo").hidden = !m.demo; }).catch(() => {});
route();
