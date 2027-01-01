/** Which fields resemble this one, trait by trait, and what they achieved. */
import { state, el, api, fmt, pct, smart, title, isNumber, into, warnings, how, select, saveCsv, note } from "./util.js";
import { START } from "./benchmark.js";
import { go } from "./app.js";

const d3 = window.d3;
const TRAITS = [["size", "Size", (r) => smart(r.recoverable_oe)], ["fluid", "Phase", (r) => (r.hc_type ? title(r.hc_type).replace(/\/(\p{L})/gu, (_, c) => "/" + c.toLowerCase()) : null)], ["geology", "Reservoir", (r) => r.formations_text || r.groups_text || null], ["depth", "Depth", (r) => (isNumber(r.depth_mid_m) ? fmt(r.depth_mid_m) + " m" : null)],
  ["drainage", "Drainage", (r) => (r.drainage_strategy === "Not stated" ? null : r.drainage_strategy)], ["water", "Water depth", (r) => (isNumber(r.water_depth_m) ? fmt(r.water_depth_m) + " m" : null)], ["development", "Concept", (r) => r.concept_text], ["distance", "Distance", (r) => (isNumber(r.km) ? fmt(r.km) + " km" : null)]];
export const OUTCOMES = [["rf_oil", "Oil recovery factor", pct], ["rf_gas", "Gas recovery factor", pct], ["peak_offtake_pct", "Peak offtake, % of recoverable a year", (v) => fmt(v, 1)], ["years_to_peak", "Years to peak", (v) => fmt(v)], ["producers_drilled", "Producers drilled", (v) => fmt(v)], ["reserves_per_producer", "Recoverable per producer, million Sm³ o.e.", smart], ["injector_producer_ratio", "Injectors per producer", smart], ["cum_water_cut", "Lifetime water cut", pct]];
const choice = { weights: {}, count: 10 };

/** Median and range over the closest fields, for each outcome with at least three values. */
export const outcomes = (target, fields) => OUTCOMES.map(([key, name, show]) => { const v = fields.map((r) => r[key]).filter(isNumber).sort((a, b) => a - b); return v.length < 3 ? null : { key, name, show, mine: target[key], median: d3.median(v), low: v[0], high: v.at(-1), n: v.length, values: v }; }).filter(Boolean);

export function usePeers(name, fields) {
  state.bm = { ...(state.bm ?? START()), countries: ["NCS"], filters: { include_missing: true, fields: ["NCS::" + name, ...fields.map((r) => "NCS::" + r.name)] }, like: name, likeName: null };
  scrollTo(0, 0);
  go({ space: "benchmark", subject: null });
}

export function analogues(d) {
  const holder = el("div"), LEVELS = [[0, "Ignore"], [1, "Low"], [2, "Medium"], [3, "High"]];
  let settings = null;
  const load = () => into(holder, () => api("analogues", { name: d.name, weights: choice.weights }), (r) => {
    settings ||= el("div", { class: "controls" }, TRAITS.map(([k, name]) => select(`${name} matters`, LEVELS, r.weights[k], (v) => { choice.weights[k] = v; load(); })), select("How many", [5, 10, 15, 20], choice.count, (v) => { choice.count = v; load(); }));
    const top = r.fields.slice(0, choice.count), t = r.target;
    if (!top.length) return [settings, note("Too little is published about this field to compare it. Give more traits weight, or choose another field.")];
    const cell = (row, [k, , show]) => { const s = row.scores[k], text = show(row); return el("td", { class: "trait", title: text ?? "", style: isNumber(s) ? `--m:${Math.round(8 + 62 * s)}%` : null }, text ?? "—"); };
    const grid = el("div", { class: "scroll matrix", tabIndex: 0, role: "region", "aria-label": "Closest fields" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Field", "Match", ...TRAITS.map(([, n]) => n)].map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, el("tr", { class: "on" }, el("th", { scope: "row" }, title(d.name)), el("td", {}, ""), TRAITS.map(([k, , show]) => el("td", {}, k === "distance" ? "" : show(t) ?? "—"))),
        top.map((f) => el("tr", {}, el("th", { scope: "row" }, el("button", { type: "button", class: "name", onclick: () => { scrollTo(0, 0); go({ field: f.name }); } }, title(f.name))), el("td", {}, pct(f.match)), TRAITS.map((x) => cell(f, x)))))));
    const names = top.slice(0, 3).map((f) => title(f.name));
    return [warnings(r.warnings), el("p", { class: "lead" }, `${names.slice(0, -1).join(", ")}${names.length > 1 ? " and " : ""}${names.at(-1)} resemble ${title(d.name)} most, out of ${r.compared} Norwegian fields.`), settings,
      r.missing.length ? note(`Not compared, because nothing is published for ${title(d.name)}: ${r.missing.map((k) => TRAITS.find(([x]) => x === k)[1].toLowerCase()).join(", ")}.`) : null,
      el("section", { class: "table" }, el("header", {}, el("h3", {}, "Closest fields"), el("button", { type: "button", class: "plain", onclick: () => saveCsv(`${d.name}_analogues`, r.fields.map(({ scores, ...f }) => ({ ...f, ...Object.fromEntries(Object.entries(scores).map(([k, v]) => ["score_" + k, v])) }))) }, "Download CSV")), el("p", { class: "quiet" }, "The stronger the colour, the closer the match on that trait."), grid),
      el("div", { class: "row" }, el("button", { type: "button", class: "act", onclick: () => usePeers(d.name, top) }, `Benchmark against these ${top.length}`)),
      el("h2", {}, "What they achieved"), outcomeTable(d.name, outcomes(t, top)),
      how("Each trait scores from 0 to 1. The match is their weighted average. A trait another field lacks counts as no match, and fields with less than half of the weight compared are left out.",
        "Size: 1 at the same recoverable volume, 0 at ten times more or less. Phase: share of oil, gas and condensate in common. Depth reaches 0 at 1,500 m difference, water depth at 250 m, distance at 200 km.",
        "Reservoir: 1 for a shared formation, 0.7 for a shared group, 0.4 for the same age and lithology. Drainage and concept: the share of injected fluids or facility types that both fields have, so WAG scores 0.67 against water and gas injection.",
        "Reservoir, depth, drainage and concept are read from SODIR's descriptions by fixed rules. Check them before relying on a match.", "A difference in outcome is a question to ask, not proof that a field can do better.")];
  }, { keep: true });
  load();
  return holder;
}

export function outcomeTable(name, rows, compact = false) {
  if (!rows.length) return note("Too few of these fields have published results to compare.");
  return el("div", { class: "outcomes" + (compact ? " compact" : "") }, rows.map((o) => {
    const all = [o.low, o.high, o.mine].filter(isNumber), sx = d3.scaleLinear([Math.min(...all), Math.max(...all) === Math.min(...all) ? Math.min(...all) + 1 : Math.max(...all)], [4, 196]), svg = d3.create("svg").attr("viewBox", "0 0 200 18").attr("role", "img").attr("aria-label", `Range ${o.show(o.low)} to ${o.show(o.high)}`);
    svg.append("line").attr("x1", sx(o.low)).attr("x2", sx(o.high)).attr("y1", 9).attr("y2", 9).style("stroke", "var(--line)").attr("stroke-width", 3);
    svg.selectAll("circle").data(o.values).join("circle").attr("cx", sx).attr("cy", 9).attr("r", 2.6).style("fill", "var(--s1)").attr("opacity", .75);
    svg.append("line").attr("x1", sx(o.median)).attr("x2", sx(o.median)).attr("y1", 2).attr("y2", 16).style("stroke", "var(--ink)").attr("stroke-width", 2);
    if (isNumber(o.mine)) svg.append("circle").attr("cx", sx(o.mine)).attr("cy", 9).attr("r", 5.5).style("fill", "var(--focus)");
    return el("div", {}, el("span", {}, o.name), el("b", {}, o.show(o.mine)), svg.node(), el("em", {}, `median ${o.show(o.median)}`, el("small", {}, ` of ${o.n}`)));
  }));
}
