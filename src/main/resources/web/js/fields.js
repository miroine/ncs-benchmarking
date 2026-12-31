import { state, el, api, fmt, pct, smart, title, isNumber, into, note, warnings, how, table, select, numberInput, check, segment, tabs, upload, csvButton, kpis, facts, tags, link, saveCsv } from "./util.js";
import { lines, gaps, bars, ranking, volumeBar, SERIES, FOCUS, INK, OTHER } from "./charts.js";
import { mapSection } from "./map.js";
import { analogues } from "./analogues.js";
import { brief } from "./brief.js";
import { go } from "./app.js";

const SECTIONS = [["overview", "Overview"], ["brief", "Brief"], ["analogues", "Analogues"], ["production", "Production"], ["wells", "Wells and reservoir"], ["reserves", "Reserves"], ["investments", "Investments"], ["economics", "Economics"], ["map", "Map"], ["data", "Data quality"]];
const UK = ["overview", "production", "wells", "map", "data"];
const range = (a, b, unit = "m") => (!isNumber(a) ? null : a === b || !isNumber(b) ? `${fmt(a)} ${unit}` : `${fmt(a)} to ${fmt(b)} ${unit}`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const time = (d) => +d.slice(0, 4) + (+d.slice(5) - 1) / 12, monthName = (v) => { const m = Math.round(v * 12); return `${MONTHS[m % 12]} ${Math.floor(m / 12)}`; };

let held = null;          // the last loaded field, so switching section needs no new request

export function fieldsView(main) {
  const id = `${state.db}|${state.field}|${state.files.pt?.name}`, uk = state.db === "UKCS";
  if (!SECTIONS.some(([s]) => s === state.section) || (uk && !UK.includes(state.section))) state.section = "overview";
  const body = el("div");
  main.replaceChildren(el("h1", {}, title(state.field)), tabs(SECTIONS.filter(([s]) => !uk || UK.includes(s)), state.section, (section) => go({ section })), body);
  const section = state.section;
  if (section === "map") return mapSection(body);
  into(body, async () => (held?.id === id ? held.data : (held = { id, data: await api("field", { db: state.db, name: state.field, ptUpload: state.files.pt }) }).data), (d) => [warnings(d.warnings), (uk ? ukSections : ncsSections)[section](d)]);
}

const products = (t, water = true) => kpis([["Oil", smart(t.oil), "million Sm³"], ["Gas", smart(t.gas), "billion Sm³"], ["NGL", smart(t.ngl), "million Sm³"], ["Condensate", smart(t.condensate), "million Sm³"], water ? ["Water", smart(t.water), "million Sm³"] : null].filter(Boolean));

function rateCharts(d, from, to) {
  const rows = d.rates.filter((r) => r.date >= from && r.date <= to);
  // Missing months stay as breaks rather than being joined up.
  const points = (key) => { const out = []; let before; for (const r of rows) { const t = time(r.date); if (before !== undefined && t - before > 1.5 / 12) out.push([before + 1 / 12, null]); out.push([t, r[key]]); before = t; } return out; };
  const x = { date: true, key: "month", say: monthName, format: (v) => (Number.isInteger(v) ? String(v) : ""), domain: [time(from), Math.max(time(to), time(from) + 1 / 12)] };
  // Monthly values are noisy, so a trailing 12-month average carries the trend. It needs all 12 months.
  const average = (key) => { const at = new Map(d.rates.map((r) => [Math.round(time(r.date) * 12), r[key]])); return rows.map((r) => { const n = Math.round(time(r.date) * 12), v = d3.range(n - 11, n + 1).map((q) => at.get(q)); return [time(r.date), v.every(isNumber) ? d3.mean(v) : null]; }); };
  const series = (list) => list.flatMap(([key, name, color, area]) => (area ? [{ name: `${name}, monthly`, color, area, width: 1, opacity: .5, points: points(key) }, { name: `${name}, 12-month average`, color, width: 2.6, points: average(key) }] : [{ name, color, points: points(key) }]));
  return el("div", { class: "grid" },
    lines({ title: "Liquid rates", subtitle: "Monthly volume divided by calendar days", x, y: { label: "Sm³ a day" }, data: rows, series: series([["oil", "Oil", SERIES[0], true], ["ngl", "NGL", SERIES[2]], ["condensate", "Condensate", SERIES[3]]].filter(([k]) => rows.some((r) => r[k] > 0))) }),
    lines({ title: d.db === "UKCS" ? "Gas sent to pipeline" : "Gas rate", subtitle: "Monthly volume divided by calendar days", x, y: { label: "Million Sm³ a day" }, data: rows, series: series([["gas", "Gas", SERIES[1], true]].filter(() => rows.some((r) => r.gas > 0))) }),
    lines({ title: "Water cut", subtitle: "Water ÷ (water + oil), monthly", x, y: { format: (v) => pct(v), domain: [0, 1] }, data: rows, series: series([["water_cut", "Water cut", SERIES[5]]]) }),
    lines({ title: "Water rate", subtitle: "Monthly volume divided by calendar days", x, y: { label: "Sm³ a day" }, data: rows, series: series([["water", "Water", SERIES[5], true]].filter(() => rows.some((r) => r.water > 0))) }));
}

/** Classic decline view: where the trend meets the axis is what the field would recover if nothing changed. */
function decline(d) {
  const holder = el("div"), choice = { log: false }, options = [["oil", "Oil", "million Sm³", "Sm³ a day", SERIES[0]], ["gas", "Gas", "billion Sm³", "Million Sm³ a day", SERIES[1]]].filter(([k]) => d.totals[k] > 0);
  if (!options.length || d.annual.length < 3) return null;
  choice.product = options.length > 1 && d.totals.gas > d.totals.oil ? "gas" : options[0][0];
  const draw = () => {
    const [k, name, unit, rate, color] = options.find(([o]) => o === choice.product), recoverable = d.master?.[`recoverable_${k}`], byYear = d3.group(d.monthly, (r) => r.year);
    let total = 0;
    const rows = [];
    for (const r of [...d.annual].sort((a, b) => a.year - b.year)) {
      if (!isNumber(r[k])) return holder.replaceChildren(note("A year without a reported volume makes the running total unreliable, so rate against cumulative is not drawn for this field."));
      const days = d3.sum(byYear.get(r.year) || [], (q) => new Date(Date.UTC(q.year, q.month, 0)).getUTCDate());
      total += r[k];
      if (days) rows.push({ year: r.year, cumulative: total, rate: r[k] / days * (k === "gas" ? 1e3 : 1e6) });
    }
    holder.replaceChildren(el("div", { class: "row" }, options.length > 1 ? segment("Product", options.map(([v, t]) => [v, t]), choice.product, (v) => { choice.product = v; draw(); }) : null, check("Logarithmic rate", choice.log, (v) => { choice.log = v; draw(); })),
      lines({ title: `${name} rate against cumulative production`, subtitle: "One point per year, average daily rate over the months reported. A straight trend extended to the axis suggests ultimate recovery.", height: 380, data: rows, unify: false,
        series: [{ name: `${name} rate`, color, area: !choice.log, points: rows.map((r) => [r.cumulative, r.rate]) }], x: { label: `Cumulative ${name.toLowerCase()}, ${unit}`, key: "cumulative", format: (v) => fmt(v, v < 10 && v % 1 ? 1 : 0), say: (v) => { const r = rows.find((q) => q.cumulative === v); return r ? `${r.year}, ${smart(v)} ${unit}` : smart(v); } },
        y: { label: rate, log: choice.log }, refs: isNumber(recoverable) && recoverable > 0 ? [{ x: recoverable, name: `Recoverable estimate ${smart(recoverable)}`, color: FOCUS }] : [] }));
  };
  draw();
  return holder;
}

const annualBars = (d) => bars({ totals: d.annual.some((r) => r.ngl > 0) ? null : "Total", title: "Annual production", subtitle: "Million Sm³ o.e. a year. The latest year can be incomplete. NGL is shown as liquid volume.", rows: d.annual, y: {}, keys: [{ key: "oil", name: "Oil", color: SERIES[0] }, { key: "gas", name: "Gas", color: SERIES[1] }, { key: "condensate", name: "Condensate", color: SERIES[3] }, { key: "ngl", name: "NGL", color: SERIES[2] }] });
const ratioCharts = (d) => [
  lines({ title: "GOR by year", subtitle: "Sm³ gas per Sm³ oil", x: { key: "year" }, data: d.ratios, series: [{ name: "GOR", color: SERIES[1], points: gaps(d.ratios.map((r) => [r.year, r.gor])) }] }),
  lines({ title: "Water cut by year", subtitle: "Water ÷ (water + oil)", x: { key: "year" }, y: { format: (v) => pct(v), domain: [0, 1] }, data: d.ratios, series: [{ name: "Water cut", color: SERIES[5], points: gaps(d.ratios.map((r) => [r.year, r.water_cut])) }] })];

const period = {};
function production(d, extra) {
  if (!d.rates.length) return note("No monthly production has been reported for this field.");
  const key = d.db + d.name, months = d.rates.map((r) => r.date), p = (period[key] ||= [months[0], months.at(-1)]), holder = el("div");
  const draw = () => holder.replaceChildren(rateCharts(d, ...p));
  const input = (i, label) => el("label", {}, label, el("input", { type: "month", value: p[i], min: months[0], max: months.at(-1), onchange: (e) => { const v = e.target.value; if (v && v >= months[0] && v <= months.at(-1)) { p[i] = v; if (p[0] > p[1]) p.reverse(); draw(); } } }));
  draw();
  return [el("div", { class: "controls" }, input(0, "From"), input(1, "To")), holder, decline(d), extra,
    table("Latest 12 months", d.rates.slice(-12).reverse(), { csv: d.monthly, percent: ["water_cut"] })];
}

const ncsSections = {
  overview(d) {
    const m = d.master || {}, f = d.fact || {}, primary = f.drainage_strategy || "Not stated", last = d.rates.at(-1), scenario = state.scenarios[d.name];
    const stated = [isNumber(f.producers_text) && `${f.producers_text} producers`, isNumber(f.injectors_text) && `${f.injectors_text} injectors`, isNumber(f.well_slots_text) && `${f.well_slots_text} well slots`].filter(Boolean).join(", ");
    return [last ? el("p", { class: "lead" }, `Produced to ${monthName(time(last.date))}`) : null, products(d.totals),
      annualBars(d),
      el("div", { class: "grid" },
        el("section", { class: "panel" }, el("h3", {}, "Field and development"), facts([["Status", [m.status, m.hc_type].filter(Boolean).join(", ")], ["Operator", m.operator], ["Area", [title(m.area), f.sub_area].filter(Boolean).join(", ")], ["Discovered", f.discovery_year], ["Development plan approved", f.pdo_year],
          ["First production", m.start_year ? [String(m.start_year), isNumber(f.production_start_text) && f.production_start_text !== m.start_year ? el("small", {}, ` (${f.production_start_text} in the text)`) : null] : null], ["Development type", f.development_type], ["Concept", tags(f.concept)], ["Water depth", range(f.water_depth_min_m, f.water_depth_max_m)], ["Gas export", f.gas_export_route], ["Oil and condensate export", f.liquids_export_route]])),
        el("section", { class: "panel" }, el("h3", {}, "Reservoir"), facts([["Drainage strategy", tags([primary, ...(f.mechanisms || []).filter((x) => x !== primary)], primary)], ["Producing formations", tags(f.formations)], ["Groups", tags(f.groups)], ["Age", (f.ages || []).join(", ") || null], ["Lithology", (f.lithology || []).join(", ") || null], ["Quality", f.reservoir_quality], ["Depth", range(f.depth_min_m, f.depth_max_m)],
          ["Thickness", range(f.reservoir_thickness_min_m, f.reservoir_thickness_max_m)], ["Reservoir footprint", range(f.reservoir_footprint_min_km2, f.reservoir_footprint_max_km2, "km²")], ["HPHT", f.hpht_status],
          ["Pressure and temperature", isNumber(m.pressure_bar) || isNumber(m.temperature_c) ? [`${fmt(m.pressure_bar)} bar, ${fmt(m.temperature_c)} °C`, el("br"), el("small", {}, `${title(m.pt_confidence)}. ${m.pt_source}`)] : null]])),
        el("section", { class: "panel" }, el("h3", {}, "Wells"), facts([["Producers", `${fmt(m.producers_drilled)} drilled, ${fmt(m.producers_active)} active`], ["Injectors", `${fmt(m.injectors_drilled)} drilled, ${fmt(m.injectors_active)} active`], ["Injectors per producer", smart(m.injector_producer_ratio)], ["Observation wells", fmt(m.observation_wells)], ["Subsea share", pct(m.subsea_share)], ["Multilateral share", pct(m.multilateral_share)], ["Stated in the text", stated || null]])),
        el("section", { class: "panel" }, el("h3", {}, "Volumes"), facts([["In place", [`${smart(m.inplace_oe)} million Sm³ o.e.`, el("br"), el("small", {}, `Oil ${smart(m.inplace_oil)} million Sm³, gas ${smart(m.inplace_gas)} billion Sm³`)]], ["Recoverable", `${smart(m.recoverable_oe)} million Sm³ o.e.`], ["Remaining", `${smart(m.remaining_oe)} million Sm³ o.e.`],
          ["Recovery factor", [`Oil ${pct(m.rf_oil)}, gas ${pct(m.rf_gas)}, o.e. ${pct(m.rf_oe)}`, isNumber(f.rf_expected_text) ? el("small", {}, ` (expected ${pct(f.rf_expected_text)} in the text)`) : null]], ["Recoverable per producer", `${smart(m.reserves_per_producer)} million Sm³ o.e.`], ["Peak offtake", `${fmt(m.peak_offtake_pct, 1)}% of recoverable a year`], ["Already produced", `${pct(m.produced_share_oe)} of recoverable`], ["Lifetime water cut", pct(m.cum_water_cut)]]))),
      el("div", { class: "row" }, el("button", { type: "button", class: "act", onclick: () => go({ space: "benchmark" }) }, "Compare with peers"), el("button", { type: "button", class: "act off", onclick: () => go({ section: "analogues" }) }, "Find analogues"), el("button", { type: "button", class: "act off", onclick: () => go({ section: "brief" }) }, "One-page brief"), d.factmaps ? el("span", { class: "quiet" }, link(d.factmaps, "Open in SODIR FactMaps")) : null),
      el("h2", {}, "SODIR description"), el("div", { class: "grid" }, Object.entries(d.sections).map(([h, t]) => el("article", { class: "panel" }, el("h3", {}, h), t ? t.split("\n").filter((p) => p.trim()).map((p) => el("p", {}, p)) : el("p", { class: "quiet" }, "Not available.")))),
      reservoir(d),
      el("h2", {}, "Payback and shutdown, scenario only"), scenario ? [kpis([["Pre-tax payback", scenario.payback_year ? String(scenario.payback_year) : "Not reached"], ["Last operating year", scenario.cessation_year ? String(scenario.cessation_year) : "Undetermined"], ["Forward NPV after tax", fmt(scenario.forward_valuation.after_tax_npv_mnok), "million NOK"]]), el("p", { class: "quiet" }, `Your last calculation, with history to ${scenario.cutoff}. It does not update by itself.`)] : el("p", {}, "No scenario has been calculated for this field."),
      el("button", { type: "button", class: "act off", onclick: () => go({ section: "economics" }) }, "Open economics"),
      how("Formations, depth, drainage strategy and concept are read from SODIR's descriptions by fixed rules. Check the text before using them in a decision.", "Active wells are those SODIR lists as producing, injecting or online.", "The mapped field boundary is not used as a reservoir footprint.")];
  },

  production: (d) => production(d, [annualBars(d), el("div", { class: "grid" }, lines({ title: "Producing wells, estimated", subtitle: "Producers completed and not yet plugged", x: { key: "year" }, y: { format: (v) => fmt(v) }, data: d.annual.map((r) => ({ year: r.year, producers: r.producers })), series: [{ name: "Producers", color: SERIES[4], area: true, points: d.annual.map((r) => [r.year, r.producers]) }] }), ratioCharts(d))]),

  wells(d) {
    const m = d.master || {}, w = d.wells, tops = el("div");
    if (!w.length) return note("No development wells are registered for this field.");
    const years = d3.rollups(w.filter((x) => isNumber(x.wlbCompletionYear)), (v) => ({ production: v.filter((x) => x.wlbPurpose === "PRODUCTION").length, injection: v.filter((x) => x.wlbPurpose?.startsWith("INJECTION")).length, other: v.filter((x) => x.wlbPurpose !== "PRODUCTION" && !x.wlbPurpose?.startsWith("INJECTION")).length }), (x) => x.wlbCompletionYear).map(([year, v]) => ({ year, ...v })).sort((a, b) => a.year - b.year);
    const purposes = [...new Set(w.map((x) => title(x.wlbPurpose || "Not stated")))].sort(), cross = d3.rollups(w, (v) => v, (x) => title(x.wlbStatus || "Not stated")).map(([status, v]) => ({ status, ...Object.fromEntries(purposes.map((p) => [p, v.filter((x) => title(x.wlbPurpose || "Not stated") === p).length])), total: v.length })).sort((a, b) => b.total - a.total);
    const load = () => into(tops, () => api("tops", { name: d.name }), (t) => {
      const show = (s, name) => [s.limited ? null : el("p", { class: "quiet" }, "No formation named in the text matched, so every unit is listed."), table(name, s.rows)];
      return [warnings(t.warnings), el("p", { class: "quiet" }, `Producing formations in the text: ${t.wanted.join(", ") || "none found"}. Depths are measured depth from the rig floor, not vertical depth or net pay.`), t.field.rows.length ? show(t.field, "Formation tops") :
        [note(`SODIR publishes no formation tops for this field's ${t.wells} development wells.`), t.discovery.rows.length ? [el("p", {}, `These come from the discovery well ${t.discovery_well} instead. They do not describe the whole field.`), show(t.discovery, "Discovery well tops")] : null]];
    });
    tops.append(el("button", { type: "button", class: "act off", onclick: load }, "Load formation tops"));
    return [kpis([["Producers drilled", fmt(m.producers_drilled)], ["Producers active", fmt(m.producers_active)], ["Injectors drilled", fmt(m.injectors_drilled)], ["Injectors active", fmt(m.injectors_active)], ["Recoverable per producer", smart(m.reserves_per_producer), "million Sm³ o.e."]]),
      bars({ title: "Development wells completed", subtitle: "Wells per year. Wells without a completion year are left out.", height: 300, rows: years, keys: [{ key: "production", name: "Production", color: SERIES[0] }, { key: "injection", name: "Injection", color: SERIES[1] }, { key: "other", name: "Observation and other", color: OTHER }] }),
      table("Status by purpose", cross), table("Wells", [...w].sort((a, b) => (b.wlbCompletionYear || 0) - (a.wlbCompletionYear || 0)), { limit: 40, columns: ["wlbWellboreName", "wlbPurpose", "wlbStatus", "wlbContent", "wlbCompletionYear", "wlbTotalDepth", "wlbFinalVerticalDepth", "wlbSubSea", "wlbMultilateral", "wlbProductionFacility"] }), el("h2", {}, "Formation tops"), tops];
  },

  reserves: (d) => [moved(d.revisions), el("div", { class: "grid" }, d.gauges.map(volumeBar)), lines({ title: "How the recoverable estimate has changed", subtitle: "SODIR annual resource accounts", x: { key: "year" }, y: { label: "Million Sm³ o.e. (gas in billion Sm³)" }, data: d.revisions, series: [["oe", "Oil equivalent", INK], ["oil", "Oil", SERIES[0]], ["gas", "Gas", SERIES[1]]].map(([k, name, color]) => ({ name, color, points: d.revisions.map((r) => [r.year, r[k]]) })) })],

  investments: (d) => [bars({ title: "Annual investment", subtitle: "Nominal million NOK. Not operating cost.", rows: d.investments, keys: [{ key: "nominal_mnok", name: "Investment", color: SERIES[0] }] }), table("Investment", d.investments), el("button", { type: "button", class: "act off", onclick: () => { if (state.bm) state.bm.tab = "cost"; go({ space: "benchmark" }); } }, "Compare cost with peers")],

  economics, analogues, brief,

  data: (d) => [ranking({ title: "How much of the picture is covered", subtitle: "Share of Norwegian fields with a value", rows: d.coverage, value: "share", name: (r) => NAMES[r.attribute] ?? r.attribute, color: () => SERIES[0], focus: () => false, format: (v) => pct(v), median: false }),
    el("h2", {}, `What was read from the text for ${title(d.name)}`), el("div", { class: "panel" }, facts(Object.entries(d.fact || {}).map(([k, v]) => [k.replaceAll("_", " "), v === null || v === undefined || (Array.isArray(v) && !v.length) ? "—" : Array.isArray(v) ? v.join(", ") : String(v)]))), el("p", { class: "quiet" }, "The source text is on the Overview tab.")],
};
const NAMES = { start_year: "Production start", recoverable_oe: "Recoverable volume", inplace_oe: "Volume in place", rf_oil: "Oil recovery factor", rf_gas: "Gas recovery factor", producers_drilled: "Producers", injectors_drilled: "Injectors", drainage_strategy: "Drainage strategy", formations: "Formations", groups: "Groups", ages: "Age", depth_mid_m: "Reservoir depth", water_depth_min_m: "Water depth",
  concept: "Concept", discovery_year: "Discovery year", pdo_year: "Plan approval year", producers_text: "Producers in text", pressure_bar: "Pressure", temperature_c: "Temperature" };

/** One sentence on how far the estimate has moved, with a way to compare it. */
function moved(list) {
  const rows = list.filter((r) => r.oe > 0), [a, z] = [rows[0], rows.at(-1)];
  if (rows.length < 2) return null;
  const change = z.oe / a.oe - 1;
  return el("p", { class: "lead" }, `The recoverable estimate has ${Math.abs(change) < .005 ? "not changed" : `${change > 0 ? "grown" : "fallen"} by ${pct(Math.abs(change))}`} since ${a.year}. `, el("button", { type: "button", class: "plain", onclick: () => { state.wantTab = "history"; go({ space: "benchmark" }); } }, "Compare with other fields"));
}

const ukSections = {
  overview: (d) => [el("p", { class: "lead" }, "UK field. Gas is gas sent to pipeline, and NGL is not reported separately."), products(d.totals), annualBars(d), el("section", { class: "panel" }, facts([["Hydrocarbon phase", d.identity.fldHcType], ["Status", d.identity.fldCurrentActivitySatus], ["Operator", d.identity.cmpLongName], ["Discovery well", d.identity.DISC_WELL], ["Depth in the source, m", [d.identity.DEPTH_M ?? "—", el("small", {}, " NSTA does not say this is reservoir depth")]]])),
    el("button", { type: "button", class: "act", onclick: () => go({ space: "benchmark" }) }, "Compare with peers"), note("Reserves, volumes in place, costs, formations and fluid properties are not published at field level for the UK, so those views are not offered.")],
  production: (d) => production(d, [annualBars(d), el("div", { class: "grid" }, ratioCharts(d)), table("Annual reporting check", d.annual, { columns: ["year", "oe", "reporting_months", "complete_reporting", "partial_boundary_year"] }), el("p", { class: "quiet" }, "Years with missing or duplicated months inside a field's life have no annual volume. An incomplete first or last year is kept and marked.")]),
  wells: (d) => [kpis([["Wellbores", fmt(d.wells.length)]]), table("Wellbores", d.wells), el("p", { class: "quiet" }, "Includes exploration wells and sidetracks. Constructed does not mean producing.")],
  data: (d) => [el("p", {}, "This field uses three public NSTA services."), el("ul", {}, Object.entries(d.sources).map(([k, v]) => el("li", {}, link(v, k)))), note("Field reserves, costs, formations, fluid data and a history of producing wells are not available from NSTA. They stay empty, and Norwegian tax rules are never applied to UK fields.")],
};

// ---------------------------------------------------------------- reservoir observations

const res = { tops: false, outline: false, uncertain: false, estimates: false };
function reservoir(d) {
  const holder = el("div"), set = (k) => (v) => { res[k] = v; run(); };
  const allowed = (rows) => rows.filter((r) => ["Source-backed", "User supplied"].includes(r.quality) || (res.uncertain && r.quality.startsWith("Provisional")) || (res.estimates && r.quality === "Estimate"));
  const body = () => ({ name: d.name, upload: state.files.reservoir, ptUpload: state.files.pt, tops: res.tops, outline: res.outline });
  const run = () => into(holder, () => api("reservoir", body()), (r) => {
    const seen = allowed(r.rows), hidden = r.rows.length - seen.length;
    return [warnings(r.warnings), table("Observations", seen, { columns: ["parameter", "value_min", "value_max", "unit", "reservoir", "quality", "dataset", "conditions", "well", "source_url"] }), hidden ? el("p", { class: "quiet" }, `${hidden} less certain observations are hidden. Use the options above to show them.`) : null,
      r.gaps.length ? el("p", {}, `No sourced value for: ${r.gaps.join(", ")}. That is a gap in this app's sources, not proof that the data does not exist.`) : null, table("Sources used", r.coverage)];
  }, { keep: true });
  run();
  return [el("h2", {}, "Reservoir and fluid observations"), el("p", {}, "Values from different sources stay side by side. They are never averaged or converted."),
    el("div", { class: "controls" }, check("Unverified values", res.uncertain, set("uncertain")), check("Depth-based estimates", res.estimates, set("estimates")), check("Formation intervals from wells", res.tops, set("tops")), check("Mapped field area", res.outline, set("outline"))),
    upload("reservoir", "Add your observations", ".csv,.xlsx", run),
    el("div", { class: "row" }, el("button", { type: "button", class: "plain", onclick: () => saveCsv("reservoir_observation_template", [{ field: d.name, parameter: "Porosity", value_min: .2, value_max: .25, unit: "fraction", reservoir: "REPLACE with interval", conditions: "REPLACE with sample, stress and date", source_title: "REPLACE with report", source_url: "https://example.org/replace-with-your-source", source_locator: "REPLACE with page or table", well: "" }]) }, "Download a template"),
      el("button", { type: "button", class: "plain", onclick: async (e) => { e.target.disabled = true; try { const r = await api("reservoir", { ...body(), all: true }); saveCsv("all_fields_reservoir_observations", allowed(r.rows)); } catch (error) { holder.prepend(note(error.message, "error")); } finally { e.target.disabled = false; } } }, "Download all fields")), holder];
}

// ---------------------------------------------------------------- economics

const ECON = () => ({ agreed: false, mode: "fit", horizon: 30, phase: "", prices: { oil: 70, gas: .3, condensate: 70, ngl: 40, fx: 10, variable: 12, fixed: 1000, discount: 8, loss: 0 } });
const agreement = { given: false };

function economics(d) {
  const e = (state.econ ||= ECON()), holder = el("div"), form = el("div"), costs = new Set(d.investments.map((r) => r.year)), spent = Math.max(...d.investments.filter((r) => r.nominal_mnok !== 0).map((r) => r.year));
  const years = d.annual.map((r) => r.year).filter((y) => costs.has(y) && y < state.meta.year);
  if (!years.length) return note("Economics needs both annual production and investment, and this field has no year with both.");
  e.cutoff ??= years.filter((y) => y <= spent).at(-1) ?? years.at(-1);
  const set = (k) => (v) => { e[k] = v; if (k === "mode") draw(); run(); }, price = (k) => (v) => { e.prices[k] = v; run(); };
  const run = () => { if (agreement.given) into(holder, () => api("economics", { name: d.name, cutoff: e.cutoff, mode: e.mode, horizon: e.horizon, phase: e.phase || null, prices: e.prices, prognosis: state.files.prognosis }).catch((x) => { throw new Error(x.message.replace(/^[a-z]/, (c) => c.toUpperCase()).replace("main-phase history", "production history").replace("main-phase fitting", "decline fitting").replace("Choose another main phase", "Pick another product under Decline fitted to")); }), result, { keep: true }); else holder.replaceChildren(note("Confirm the box above to calculate this scenario.")); };
  function draw() {
    const P = (label, key, extra) => numberInput(label, e.prices[key], price(key), { min: 0, ...extra });
    form.replaceChildren(el("p", {}, "A screening scenario at constant prices under today's Norwegian tax rules. It is not actual profit, a tax return or an official forecast."),
      el("div", { class: "controls" }, P("Oil, USD per bbl", "oil"), P("Gas, USD per Sm³", "gas"), P("Condensate, USD per bbl", "condensate"), P("NGL, USD per bbl", "ngl"), P("NOK per USD", "fx", { min: .001 }), P("Variable OPEX, USD per boe", "variable"), P("Fixed OPEX, million NOK a year", "fixed"), P("Discount rate, %", "discount", { max: 100 }), P("Opening tax loss, million NOK", "loss")),
      el("div", { class: "controls" }, select("History up to", years, e.cutoff, set("cutoff")), select("Forecast", [["fit", "Fit a decline to history"], ["import", "Import my prognosis"], ["none", "No forecast"]], e.mode, set("mode")),
        e.mode === "fit" ? [numberInput("Years to forecast", e.horizon, set("horizon"), { min: 1, max: 100, step: 1 }), select("Decline fitted to", [["", "Largest product"], ["oil", "Oil"], ["gas", "Gas"], ["condensate", "Condensate"], ["ngl", "NGL"]], e.phase, set("phase"))] : null),
      ...(e.mode === "import" ? [upload("prognosis", "Choose prognosis file", ".csv,.xlsx", run), el("button", { type: "button", class: "plain", onclick: () => saveCsv("production_prognosis_template", [1, 2].map((k) => ({ year: e.cutoff + k, oil: 0, gas: 1 / k, condensate: .1 / k, ngl: 0 }))) }, "Download a template"), el("p", { class: "quiet" }, `Consecutive years from ${e.cutoff + 1}. Liquids in million Sm³ and gas in billion Sm³. An optional investment_mnok column replaces the recent average.`)] : []),
      check("I understand these are scenario assumptions, and I have checked prices, costs and units", agreement.given, (v) => { agreement.given = v; run(); }));
  }
  function result(r) {
    if (r.needs) return note("Choose a prognosis file to calculate forecast cash flow.");
    const s = r.summary, full = s.full_valuation, next = s.forward_valuation;
    state.scenarios[d.name] = s;
    const phases = [["oil", "Oil", SERIES[0]], ["gas", "Gas", SERIES[1]], ["condensate", "Condensate", SERIES[3]], ["ngl", "NGL", SERIES[2]]], recent = r.production.filter((p) => p.year > r.cutoff - 12 && p.year <= r.cutoff);
    const block = (heading, v, text) => el("section", { class: "panel" }, el("h3", {}, heading), kpis([["NPV after tax", fmt(v.after_tax_npv_mnok), "million NOK"], ["NPV before tax", fmt(v.npv_mnok), "million NOK"], ["Break-even oil price", isNumber(v.break_even_oil_usd_bbl) ? fmt(v.break_even_oil_usd_bbl, 1) : "Not defined", isNumber(v.break_even_oil_usd_bbl) ? "USD per bbl" : v.break_even_status], ["IRR after tax", isNumber(v.irr) ? pct(v.irr, 1) : "Not defined", isNumber(v.irr) ? "" : v.irr_status]]), el("p", { class: "quiet" }, text));
    const ledger = r.results.map((x) => ({ year: x.year, field: d.name, ...x })), cum = (k) => r.results.map((x) => [x.year, x[k]]);
    return [warnings(r.warnings), r.capex?.missing.length ? note(`Investment is not reported for ${r.capex.missing.join(", ")}. The average uses only reported years.`) : null,
      el("div", { class: "grid" }, block(`From ${r.cutoff + 1} onwards`, next, `Valued at the end of ${r.cutoff}. Earlier spending is left out, but tax balances carry over.`), block("Whole field life", full, `Valued before ${s.first_year}, with every year at scenario prices.`)),
      kpis([["Pre-tax payback", s.payback_year ? String(s.payback_year) : "Not reached"], ["Discounted payback", s.discounted_payback_year ? String(s.discounted_payback_year) : "Not reached"], ["Last operating year", s.cessation_year ? String(s.cessation_year) : "Undetermined", s.cessation_year ? "Operating margin turns negative the year after" : r.mode === "none" ? "Needs a forecast" : `Still positive in ${s.last_year}`]]),
      r.forecast?.length ? lines({ title: "Production forecast", subtitle: r.phase ? `Decline fitted to ${r.phase}; other products follow at fixed ratios. Dashed: forecast.` : "Imported prognosis. Dashed: forecast.", x: { key: "year" }, y: { label: "Million Sm³ a year (gas in billion Sm³)" }, data: [...recent, ...r.forecast], legend: phases.filter(([k]) => [...recent, ...r.forecast].some((p) => p[k] > 0)).map(([, name, color]) => ({ name, color })), unify: false,
        series: phases.flatMap(([k, name, color]) => (recent.some((p) => p[k] > 0) || r.forecast.some((p) => p[k] > 0) ? [{ name: `${name}, history`, color, points: recent.map((p) => [p.year, p[k]]) }, { name: `${name}, forecast`, color, dash: "5 4", points: r.forecast.map((p) => [p.year, p[k]]) }] : [])) }) : null,
      bars({ title: "Cash flow by year", subtitle: "Million NOK. Income above the line; costs and tax below it.", rows: r.results.map((x) => ({ year: x.year, revenue: x.revenue_mnok, opex: -x.opex_mnok, investment: -x.investment_mnok, tax: -x.tax_cash_mnok })), keys: [{ key: "revenue", name: "Revenue", color: SERIES[0] }, { key: "opex", name: "OPEX", color: OTHER }, { key: "investment", name: "Investment", color: SERIES[2] }, { key: "tax", name: "Tax (a refund is above the line)", color: SERIES[3] }] }),
      lines({ title: "Cumulative cash flow", subtitle: "Million NOK, end-of-year cash flows", x: { key: "year" }, refs: [{ y: 0 }], data: ledger, series: [{ name: "Before tax", color: SERIES[0], points: cum("cumulative_cash_flow_mnok") }, { name: "After tax", color: SERIES[1], points: cum("cumulative_after_tax_mnok") }, { name: "Before tax, discounted", color: SERIES[0], dash: "5 4", points: cum("cumulative_discounted_mnok") }, { name: "After tax, discounted", color: SERIES[1], dash: "5 4", points: cum("cumulative_discounted_after_tax_mnok") }] }),
      r.diagnostics ? table("Decline fit", r.diagnostics) : null, r.capex ? el("p", { class: "quiet" }, `Forecast investment: ${fmt(r.capex.mean_mnok)} million NOK a year, the average of ${r.capex.observations.length} reported years. An imported investment column takes priority.`) : null,
      table("Annual results", r.results, { csv: ledger, limit: 25, columns: ["year", "basis", "oil", "gas", "condensate", "ngl", "revenue_mnok", "opex_mnok", "investment_mnok", "free_cash_flow_mnok", "ordinary_tax_mnok", "special_tax_paid_mnok", "special_refund_received_mnok", "after_tax_cash_flow_mnok", "cumulative_after_tax_mnok"] }),
      csvButton("Download valuation summary", d.name + "_valuation", [{ period: "Whole field life", ...full, ...e.prices, cutoff: r.cutoff }, { period: "Forward only", ...next, ...e.prices, cutoff: r.cutoff }]),
      how("Tax: 22% ordinary tax with six-year straight-line depreciation, and 71.8% special tax with investment deducted at once. Special-tax losses are refunded the year after. These rules are applied to every year, including the past.", "Not included: financing, tariffs, abandonment, inflation, norm prices, uplift and company-wide tax positions.", "The decline is an exponential fit to the last five years of the main product. It needs three positive years in a row and a falling trend, and it knows nothing about new wells or reserves.",
        "Break-even is the oil price that gives zero after-tax NPV with other prices fixed. IRR is shown only when cash flow changes sign once.", el("span", {}, link("https://www.norskpetroleum.no/en/economy/petroleum-tax/", "Petroleum tax overview"), " and ", link("https://lovdata.no/dokument/NL/lov/1975-06-13-35", "Petroleum Tax Act, section 5")))];
  }
  draw();
  run();
  return [form, holder];
}
