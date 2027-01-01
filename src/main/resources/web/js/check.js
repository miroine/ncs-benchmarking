/** Two views on how far an estimate can be trusted: one case against its closest analogues, and how SODIR's estimates have moved over the years. */
import { state, el, api, fmt, pct, smart, title, fieldLabel, isNumber, into, note, warnings, how, table, select, priceControls, priceWord, priceNote, prices, kpis } from "./util.js";
import { lines, scatter, spread, strips, categories, gaps, FOCUS, INK, SERIES } from "./charts.js";

const d3 = window.d3, BOE = 6.28981;
const one = (v) => fmt(v, 1), list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// ---------------------------------------------------------------- closest analogues, worked out in the browser

const parts = (t) => String(t ?? "").toUpperCase().split("/").filter((p) => p && p !== "UNKNOWN");
const near = (a, b, span) => (isNumber(a) ? (isNumber(b) ? Math.max(0, 1 - Math.abs(a - b) / span) : 0) : null);
/** Each trait gives 0 to 1, or null when the case itself does not state it. */
const TRAITS = [
  ["size", 3, (c, f) => { const k = c.recoverable_oe > 0 ? "recoverable_oe" : "inplace_oe"; return c[k] > 0 ? (f[k] > 0 ? Math.max(0, 1 - Math.abs(Math.log10(c[k] / f[k]))) : 0) : null; }],
  ["phase", 3, (c, f) => { const a = parts(c.hc_type), b = parts(f.hc_type), all = new Set([...a, ...b]); return a.length ? (all.size ? a.filter((x) => b.includes(x)).length / all.size : 0) : null; }],
  ["reservoir depth", 2, (c, f) => near(c.depth_mid_m, f.depth_mid_m, 1500)],
  ["area", 1, (c, f) => (c.area ? Number(String(c.area).toUpperCase() === String(f.area).toUpperCase()) : null)],
  ["drainage", 1, (c, f) => (c.drainage_strategy && c.drainage_strategy !== "Not stated" ? Number(c.drainage_strategy.toLowerCase() === String(f.drainage_strategy).toLowerCase()) : null)]];

export function closest(c, fields, count) {
  const used = TRAITS.filter(([, , score]) => score(c, {}) !== null), total = d3.sum(used, ([, w]) => w);
  return { used: used.map(([n]) => n), rows: total ? fields.map((f) => ({ ...f, match: d3.sum(used, ([, w, score]) => w * score(c, f)) / total })).sort((a, b) => b.match - a.match).slice(0, count) : [] };
}

/** key, name, unit, format, and which end is the hopeful one: 1 high, -1 low, 0 neither. */
const MEASURES = [
  { key: "rf_oil", name: "Oil recovery factor", unit: "of oil in place", format: (v) => pct(v), hopeful: 1, needs: "oil in place and recoverable oil" }, { key: "rf_gas", name: "Gas recovery factor", unit: "of gas in place", format: (v) => pct(v), hopeful: 1, needs: "gas in place and recoverable gas" },
  { key: "reserves_per_producer", name: "Recoverable per producer", unit: "million Sm³ o.e.", log: true, hopeful: 1, needs: "a producer count" }, { key: "injector_producer_ratio", name: "Injectors per producer", unit: "drilled wells", hopeful: 0, needs: "an injector count" },
  { key: "peak_offtake_pct", name: "Peak-year production", unit: "% of recoverable", format: one, hopeful: 1, needs: "a yearly profile" }, { key: "years_to_peak", name: "Time to peak", unit: "years from start", format: (v) => fmt(v, Number.isInteger(v) ? 0 : 1), hopeful: -1, needs: "a yearly profile" },
  { key: "capex_boe", name: "Investment per recoverable boe", unit: "NOK", money: true, log: true, format: (v) => fmt(v), hopeful: -1, needs: "an investment" }, { key: "capex_well", name: "Investment per development well", unit: "million NOK", money: true, log: true, format: (v) => fmt(v), hopeful: -1, needs: "an investment and wells" },
  { key: "to_plan", name: "Discovery to approved plan", unit: "years", format: (v) => fmt(v, Number.isInteger(v) ? 0 : 1), hopeful: -1, needs: "a discovery year and a plan approval year" }, { key: "to_first", name: "Approved plan to production", unit: "years", format: (v) => fmt(v, Number.isInteger(v) ? 0 : 1), hopeful: -1, needs: "a plan approval year and a first production year" }];
const gap = (a, b) => (isNumber(a) && isNumber(b) && b >= a ? b - a : null);

function judge(value, values, hopeful) {
  if (!isNumber(value)) return ["Not given", ""];
  if (values.length < 5) return ["Too few analogues", ""];
  const low = d3.quantile(values, .1), high = d3.quantile(values, .9), side = value < low ? -1 : value > high ? 1 : 0;
  if (!side) return ["In line", "ok"];
  const beyond = value < d3.min(values) || value > d3.max(values);
  return [`${!hopeful ? (side > 0 ? "High" : "Low") : side === hopeful ? "Optimistic" : "Cautious"}${beyond ? ", outside all of them" : ""}`, side === hopeful ? "warn" : "seen"];
}

const own = { at: null, count: 15 };

/** rows: what is in focus first, then own cases. Nothing about an own case leaves the browser; only the peer group's costs are asked for. */
export function realityCheck({ rows, peers, name, costs, addOwn, redraw, build }) {
  if (!rows.length) return [el("div", { class: "controls" }, build), note("The field in focus is not in this group, so there is nothing to check yet. Add your own case, or widen the group."), el("button", { type: "button", class: "act off", onclick: addOwn }, "Add my own case")];
  const c = rows.find((r) => r.fldName === own.at) ?? rows[0], holder = el("div");
  const put = (k) => (v) => { own[k] = v; redraw(); };
  const draw = (spend) => {
    const measures = MEASURES.map((m) => (m.money ? { ...m, unit: `${m.unit}, ${priceWord()}` } : m)), money = (r, total) => ({ ...r, to_plan: gap(r.discovery_year, r.pdo_year), to_first: gap(r.pdo_year, r.first_year ?? r.first_reported_year), capex_boe: total > 0 && r.recoverable_oe > 0 ? total / (r.recoverable_oe * BOE) : null, capex_well: total > 0 && r.producers_drilled > 0 ? total / (r.producers_drilled + (r.injectors_drilled ?? 0)) : total > 0 && r.modelled_wells > 0 ? total / r.modelled_wells : null }), open = c.kind === "discovery";
    const mine = money(c, c.kind ? c.capex_mnok : spend.get(c.fldName)), field = peers.filter((p) => p.country === "NCS" && p.fldName !== c.fldName).map((p) => money(p, spend.get(p.fldName)));
    const like = closest(c, field, own.count);
    if (like.rows.length < 5) return note("Too little is known about this case, or the peer group is too small, to find analogues. Give at least a volume and a phase.");
    const found = measures.map((m) => { const values = like.rows.map((r) => r[m.key]).filter((v) => isNumber(v) && (!m.log || v > 0)); return { ...m, values, mine: mine[m.key], q: [.1, .5, .9].map((q) => d3.quantile(values, q)), verdict: judge(mine[m.key], values, m.hopeful) }; });
    const judged = found.filter((f) => f.verdict[1]), hopeful = judged.filter((f) => f.verdict[1] === "warn"), other = judged.filter((f) => f.verdict[1] === "seen"), missing = [...new Set(found.filter((f) => !isNumber(f.mine)).map((f) => f.needs))], lower = (f) => f.name.toLowerCase();
    const lead = !judged.length ? "This case has no input that can be checked yet." : `${judged.length - hopeful.length - other.length} of ${judged.length} inputs for ${name(c)} are in line with its ${like.rows.length} closest analogues.${hopeful.length ? ` More hopeful than nine in ten of them: ${list(hopeful.map(lower))}.` : ""}${other.length ? ` Unusual, but not on the hopeful side: ${list(other.map(lower))}.` : ""}`;
    const show = (f, v) => (isNumber(v) ? (f.format ?? smart)(v) : "—"), at = (k) => found.find((f) => f.key === k).q;
    // The same case with the analogues' own ratios in place of the reader's.
    const implied = [["Recoverable oil, million Sm³", c.recoverable_oil, isNumber(c.inplace_oil) ? at("rf_oil").map((q) => q * c.inplace_oil) : null], ["Recoverable gas, billion Sm³", c.recoverable_gas, isNumber(c.inplace_gas) ? at("rf_gas").map((q) => q * c.inplace_gas) : null],
      ["Producers needed", c.producers_drilled, c.recoverable_oe > 0 ? at("reserves_per_producer").map((q) => Math.max(1, Math.ceil(c.recoverable_oe / q))) : null], ["Investment, billion NOK", isNumber(mine.capex_boe) ? mine.capex_boe * c.recoverable_oe * BOE / 1000 : null, c.recoverable_oe > 0 ? at("capex_boe").map((q) => q * c.recoverable_oe * BOE / 1000) : null]]
      .filter(([, , q]) => q?.every(isNumber)).map(([what, yours, q]) => { const s = [...q].sort((a, b) => a - b); return { what, yours: isNumber(yours) ? yours : null, p90: s[0], p50: s[1], p10: s[2] }; });
    return [el("p", { class: "lead" }, lead), c.source ? el("p", {}, `The profile and wells of ${name(c)} are made from similar fields, so expect them to sit close to its analogues here. That agreement is not proof that they are right.`) : open ? el("p", {}, `SODIR publishes only a volume, a phase and a place for ${name(c)}. Its yearly profile and investment are this app's model, so this checks the model as much as the discovery.`) : null,
      el("section", { class: "panel" }, el("h3", {}, `${name(c)} against its ${like.rows.length} closest analogues`), el("p", { class: "quiet" }, "Each dot is a field. The shaded part holds the middle eight in ten, the tick is the median, and the large marker is this case."), strips(like.rows, mine, measures, name, .1)),
      table("Verdict by input", found.filter((f) => f.values.length || isNumber(f.mine)).map((f) => ({ input: f.name, verdict: f.verdict[0], yours: show(f, f.mine), p90: show(f, f.q[0]), p50: show(f, f.q[1]), p10: show(f, f.q[2]), unit: f.unit, analogues: f.values.length })), { cells: { verdict: (r) => { const k = found.find((f) => f.name === r.input).verdict[1]; return el("span", { class: "verdict " + k }, r.verdict); } } }),
      implied.length ? table("What the analogues' ratios would give this case", implied, { cells: Object.fromEntries(["yours", "p90", "p50", "p10"].map((k) => [k, (r) => (r.what.startsWith("Producers") ? fmt(r[k]) : smart(r[k]))])) }) : null,
      missing.length && c.kind === "mine" ? el("p", { class: "quiet" }, `To check more, add ${list(missing)} under My data.`) : null,
      table("The analogues used", like.rows, { columns: ["fldName", "match", "hc_type", "area", "recoverable_oe", "depth_mid_m", "drainage_strategy", "rf_oil", "rf_gas", "reserves_per_producer", "peak_offtake_pct", "years_to_peak", "capex_boe"], percent: ["match", "rf_oil", "rf_gas"], cells: { fldName: name } }),
      how(`Analogues are Norwegian fields in the current peer group, ranked on ${list(like.used)}, as far as the case states them. Size and phase weigh 3, depth 2, area and drainage 1. A field that lacks a trait gets nothing for it. Change the peer filters to steer the choice.`,
        "In line means between the analogues' P90 and P10, so eight in ten fall there. Optimistic means a better result than nine in ten have reached. That is a question to answer, not proof that the input is wrong.",
        `Field investment is SODIR's yearly figures ${prices.mode === "none" ? "as reported, without inflation" : `raised to ${priceWord()}`}. Your own investment is used as you typed it, so give it at the same price level. To compare with tiebacks only, choose them under Analogues from.`, priceNote,
        "The last table uses each analogue ratio on your own volumes in place or recoverable. P90 is the low number and P10 the high one.",
        "All of this is worked out in your browser. Your own cases are not sent to the server.")];
  };
  into(holder, costs, draw);
  return [el("div", { class: "controls" }, select("Case to check", rows.map((r) => [r.fldName, name(r)]), c.fldName, put("at")), build, select("Analogues", [[10, "10 closest"], [15, "15 closest"], [25, "25 closest"]], own.count, put("count")), priceControls(redraw)),
    rows.some((r) => r.kind === "mine") ? null : el("p", {}, `This checks ${name(rows[0])}. You can also check a case of your own. `, el("button", { type: "button", class: "act off", onclick: addOwn }, "Add my own case")), holder];
}

/** Total investment per field at the chosen price level, from the yearly figures. */
export const totals = (annual) => { const out = new Map(); for (const r of annual) if (isNumber(r.investment_million)) out.set(r.fldName, (out.get(r.fldName) ?? 0) + r.investment_million); return out; };

// ---------------------------------------------------------------- how estimates have moved

const past = { since: true, peers: false };

export function history({ peers, focusKey, pick }) {
  const holder = el("div");
  const run = () => into(holder, () => api("revisions", {}), (d) => {
    const all = d.fields.map((f) => ({ ...f, fldName: "NCS::" + f.name, first: f.oe[0], latest: f.oe.at(-1), first_year: f.years[0], index: f.years.map((y, i) => [y - f.years[0], f.oe[i] / f.oe[0]]) })), inside = new Set(peers.map((p) => p.fldName)), begin = d3.min(all, (f) => f.first_year);
    const rows = all.filter((f) => (!past.since || f.since_approval) && (!past.peers || inside.has(f.fldName)) && f.years.length > 1), key = focusKey(), me = rows.find((f) => f.fldName === key);
    const by = d3.rollup(rows.flatMap((f) => f.index), (v) => v.map((p) => p[1]).sort(d3.ascending), (p) => p[0]), spreadAt = (t) => { const v = by.get(t); return v?.length >= 8 ? { t, n: v.length, p90: d3.quantile(v, .1), p50: d3.quantile(v, .5), p10: d3.quantile(v, .9), below: v.filter((x) => x < .995).length / v.length } : null; };
    const env = d3.range(0, 30).map(spreadAt).filter(Boolean), at = env.filter((e) => e.t <= 10).at(-1), five = env.find((e) => e.t === 5), change = (v) => (v >= 1 ? "+" : "−") + pct(Math.abs(v - 1)), name = (r) => fieldLabel(r.fldName), cat = categories(rows.map((r) => ({ ...r, hc_type: (r.hc_type ?? "UNKNOWN").toUpperCase() })), "hc_type"), typed = rows.map((r) => ({ ...r, hc_type: (r.hc_type ?? "UNKNOWN").toUpperCase(), change_pct: 100 * r.change }));
    const top = Math.min(4, Math.max(2, d3.quantile(rows.flatMap((f) => f.index.map((p) => p[1])).sort(d3.ascending), .985) ?? 2)), over = rows.filter((f) => f.index.some((p) => p[1] > top)).length;
    return [warnings(d.warnings), el("div", { class: "controls" }, select("Fields", [[true, "Since approval"], [false, "All fields"]], past.since, (v) => { past.since = v; run(); }), select("Which fields", [[false, "Whole Norwegian shelf"], [true, "Current peer group"]], past.peers, (v) => { past.peers = v; run(); })),
      at && at.t > 0 ? [el("p", { class: "lead" }, `After ${at.t} years the middle field's estimate stood at ${pct(at.p50)} of its first one. One field in ten was at ${pct(at.p90)} or less, and one in ten at ${pct(at.p10)} or more.`),
        kpis([[`Middle change after ${at.t} years`, change(at.p50)], ["Fields with a lower estimate by then", pct(at.below)], ["Low to high after 5 years", five ? `${pct(five.p90)} to ${pct(five.p10)}` : "—", "of the first estimate"], ["Fields", fmt(rows.length), `${at.n} with ${at.t} years`]])] : note("Too few fields have a history here. Choose all fields, or the whole shelf."),
      lines({ title: "Recoverable estimate against the first one", subtitle: `Shaded band: P90 to P10 where at least eight fields report. Select a line to focus that field.${over ? ` ${over} ${over === 1 ? "field goes" : "fields go"} above the scale.` : ""}`, height: 440, unify: false, onpick: pick, data: rows.flatMap((f) => f.years.map((y, i) => ({ field: f.name, year: y, years_since_first: y - f.first_year, recoverable_oe: f.oe[i], share_of_first: f.oe[i] / f.oe[0] }))),
        legend: [...(me ? [{ name: `${fieldLabel(key)} (in focus)`, color: FOCUS }] : []), { name: "One field", color: SERIES[0] }, { name: "Median", color: INK, shape: "dash" }], band: env.length > 1 ? env.map((e) => [e.t, e.p90, Math.min(e.p10, top)]) : null, x: { key: "years_since_first", label: past.since ? "Years since the first estimate" : `Years since the first estimate, ${begin} at the earliest`, say: (v) => `Year ${v}` }, y: { label: "Share of the first estimate", format: (v) => pct(v), domain: [0, top] },
        series: [...rows.map((f) => ({ name: "One field", label: name(f), key: f.fldName, color: f === me ? FOCUS : SERIES[0], faint: f !== me, width: f === me ? 3.2 : undefined, points: gaps(f.index.map(([t, v]) => [t, v > top ? null : v])), info: [`${smart(f.first)} in ${f.first_year}, ${smart(f.latest)} in ${f.years.at(-1)}, million Sm³ o.e.`] })).sort((a, b) => (a.key === key) - (b.key === key)), { name: "Median", color: INK, width: 2.6, dash: "7 4", points: env.map((e) => [e.t, e.p50]) }] }),
      el("div", { class: "grid" }, scatter({ title: "Do small fields move more?", subtitle: "Change so far against the first estimate", height: 400, rows: typed.filter((r) => r.change_pct <= 100 * (top - 1)), x: { key: "first", log: true, label: "First estimate, million Sm³ o.e." }, y: { key: "change_pct", label: "Change so far, %", format: (v) => fmt(v), say: (v) => `${fmt(v)}%` }, cat, name, focus: (r) => r.fldName === key, onpick: (r) => pick(r.fldName), refs: [{ name: "No change", points: [[1e-3, 0], [1e5, 0]] }], info: (r) => [`${r.first_year} to ${r.years.at(-1)}`] }),
        spread({ title: "Change so far by hydrocarbon phase", unit: "% of the first estimate", rows: typed.filter((r) => r.change_pct <= 100 * (top - 1)), value: "change_pct", cat, name, focus: (r) => r.fldName === key, format: (v) => fmt(v), onpick: (r) => pick(r.fldName) })),
      table("Estimates by field", rows.map((r) => ({ fldName: r.fldName, first_year: r.first_year, first: r.first, latest_year: r.years.at(-1), latest: r.latest, change: r.change, pdo_year: r.pdo_year, hc_type: r.hc_type, area: r.area })).sort((a, b) => b.change - a.change), { percent: ["change"], on: (r) => r.fldName === key }),
      how(`SODIR publishes one estimate a year from ${begin}. It has no estimate from before that, so the plan's own number is not shown.`, `"Close to approval" are fields that entered the accounts after ${begin}, or whose plan was approved the year before. Their first estimate is near the one in the plan.`,
        "The estimate is the total recoverable volume, produced volume included, as oil equivalent. It changes with new wells and data, with better recovery projects, and when a satellite is moved into or out of a field, so growth is not only a better guess of the same reservoir.",
        "P90 is the low case: nine in ten fields are above it. Fields with a long history weigh as much as young ones, and later years rest on fewer fields.", "The low volume in the Tieback assumptions is set from this. A discovery is less certain than an approved field.")];
  }, { keep: true });
  run();
  return holder;
}
