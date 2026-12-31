import { state, el, api, title, note } from "./util.js";
import { fieldsView } from "./fields.js";
import { benchmarkView } from "./benchmark.js";
import { portfolioView } from "./portfolio.js";
import { tiebackView } from "./tieback.js";

const main = document.getElementById("main"), input = document.getElementById("field"), list = document.getElementById("field-list");
const VIEWS = { benchmark: benchmarkView, fields: fieldsView, portfolio: portfolioView, tieback: tiebackView };
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked: the choice lasts for this page only */ } };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
let names = [], loadedDb = null;

const address = () => ({
  benchmark: `#/benchmark/${state.db}/${encodeURIComponent(state.field ?? "")}`,
  fields: `#/fields/${state.db}/${encodeURIComponent(state.field ?? "")}/${state.section}`,
  portfolio: "#/portfolio",
  tieback: "#/tieback" + (state.target ? "/" + state.target : ""),
})[state.space];

/** Everything that depends on one field is dropped when the field changes; benchmark and portfolio settings stay. */
export function go(change) {
  const before = `${state.db}|${state.field}`;
  Object.assign(state, change);
  if (before !== `${state.db}|${state.field}`) state.econ = null, delete state.files.prognosis;
  if (location.hash !== address()) location.hash = address(); else route();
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
  if (["NCS", "UKCS"].includes(db)) state.db = db;
  if (field) state.field = decodeURIComponent(field);
  if (state.space === "fields") state.section = section || "overview";
  document.querySelectorAll("[data-space]").forEach((a) => (a.dataset.space === state.space ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.querySelectorAll("[data-db]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.db === state.db)));
  document.querySelector(".picker").hidden = !fielded;
  if (fielded) {
    try {
      if (loadedDb !== state.db) main.replaceChildren(el("div", { class: "loading", role: "status" }, "Loading the field list."));
      await names_(state.db);
      if (mine !== turn) return;
      if (!names.includes(state.field)) state.field = names.includes(recall("ncs-field-" + state.db)) ? recall("ncs-field-" + state.db) : names.includes("OSEBERG") ? "OSEBERG" : names[0];
      remember("ncs-field-" + state.db, state.field);
      input.value = title(state.field);
    } catch (error) {
      if (mine !== turn) return;
      if (state.space === "fields") { main.replaceChildren(el("h1", {}, "Field list unavailable"), note(error.message, "error"), el("button", { type: "button", class: "act", onclick: route }, "Try again")); return; }
    }
  }
  document.title = (state.space === "portfolio" ? "Portfolio" : state.space === "tieback" ? "Tieback" : state.space === "fields" ? title(state.field) : "Benchmark") + " | ncs-benchmarking";
  VIEWS[state.space](main);
}

// ---------------------------------------------------------------- field search box

let options = [], active = -1;
function suggest(text) {
  const q = text.trim().toLowerCase();
  options = names.filter((n) => n.toLowerCase().includes(q)).sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q));
  active = options.length && q ? 0 : -1;
  list.replaceChildren(...(options.length ? options.map((n, i) => el("li", { role: "option", id: "opt" + i, "aria-selected": String(i === active), onpointerdown: (e) => { e.preventDefault(); choose(n); } }, title(n))) : [el("li", {}, "No field with that name")]));
  open(true);
}
function open(on) { list.hidden = !on; input.setAttribute("aria-expanded", String(on)); if (!on || active < 0) input.removeAttribute("aria-activedescendant"); else input.setAttribute("aria-activedescendant", "opt" + active); }
function choose(name) { open(false); input.value = title(name); input.blur(); go({ field: name }); }
input.addEventListener("focus", () => { input.select(); suggest(""); });
input.addEventListener("input", () => suggest(input.value));
input.addEventListener("blur", () => { open(false); if (state.field) input.value = title(state.field); });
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

document.querySelectorAll("[data-db]").forEach((b) => b.addEventListener("click", () => { if (b.dataset.db !== state.db) go({ db: b.dataset.db, field: null }); }));
const theme = document.getElementById("theme"), root = document.documentElement;
const label = () => (theme.textContent = root.dataset.theme === "dark" ? "Light mode" : "Dark mode");
theme.addEventListener("click", () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; remember("ncs-theme", root.dataset.theme); label(); dispatchEvent(new Event("themechange")); });
label();
document.getElementById("refresh").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { await api("refresh"); loadedDb = null; await route(); } catch (error) { main.prepend(note(error.message, "error")); } finally { e.target.disabled = false; }
});
document.querySelectorAll("[data-space]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); scrollTo(0, 0); go({ space: a.dataset.space, target: null }); }));
addEventListener("hashchange", route);
api("meta").then((m) => { state.meta = m; document.getElementById("demo").hidden = !m.demo; }).catch(() => {});
route();
