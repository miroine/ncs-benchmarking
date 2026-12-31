/** The reader's own cases. Files are read and calculated here in the browser; nothing on this page is sent to the server. */
import { state, el, save, select, numberInput, check, isNumber, smart, title } from "./util.js";

const KEEP = "ncs-own-cases", BOE = 6.28981, BCF = 35.3147;
const PHASES = [["OIL", "Oil"], ["OIL/GAS", "Oil and gas"], ["GAS", "Gas"], ["GAS/CONDENSATE", "Gas and condensate"]];
/** Column, label, and the headings it is recognised by once units and punctuation are removed. */
const COLUMNS = [
  ["name", "Name", "name case field project discovery prospect"], ["hc_type", "Phase", "phase hc_type fluid type hydrocarbon_phase"], ["area", "Area", "area region"], ["discovery_year", "Discovery year", "discovery_year discovered year_discovered"],
  ["recoverable_oil", "Recoverable oil", "recoverable_oil oil_recoverable rec_oil reserves_oil oil_reserves"], ["recoverable_gas", "Recoverable gas", "recoverable_gas gas_recoverable rec_gas reserves_gas gas_reserves"], ["recoverable_oe", "Recoverable, oil equivalent", "recoverable_oe recoverable rec_oe reserves resources recoverable_boe"],
  ["inplace_oil", "Oil in place", "inplace_oil in_place_oil oil_in_place stoiip ooip"], ["inplace_gas", "Gas in place", "inplace_gas in_place_gas gas_in_place giip ogip"], ["inplace_oe", "In place, oil equivalent", "inplace_oe in_place in_place_oe inplace"],
  ["producers_drilled", "Producers", "producers producers_drilled production_wells"], ["injectors_drilled", "Injectors", "injectors injectors_drilled injection_wells"], ["capex_mnok", "Investment, million NOK", "capex capex_mnok investment investment_mnok capex_million_nok"],
  ["depth_mid_m", "Reservoir depth, m", "depth depth_m depth_mid_m reservoir_depth reservoir_depth_m"], ["pressure_bar", "Pressure, bar", "pressure pressure_bar"], ["temperature_c", "Temperature, °C", "temperature temperature_c"], ["drainage_strategy", "Drainage", "drainage drainage_strategy"],
  ["pdo_year", "Plan approval year", "pdo_year plan_approval_year plan_approved approval_year pdo"], ["first_year", "First production year", "first_year first_production_year first_production first_oil first_gas production_start start_up"]];
const YEARLY = { year: "year yr calendar_year", oil: "oil oil_mill_sm3 oil_msm3", gas: "gas gas_bill_sm3 gas_gsm3 gas_bsm3", ngl: "ngl", condensate: "condensate cond", water: "water produced_water water_msm3", oe: "oe o_e oil_equivalent", wells: "wells producers producing_wells active_producers n_wells" };
const VOLUMES = { oil: ["recoverable_oil", "inplace_oil", "recoverable_oe", "inplace_oe"], gas: ["recoverable_gas", "inplace_gas"] };

const store = () => { try { if (state.mineKept) localStorage.setItem(KEEP, JSON.stringify(state.mine)); else localStorage.removeItem(KEEP); } catch { /* storage is optional */ } };
export function restore() {
  if (state.mine) return;
  state.mine = [];
  try { const kept = JSON.parse(localStorage.getItem(KEEP)); if (Array.isArray(kept)) { state.mine = kept; state.mineKept = true; } } catch { /* nothing kept */ }
}

// ---------------------------------------------------------------- reading

const plain = (h) => String(h ?? "").toLowerCase().replace(/[([].*?[)\]]/g, "").replace(/[^\p{L}\d]+/gu, "_").replace(/^_+|_+$/g, "");
/** 1234.5, "1 234,5" and "1,234.5" all read as the same number. Returns NaN for text that is not a number. */
export function toNumber(v) {
  if (typeof v === "number") return v;
  let t = String(v ?? "").replace(/[\s\u00a0\u202f]/g, "").replace("−", "-");
  if (!t) return null;
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (/^-?\d{1,3}(,\d{3}){2,}$/.test(t)) t = t.replace(/,/g, "");
  else t = t.replace(",", ".");
  return t === "" ? null : Number(t);
}

/** Text with headings, separated by tabs, semicolons or commas. */
export function grid(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0], mark = ["\t", ";", ","].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0], rows = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === mark) { rows.at(-1).push(cell); cell = ""; }
    else if (c === "\n") { rows.at(-1).push(cell); rows.push([]); cell = ""; }
    else if (c !== "\r") cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}

/** First sheet of an .xlsx file: a zip of XML parts, which browsers can open without a library. */
async function sheet(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), names = new Map(), decode = new TextDecoder();
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not an Excel .xlsx file. Save it as .xlsx or .csv.");
  for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
    const size = view.getUint16(at + 28, true);
    names.set(decode.decode(bytes.subarray(at + 46, at + 46 + size)), { method: view.getUint16(at + 10, true), length: view.getUint32(at + 20, true), start: view.getUint32(at + 42, true) });
    at += 46 + size + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const part = async (name) => {
    const f = names.get(name);
    if (!f) return null;
    const from = f.start + 30 + view.getUint16(f.start + 26, true) + view.getUint16(f.start + 28, true), raw = bytes.slice(from, from + f.length);
    const text = f.method === 0 ? decode.decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    return new DOMParser().parseFromString(text, "text/xml");
  };
  const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)], words = await part("xl/sharedStrings.xml"), shared = words ? tags(words, "si").map((s) => tags(s, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("")) : [];
  const book = await part("xl/workbook.xml"), links = await part("xl/_rels/workbook.xml.rels"), id = tags(book, "sheet")[0]?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  const target = tags(links, "Relationship").find((r) => r.getAttribute("Id") === id)?.getAttribute("Target") ?? "worksheets/sheet1.xml", page = await part(target.startsWith("/") ? target.slice(1) : "xl/" + target);
  return tags(page, "row").map((r) => {
    const out = [];
    for (const c of tags(r, "c")) {
      const place = [...(c.getAttribute("r") ?? "").replace(/\d/g, "")].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1, kind = c.getAttribute("t"), v = tags(c, "v")[0]?.textContent;
      out[place < 0 ? out.length : place] = kind === "s" ? shared[Number(v)] : kind === "inlineStr" ? tags(c, "t").map((t) => t.textContent).join("") : kind === "str" || kind === "b" || kind === "e" ? v : v === undefined ? "" : Number(v);
    }
    return Array.from(out, (c) => c ?? "");
  }).filter((r) => r.some((c) => String(c).trim() !== ""));
}

/** Turns a table with headings into cases. A year column with volumes makes it a set of profiles. */
export function cases(rows, fallback, units = "sm3") {
  if (rows.length < 2) throw new Error("Give a heading row and at least one row below it.");
  const heads = rows[0].map(plain), find = (words) => heads.findIndex((h) => words.split(" ").includes(h)), oil = units === "bbl" ? 1 / BOE : 1, gas = units === "bbl" ? 1 / BCF : 1;
  const number = (r, i, scale, what) => { if (i < 0 || String(r[i] ?? "").trim() === "") return null; const v = toNumber(r[i]); if (!Number.isFinite(v) || v < 0) throw new Error(`${what} must be a number of zero or more, but one row says "${r[i]}".`); return v * scale; };
  const out = new Map(), take = (r) => { const i = find(COLUMNS[0][2]), name = String((i < 0 ? "" : r[i]) || fallback).trim(), key = name.toLowerCase(); return out.get(key) ?? out.set(key, { name }).get(key); };
  const yearly = Object.fromEntries(Object.entries(YEARLY).map(([k, w]) => [k, find(w)]));
  if (yearly.year >= 0 && [yearly.oil, yearly.gas, yearly.oe].some((i) => i >= 0)) {
    for (const r of rows.slice(1)) {
      const year = toNumber(r[yearly.year]), c = take(r);
      if (year === null) continue;
      if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error(`"${r[yearly.year]}" is not a calendar year.`);
      const p = { year };
      for (const k of ["oil", "gas", "ngl", "condensate", "water", "oe", "wells"]) p[k] = number(r, yearly[k], k === "gas" ? gas : k === "wells" ? 1 : oil, k);
      p.oe ??= [p.oil, p.gas, p.ngl, p.condensate].some(isNumber) ? (p.oil ?? 0) + (p.gas ?? 0) + (p.ngl ?? 0) + (p.condensate ?? 0) : null;
      if ((c.profile ||= []).some((q) => q.year === year)) throw new Error(`${c.name} has the year ${year} twice. Add a name column if the table holds several cases.`);
      c.profile.push(p);
    }
  } else {
    const places = COLUMNS.map(([k, label, words]) => [k, label, find(words)]);
    if (!places.some(([k, , i]) => i >= 0 && !["name", "hc_type", "area", "drainage_strategy", "discovery_year", "pdo_year", "first_year"].includes(k))) throw new Error("No known heading was found. Download a template to see the headings.");
    for (const r of rows.slice(1)) {
      const c = take(r);
      for (const [k, label, i] of places) if (i >= 0 && k !== "name") {
        const text = String(r[i] ?? "").trim();
        c[k] = k === "hc_type" ? phase(text) : k === "area" ? text.toUpperCase() || null : k === "drainage_strategy" ? text || null : number(r, i, VOLUMES.oil.includes(k) ? oil : VOLUMES.gas.includes(k) ? gas : 1, label);
      }
    }
  }
  return [...out.values()];
}
const phase = (t) => { const s = t.toUpperCase(); return !s ? null : /GAS/.test(s) && /COND/.test(s) ? "GAS/CONDENSATE" : /GAS/.test(s) && /OIL|OLJE/.test(s) ? "OIL/GAS" : /GAS/.test(s) ? "GAS" : /OIL|OLJE/.test(s) ? "OIL" : null; };

/** Cases with the same name are joined, so a profile can be added to a case that already has volumes. */
export function add(list) {
  for (const c of list) {
    const old = state.mine.find((m) => m.name.toLowerCase() === c.name.toLowerCase());
    if (old) for (const [k, v] of Object.entries(c)) { if (v !== null && v !== undefined) old[k] = v; } else state.mine.push(c);
  }
  store();
}

// ---------------------------------------------------------------- the measures the charts use

const ratio = (a, b) => (isNumber(a) && isNumber(b) && b > 0 ? a / b : null), total = (...v) => (v.some(isNumber) ? v.reduce((s, x) => s + (isNumber(x) ? x : 0), 0) : null);
/** A case with its volumes and investment scaled as the reader wants. Wells, volumes in place and dates stay. */
export function scaledCase(c, volume, capex) {
  if (volume === 1 && capex === 1) return c;
  const out = { ...c };
  for (const k of ["recoverable_oil", "recoverable_gas", "recoverable_oe"]) if (isNumber(c[k])) out[k] = c[k] * volume;
  if (isNumber(c.capex_mnok)) out.capex_mnok = c.capex_mnok * capex;
  if (c.profile) out.profile = c.profile.map((p) => ({ ...p, ...Object.fromEntries(["oil", "gas", "ngl", "condensate", "water", "oe"].filter((k) => isNumber(p[k])).map((k) => [k, p[k] * volume])) }));
  return out;
}

/** One case as a row like those of the fields, with its yearly values. Works for own cases and for modelled discoveries. */
export function measures(c, { product, basis, threshold }) {
  const p = [...(c.profile ?? [])].filter((r) => r.oe > 0).sort((a, b) => a.year - b.year), peak = Math.max(0, ...p.map((r) => r.oe)), start = p.find((r) => r.oe >= threshold * peak)?.year ?? null, sum = (k) => (p.some((r) => isNumber(r[k])) ? p.reduce((s, r) => s + (r[k] ?? 0), 0) : null);
  const m = { ...c, profile: undefined, fldName: c.key ?? "MINE::" + c.name, label: c.label ?? c.name, country: c.country ?? "My data", kind: c.kind ?? "mine" };
  for (const k of ["oil", "gas"]) m[`recoverable_${k}`] = c[`recoverable_${k}`] ?? (c.recoverable_oe ? null : sum(k));
  m.recoverable_oe = c.recoverable_oe ?? total(m.recoverable_oil, m.recoverable_gas) ?? sum("oe");
  m.inplace_oe = c.inplace_oe ?? total(c.inplace_oil, c.inplace_gas);
  for (const k of ["oil", "gas", "oe"]) { m[`rf_${k}_raw`] = ratio(m[`recoverable_${k}`], m[`inplace_${k}`]); m[`rf_${k}`] = m[`rf_${k}_raw`] <= 1 ? m[`rf_${k}_raw`] : null; m[`cum_${k}`] = sum(k); }
  const last = p.at(-1)?.year, top = p.find((r) => r.oe === peak);
  Object.assign(m, { first_year: c.first_year ?? p[0]?.year ?? null, start_year: start, years_on_production: last ? last - start + 1 : null, peak_year: top?.year, years_to_peak: top ? top.year - start + 1 : null, peak_offtake_pct: top ? 100 * ratio(peak, m.recoverable_oe) : null,
    producers_active: c.producers_drilled, injectors_active: c.injectors_drilled, reserves_per_producer: ratio(m.recoverable_oe, c.producers_drilled), inplace_per_producer: ratio(m.inplace_oe, c.producers_drilled), injector_producer_ratio: ratio(c.injectors_drilled, c.producers_drilled),
    cum_water_cut: isNumber(sum("water")) ? ratio(sum("water"), sum("water") + (sum("oil") ?? 0)) : null, pt_confidence: isNumber(c.pressure_bar) ? "stated" : undefined });
  const on = p.filter((r) => r.year >= start), at = (r) => ({ fldName: m.fldName, year: r.year, years_on: r.year - start + 1 });
  const value = (r) => (basis === "absolute" ? r[product] : basis === "per_well" ? ratio(r[product], r.wells ?? c.producers_drilled) : 100 * ratio(r[product], m[`${basis === "pct_inplace" ? "inplace" : "recoverable"}_${product}`]));
  return { row: m, profile: on.map((r) => ({ ...at(r), value: value(r) })).filter((r) => r.value > 0),
    ratios: on.map((r) => ({ ...at(r), gor: isNumber(r.oil) && isNumber(r.gas) ? ratio(1000 * r.gas, r.oil) : null, water_cut: isNumber(r.water) ? ratio(r.water, r.water + (r.oil ?? 0)) : null, gas_share: ratio(r.gas, r.oe), cgr: ratio(r.condensate, r.gas) })) };
}

// ---------------------------------------------------------------- the panel

export function minePanel(changed) {
  const summary = el("summary"), list = el("div"), problem = el("p", { class: "note error", role: "alert", hidden: true }), body = el("div"), node = el("details", { class: "assume mine" }, summary, body);
  let units = "sm3", form = null;
  const say = (text) => { problem.textContent = text ?? ""; problem.hidden = !text; };
  const done = () => { store(); say(); show(); changed(); };
  const attempt = async (work) => { try { add(await work()); done(); return true; } catch (e) { say(e.message); return false; } };
  const show = () => {
    const n = state.mine.length;
    summary.textContent = n ? `My data: ${state.mine.map((c) => c.name).slice(0, 4).join(", ")}${n > 4 ? ` and ${n - 4} more` : ""}` : "Add my own data";
    list.replaceChildren(n ? el("ul", { class: "cases" }, state.mine.map((c) => { const { row } = measures(c, { product: "oe", basis: "absolute", threshold: .05 }); return el("li", {}, el("b", {}, c.name), el("span", { class: "quiet" }, [isNumber(row.recoverable_oe) ? `${smart(row.recoverable_oe)} million Sm³ o.e.` : null, c.profile?.length ? `profile ${c.profile[0].year} to ${c.profile.at(-1).year}` : "no profile"].filter(Boolean).join(", ")),
      el("button", { type: "button", class: "plain", onclick: () => edit(c) }, "Edit"), el("button", { type: "button", class: "plain", "aria-label": `Remove ${c.name}`, onclick: () => { state.mine = state.mine.filter((m) => m !== c); done(); } }, "Remove")); })) : "");
  };
  const place = el("div");
  const edit = (c) => {
    const draft = c ? { ...c } : { name: "", hc_type: "OIL" }, put = (k) => (v) => { draft[k] = v; };
    const text = (k, label) => el("label", {}, label, el("input", { value: draft[k] ?? "", oninput: (e) => { draft[k] = e.target.value; } }));
    form = el("form", { class: "case", onsubmit: (e) => {
      e.preventDefault();
      const name = String(draft.name ?? "").trim();
      if (!name) return say("Give the case a name.");
      if (state.mine.some((m) => m !== c && m.name.toLowerCase() === name.toLowerCase())) return say("Another case has this name.");
      draft.name = name; draft.area = String(draft.area ?? "").trim().toUpperCase() || null;
      if (c) state.mine[state.mine.indexOf(c)] = draft; else state.mine.push(draft);
      place.replaceChildren(); done();
    } }, el("div", { class: "controls" }, text("name", "Name"), select("Phase", PHASES, draft.hc_type ?? "OIL", put("hc_type")), text("area", "Area"),
      COLUMNS.filter(([k]) => !["name", "hc_type", "area", "drainage_strategy", "recoverable_oe", "inplace_oe"].includes(k)).map(([k, label]) => numberInput(label + (VOLUMES.oil.includes(k) ? ", million Sm³" : VOLUMES.gas.includes(k) ? ", billion Sm³" : ""), draft[k], put(k), { min: 0 }))),
    el("div", { class: "row" }, el("button", { type: "submit", class: "act" }, c ? "Save changes" : "Add case"), el("button", { type: "button", class: "plain", onclick: () => place.replaceChildren() }, "Cancel")));
    place.replaceChildren(form);
    form.querySelector("input").focus();
  };
  const paste = () => {
    const area = el("textarea", { rows: 6, "aria-label": "Table with headings", placeholder: "Copy cells in Excel, headings included, and paste them here" });
    place.replaceChildren(area, el("div", { class: "row" }, el("button", { type: "button", class: "act", onclick: async () => { if (await attempt(() => cases(grid(area.value), "Pasted case", units))) place.replaceChildren(); } }, "Add these rows"), el("button", { type: "button", class: "plain", onclick: () => place.replaceChildren() }, "Cancel")));
    area.focus();
  };
  const input = el("input", { type: "file", accept: ".csv,.txt,.xlsx", multiple: true, "aria-label": "Choose files", onchange: async () => {
    for (const f of [...input.files]) if (!await attempt(async () => cases(/\.xlsx$/i.test(f.name) ? await sheet(await f.arrayBuffer()) : grid(await f.text()), f.name.replace(/\.\w+$/, ""), units))) break;
    input.value = "";
  } });
  const table = "Name,Phase,Area,Discovery year,Recoverable oil (million Sm3),Recoverable gas (billion Sm3),Oil in place (million Sm3),Gas in place (billion Sm3),Producers,Injectors,Investment (million NOK),Reservoir depth (m),Pressure (bar),Temperature (C)\nBase case,Oil,North Sea,2024,8,1.2,20,3,4,1,9000,2800,290,102\nHigh case,Oil,North Sea,2024,11,1.7,26,4,5,2,10500,2800,290,102\n";
  const profile = "Name,Year,Oil (million Sm3),Gas (billion Sm3),Water (million Sm3),Wells\nBase case,2030,0.8,0.1,0,2\nBase case,2031,1.7,0.25,0.1,4\nBase case,2032,1.6,0.24,0.4,4\nBase case,2033,1.2,0.18,0.7,4\nBase case,2034,0.9,0.14,0.9,4\n";
  body.append(el("p", { class: "quiet" }, "Your data stays in this browser. It is never sent to the server. It is drawn as diamonds and solid named lines, and never counts in a median or percentile."), list,
    el("div", { class: "row" }, el("button", { type: "button", class: "act off", onclick: () => edit(null) }, "Type in a case"), el("button", { type: "button", class: "act off", onclick: paste }, "Paste from Excel"), el("span", { class: "act off file" }, "Open a file", input)),
    el("div", { class: "row" }, select("Volumes in the file or paste", [["sm3", "Million Sm³ oil, billion Sm³ gas"], ["bbl", "Million bbl oil, billion ft³ gas"]], units, (v) => { units = v; }), check("Remember my data in this browser", !!state.mineKept, (v) => { state.mineKept = v; store(); })),
    el("div", { class: "row" }, el("button", { type: "button", class: "plain", onclick: () => save("volumes_template.csv", table) }, "Volumes template"), el("button", { type: "button", class: "plain", onclick: () => save("profiles_template.csv", profile) }, "Profiles template")), problem, place);
  show();
  return node;
}
