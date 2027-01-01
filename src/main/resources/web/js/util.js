/** Shared state, server calls, formatting and small interface pieces. */

export const state = { space: "benchmark", db: "NCS", field: null, section: "overview", target: null, subject: null, bm: null, pf: null, econ: null, files: {}, scenarios: {}, meta: {} };

export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else if (key in node && !["list", "for", "width", "height"].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export async function api(path, body = {}) {
  let response;
  try {
    response = await fetch("api/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error("The ncs-benchmarking server is not responding. Check that it is still running, then try again."); }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  if (path !== "meta") savedNote(response.headers.get("X-Saved"));
  return data;
}

/** Says so when an answer rests on the copy that was saved when the app was published. */
function savedNote(day) {
  const node = document.getElementById("saved");
  node.hidden = !day;
  if (day) node.textContent = `Shown from a copy of the public data saved on ${new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. The latest data is loading in the background and is used the next time you open a view.`;
}

export const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
export function fmt(v, digits = 0, unit = "") {
  return isNumber(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−") + (unit ? " " + unit : "") : "—";
}
export const pct = (v, digits = 0) => (isNumber(v) ? fmt(100 * v, digits) + "%" : "—");
export const smart = (v) => (!isNumber(v) ? "—" : fmt(v, v === 0 || Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= .1 ? 2 : 4));
export const title = (t) => String(t ?? "").toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\bFpso\b/g, "FPSO");
/** "NCS::OSEBERG" → "Oseberg", with UK fields marked when both shelves are shown. */
export function fieldLabel(key, both = false) {
  const [country, name] = String(key).includes("::") ? key.split("::") : [null, key];
  return title(name) + (both && country === "UKCS" ? " (UK)" : "");
}
/** What the benchmark is about: a field, or a discovery or own case when one is chosen as subject. */
export const focusKey = () => state.subject ? `${state.subject.kind}::${state.subject.key}` : (state.db === "NCS" ? "NCS::" : "UKCS::") + state.field;

export const focusName = () => state.subject?.name ?? fieldLabel(state.field);

export function save(name, content, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el("a", { href: url, download: name.replace(/[^\p{L}\d._-]+/gu, "_") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function toCsv(rows) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    if (v === null || v === undefined) return "";
    let text = Array.isArray(v) ? v.join("; ") : String(v);
    if (typeof v !== "number" && /^[=+\-@\t]/.test(text)) text = "'" + text;    // stops spreadsheets running text as a formula
    return /[",\n;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return "\uFEFF" + [columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n");
}
export const saveCsv = (name, rows) => save(name + ".csv", toCsv(rows));
export const csvButton = (label, name, rows) => el("button", { type: "button", class: "act off", onclick: () => saveCsv(name, rows) }, label);

export const note = (text, kind = "") => el("p", { class: "note " + kind }, text);
export const warnings = (list) => (list || []).map((w) => note(w));
export const how = (...items) => el("details", { class: "how" }, el("summary", {}, "How this is calculated"), el("ul", { class: "notes" }, items.map((i) => el("li", {}, i))));
export const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
export const kpis = (items) => el("dl", { class: "kpis" }, items.map(([label, value, unit]) => el("div", {}, el("dt", {}, label), el("dd", {}, value, unit ? el("small", {}, unit) : null))));
export const facts = (rows) => el("table", { class: "facts" }, el("tbody", {}, rows.map(([label, value]) => el("tr", {}, el("th", { scope: "row" }, label), el("td", {}, value ?? "—")))));
export const tags = (list, main) => (list?.length ? list.map((t) => el("span", { class: t === main ? "tag main" : "tag" }, t)) : "—");

const NAMES = { build: "Host or tieback", first_year: "First production", to_plan: "Discovery to plan, years", to_first: "Plan to production, years", total: "Discovery to production, years",  what: "Result", chance: "Chance it pays", range: "Range USD/bbl", first: "First estimate", latest: "Latest estimate", change: "Change", pdo_year: "Plan approved", capex_boe: "Investment NOK/boe", adds: "Adds to the project bn NOK", npv_alone: "Value alone bn NOK", npv_apart: "Each alone bn NOK", gain: "Gain bn NOK", facility: "Host", members: "Discoveries",  breakeven: "Breakeven", breakeven_oil: "Breakeven USD/bbl", breakeven_gas: "With gas at NOK/Sm³", capex_mnok: "Investment MNOK", discovery_year: "Discovered", npv: "Value bn NOK", npv_p90: "Low value (P90) bn NOK", npv_p10: "High value (P10) bn NOK", npv_before_tax: "Before tax bn NOK", value_per_capex: "Value before tax per invested", capex: "Investment bn NOK", best_host: "Best host", best_km: "Best host km", published_bn: "Published bn NOK", price_year: "Price year", today_bn: "In today's money", model_bn: "Cost rule", rf_initial_text: "Initial (text)", rf_expected_text: "Expected (text)", depth_mid_m: "Depth m", pt_confidence: "Confidence", pt_source: "Source", hpht_label: "HPHT", included_in_selected_profile: "Included", exclusion_reason: "Reason if not", years_on: "Year", pct: "% a year", formations_text: "Formations", groups_text: "Groups", concept_text: "Concept", main_age: "Age", main_lithology: "Lithology", source_url: "Source", value_min: "Value", value_max: "To",  fldName: "Field", field_name: "Field", hc_type: "Phase", drainage_strategy: "Drainage", inplace_oe: "In place o.e.", recoverable_oe: "Recoverable o.e.", remaining_oe: "Remaining o.e.", cum_oe: "Produced o.e.",
  rf_oil: "RF oil", concept_text: "Concept", rf_gas: "RF gas", rf_oe: "RF o.e.", oe: "o.e.", ngl: "NGL", gor: "GOR", n: "Fields", p90: "P90, low", p50: "P50", p10: "P10, high", capex_nok_boe: "CAPEX NOK/boe", company_name: "Company", company: "Shelf", km: "Distance km", host_km: "Platform km", host: "Nearest host", oe_share: "o.e. share", room: "Room", years_left: "Years left", water_depth_m: "Water depth m", resource_class: "Resource class", main_concept: "Concept", startup: "Start-up", last_year: "Latest full year", status: "Status", match: "Match", score: "Score", pressure_bar: "Pressure bar", temperature_c: "Temperature °C" };
export const heading = (c) => NAMES[c] || (c.startsWith("wlb") ? c.slice(3).replace(/([a-z])([A-Z])/g, "$1 $2") : (c[0].toUpperCase() + c.slice(1)).replaceAll("_", " ").replace(/\bmnok\b/, "MNOK").replace(/\bmboe\b/, "million boe").replace(/\bmmbbl\b/, "million bbl").replace(/\bpct\b/, "%"));

/** Sortable table. Percent columns are passed in `percent`; the highlighted row carries the focus colour. */
export function table(name, rows, { columns, percent = [], on, limit = 150, csv = rows, cells = {} } = {}) {
  if (!rows?.length) return el("p", { class: "empty" }, `${name}: nothing to show.`);
  columns ||= [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const numeric = new Set(columns.filter((c) => rows.some((r) => isNumber(r[c])) && rows.every((r) => r[c] === null || r[c] === undefined || isNumber(r[c]))));
  const whole = new Set([...numeric].filter((c) => rows.every((r) => !isNumber(r[c]) || Number.isInteger(r[c]))));
  const year = (c) => /year$|^year/i.test(c) && !/years|per/.test(c);
  const show = (r, c) => {
    if (cells[c]) return cells[c](r);
    const v = r[c];
    if (v === null || v === undefined || v === "") return "—";
    if (percent.includes(c)) return pct(v);
    if (c === "company" ) return String(v).split("::")[0] === "NCS" ? "Norway" : "UK";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (isNumber(v)) return year(c) ? String(v) : whole.has(c) ? fmt(v) : smart(v);
    if (Array.isArray(v)) return v.join(", ") || "—";
    if (/^https:\/\//.test(v)) return link(v, "Open source");
    return c === "fldName" ? fieldLabel(v) : String(v);
  };
  let sort = null, down = false, all = false;
  const body = el("tbody"), more = el("button", { type: "button", class: "plain", onclick: () => { all = true; draw(); } });
  const buttons = columns.map((c) => el("button", { type: "button", onclick: () => { down = sort === c ? !down : numeric.has(c); sort = c; draw(); } }, heading(c)));
  const heads = columns.map((c, i) => el("th", { scope: "col", class: numeric.has(c) ? "n" : "" }, buttons[i]));
  function draw() {
    const order = sort ? [...rows].sort((a, b) => {
      const [x, y] = [a[sort], b[sort]], [mx, my] = [x === null || x === undefined, y === null || y === undefined];
      if (mx || my) return mx - my;
      return (numeric.has(sort) ? x - y : String(x).localeCompare(String(y), "nb")) * (down ? -1 : 1);
    }) : rows;
    heads.forEach((h, i) => (columns[i] === sort ? h.setAttribute("aria-sort", down ? "descending" : "ascending") : h.removeAttribute("aria-sort")));
    body.replaceChildren(...order.slice(0, all ? undefined : limit).map((r) => el("tr", { class: on?.(r) ? "on" : "" }, columns.map((c) => {
      const content = show(r, c);
      return el("td", { class: numeric.has(c) ? "n" : "", title: typeof content === "string" && content.length > 40 ? content : null }, content);
    }))));
    more.hidden = all || rows.length <= limit;
    more.textContent = `Show all ${rows.length} rows`;
  }
  draw();
  return el("section", { class: "table" }, el("header", {}, el("h3", {}, name), el("button", { type: "button", class: "plain", onclick: () => saveCsv(name, csv) }, "Download CSV")),
    el("div", { class: "scroll", tabIndex: 0, role: "region", "aria-label": name }, el("table", {}, el("thead", {}, el("tr", {}, heads)), body)), more);
}

// ---------------------------------------------------------------- controls

export function select(label, options, value, change) {
  const input = el("select", { onchange: () => change(entries[input.selectedIndex][0]) });
  const entries = options.map((o) => (Array.isArray(o) ? o : [o, String(o)]));
  input.append(...entries.map(([v, text]) => el("option", { selected: v === value }, text)));
  return el("label", {}, label, input);
}
export function numberInput(label, value, change, attributes = {}) {
  const input = el("input", { type: "number", inputMode: "decimal", step: "any", value: value ?? "", ...attributes, onchange: () => {
    const v = input.value === "" ? null : Number(input.value);
    if (input.checkValidity()) change(v); else input.reportValidity();
  } });
  return el("label", {}, label, input);
}
export function range(label, value, limits, change) {
  const inputs = [0, 1].map((i) => el("input", { type: "number", step: "any", value: value?.[i] ?? limits[i], min: limits[0], max: limits[1], "aria-label": `${label}, ${i ? "to" : "from"}`, onchange: () => {
    const [a, b] = inputs.map((n, k) => (n.value === "" ? limits[k] : Number(n.value)));
    change(a <= limits[0] && b >= limits[1] ? null : [Math.min(a, b), Math.max(a, b)]);
  } }));
  return el("div", { class: "control" }, label, el("div", { class: "pair" }, inputs));
}
export const check = (label, value, change) => { const input = el("input", { type: "checkbox", checked: value, onchange: () => change(input.checked) }); return el("label", { class: "check" }, input, label); };
export function many(label, options, chosen, change, any = "Any") {
  const entries = options.map((o) => (Array.isArray(o) ? o : [o, String(o)])), picked = new Set(chosen);
  const text = () => (picked.size === 0 ? any : picked.size <= 2 ? entries.filter(([v]) => picked.has(v)).map(([, n]) => n).join(", ") || `${picked.size} chosen` : `${picked.size} chosen`);
  const summary = el("summary", { "aria-label": label }, text());
  const items = entries.map(([v, name]) => { const node = check(name, picked.has(v), (on) => { on ? picked.add(v) : picked.delete(v); summary.textContent = text(); change([...picked]); }); node.dataset.name = name.toLowerCase(); return node; });
  const find = entries.length > 12 ? el("input", { type: "search", placeholder: "Find", "aria-label": `Find in ${label}`, oninput: () => items.forEach((i) => (i.hidden = !i.dataset.name.includes(find.value.toLowerCase()))) }) : null;
  return el("div", { class: "control" }, label, el("details", { class: "many", onkeydown: (e) => { if (e.key === "Escape") { e.currentTarget.open = false; summary.focus(); } } }, summary, el("div", {}, find, items.length ? items : el("span", {}, "No values reported"))));
}
document.addEventListener("click", (e) => document.querySelectorAll(".many[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
export function segment(label, options, value, change) {
  const buttons = options.map(([v, text]) => el("button", { type: "button", "aria-pressed": String(v === value), onclick: () => { buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === v))); change(v); } }, text));
  return el("div", { class: "segment", role: "group", "aria-label": label }, buttons);
}
export function tabs(options, value, change) {
  const buttons = options.map(([v, text]) => el("button", { type: "button", role: "tab", "aria-selected": String(v === value), tabIndex: v === value ? 0 : -1, onclick: () => pick(v), onkeydown: (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { const i = (options.findIndex(([o]) => o === v) + step + options.length) % options.length; pick(options[i][0]); buttons[i].focus(); }
  } }, text));
  const pick = (v) => { buttons.forEach((b, i) => { const on = options[i][0] === v; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; }); change(v); };
  return el("div", { class: "sub", role: "tablist" }, buttons);
}

// ---------------------------------------------------------------- price level

/** One choice of price level for every view that compares investment. It lasts until the page is reloaded. */
export const prices = { mode: "cpi", later: 3, extra: 0, base: null };
export const priceYear = () => prices.base ?? state.meta.year;
export const priceBody = () => ({ prices: prices.mode, later: prices.later, extra: prices.extra, baseYear: priceYear(), index: prices.mode === "file" ? state.files.index : undefined });
export const priceWord = () => (prices.mode === "none" ? "as reported" : `${priceYear()} prices`);
export function priceControls(change) {
  const put = (k) => (v) => { prices[k] = v ?? { later: 3, extra: 0, base: null }[k]; change(); }, on = prices.mode !== "none", rate = { min: -20, max: 50 };
  return [select("Adjust for inflation with", [["cpi", "Consumer prices (SSB)"], ["rate", "A fixed yearly rate"], ["file", "My own index"], ["none", "No adjustment"]], prices.mode, put("mode")), on ? numberInput("In prices of year", priceYear(), put("base"), { min: 1960, max: 2100, step: 1 }) : null,
    prices.mode === "cpi" ? numberInput("Growth after 2025, % a year", prices.later, put("later"), { ...rate, title: "Statistics Norway's last full year is 2025. Later years use this rate." }) : prices.mode === "rate" ? numberInput("Growth, % a year", prices.later, put("later"), rate) : null,
    ["cpi", "rate"].includes(prices.mode) ? numberInput("Extra cost growth, % a year", prices.extra, put("extra"), { ...rate, title: "For costs that rise faster or slower than prices in general." }) : null];
}
export const priceNote = "Consumer prices are Statistics Norway's yearly averages (table 14709). They follow what households pay. Offshore costs have at times moved very differently, for example rising much faster up to 2013 and then falling, so use Extra cost growth or your own index to test that.";

/** File chooser. The file stays in this browser tab and is sent only with calculations that use it. */
export function upload(key, label, accept, change) {
  const status = el("span", { class: "quiet" }), clear = el("button", { type: "button", class: "plain", onclick: () => { delete state.files[key]; show(); change(); } }, "Remove file");
  const show = () => { status.textContent = state.files[key]?.name ?? "No file chosen"; clear.hidden = !state.files[key]; };
  const input = el("input", { type: "file", accept, "aria-label": label, onchange: async () => {
    const file = input.files[0];
    if (!file) return;
    const data = await new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = fail; r.readAsDataURL(file); });
    state.files[key] = { name: file.name, content: data.slice(data.indexOf(",") + 1) };
    input.value = "";
    show();
    change();
  } });
  show();
  return el("div", { class: "row" }, el("span", { class: "act off file" }, label, input), status, clear);
}

/** Runs a load, ignoring results that arrive after a newer request for the same place. */
const turns = new WeakMap();
export async function into(node, load, render, { keep = false } = {}) {
  const turn = (turns.get(node) || 0) + 1;
  turns.set(node, turn);
  if (keep && node.childElementCount) node.classList.add("busy");
  else node.replaceChildren(el("div", { class: "loading", role: "status" }, "Loading data. The first load of a source can take up to a minute."));
  try {
    const data = await load();
    if (turns.get(node) !== turn) return;
    node.replaceChildren(...[render(data)].flat(4).filter(Boolean));
  } catch (error) {
    if (turns.get(node) !== turn) return;
    if (!(error instanceof Error) || error.stack?.includes("TypeError")) console.error(error);
    node.replaceChildren(note(error.message, "error"), el("button", { type: "button", class: "act off", onclick: () => into(node, load, render) }, "Try again"));
  }
  node.classList.remove("busy");
}
