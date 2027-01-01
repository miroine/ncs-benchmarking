import { state, el, api, fmt, pct, smart, fieldLabel, focusKey, focusName, into, note, warnings, how, table, select, numberInput, range, check, many, segment, tabs, upload, csvButton, kpis, isNumber, prices, priceBody, priceControls, priceNote } from "./util.js";
import { categories, lines, gaps, spread, scatter, ranking, strips, aurora, SERIES, FOCUS, INK, OTHER, SOFT } from "./charts.js";
import { deck, scales, scale, isScaled } from "./value.js";
import { schedule } from "./schedule.js";
import { restore, minePanel, measures, scaledCase } from "./mine.js";
import { realityCheck, history, totals, closest } from "./check.js";
import { short } from "./shelfmap.js";
import { peers as selection } from "./plot.js";
import { choices, derive, loadShelf, forgetShelf, profilePanel } from "./derive.js";
import { go, picker } from "./app.js";

const COLOURS = { hc_type: "Hydrocarbon phase", drainage_strategy: "Drainage strategy", country: "Country", area: "Area", main_group: "Main group", main_formation: "Main formation", main_lithology: "Lithology", main_age: "Age", status: "Status",
  main_concept: "Development concept", build: "Host or tieback", development_type: "Development type", hpht_label: "Pressure regime" };
const BASES = { absolute: "Annual volume", per_well: "Per producing well", pct_recoverable: "% of recoverable", pct_inplace: "% of in place" };
const PRODUCTS = { oe: "Oil equivalent", oil: "Oil", gas: "Gas" };
const TABS = [["profiles", "Production profiles"], ["size", "Size and discovery year"], ["position", "Position"], ["check", "Reality check"], ["schedule", "Schedule"], ["cost", "Investment cost"], ["history", "Estimate history"], ["intensity", "Reserve intensity"], ["recovery", "Recovery factor"], ["wells", "Wells"], ["ratios", "GOR and water cut"], ["curve", "Type curve"], ["pt", "Pressure and temperature"], ["table", "Peer table"]];
export const START = () => ({ tab: "profiles", countries: ["NCS", "UKCS"], product: "oe", basis: "absolute", threshold: .05, x: "years_on", colour: "hc_type", filters: { min_years: 3, include_missing: true }, each: true, log: false, rf: "oil", active: false, ratio: "water_cut", extra: ["mine"], picked: [], at: null, creaming: "oe",
  own: { recoverable: 50, inplace: null, start: null, statistic: "p50", rescale: true }, cost: { currency: "NOK", fx: 10, metric: "per_recoverable_boe", history: "investment_million" } });

let found = null, foundFor = "";
/** Open discoveries with a volume, modelled with the assumptions of the Tieback page. Loaded once per set of assumptions. */
export async function openDiscoveries() {
  const wanted = JSON.stringify(deck);
  if (foundFor !== wanted) { const d = await api("discoveries", { unlikely: false, profiles: true, deck }); found = openDiscoveries.last = d.discoveries.filter((r) => r.oe > 0); openDiscoveries.deck = d.deck; foundFor = wanted; }
  return found;
}
export const forget = () => { foundFor = ""; forgetShelf(); };

const request = (b) => ({ countries: b.countries, product: b.product, basis: b.basis, threshold: b.threshold, filters: b.filters, ptUpload: state.files.pt, own: { ...b.own, profile: state.files.profile } });

export function benchmarkView(main) {
  const b = (state.bm ||= START());
  if (state.wantTab) { b.tab = state.wantTab; state.wantTab = null; }
  restore();
  const body = el("div"), hero = el("div"), settings = el("div"), filters = el("div"), result = el("div");
  const key = focusKey(), me = focusName(), kind = state.subject?.kind, disc = kind === "DISC";
  const about = el("div", { class: "about" }), making = el("div"); let panel = null;
  const likeName = () => b.likeName ?? fieldLabel(b.like);
  // A discovery's volume fills the average profile on the Type curve tab. An own case is never filled in there, because that box is sent to the server.
  const fill = () => { const d = disc && found?.find((x) => "DISC::" + x.id === key); if (d) { b.own.recoverable = +({ oe: d.oe, gas: d.gas ?? 0, oil: d.oe - (d.gas ?? 0) }[b.product]).toPrecision(4); b.filled = true; } else if (b.filled) { b.own.recoverable = 50; b.filled = false; } };
  if (b.subject !== key) { b.subject = key; b.at = null; fill(); }
  selection.use = (fields) => { b.filters = { include_missing: true, fields: [...new Set([...(kind ? [] : [key]), ...fields])] }; b.countries = [...new Set(b.filters.fields.map((f) => f.split("::")[0]))]; b.like = b.likeName = null; scrollTo(0, 0); benchmarkView(main); };
  main.replaceChildren(el("div", { class: "subject" }, el("span", {}, "Benchmark"), picker), hero, el("h1", {}, "How does ", me, " compare?"), el("p", { class: "lead", id: "insight" }), about, making, settings, filters, body);
  body.append(tabs(TABS, b.tab, (t) => { b.tab = t; show(); }), result);
  let data = null, drawn = "", spent = null;

  const load = (keep = true) => into(result, async () => {
    if (!b.countries.length) throw new Error("Choose at least one country to compare.");
    const more = b.extra.includes("discoveries") || disc ? openDiscoveries() : null;
    const answer = await api("benchmark", request(b));
    await more;
    if (disc && choices(b, key).mode === "fields") await loadShelf();
    return (data = answer);
  }, () => { top(); return content(); }, { keep });
  const show = () => { if (data) result.replaceChildren(...[content()].flat(4).filter(Boolean)); };
  const set = (key, reload = true) => (v) => { b[key] = v; reload ? load() : show(); };

  // A choice of single discoveries appears once they are shown.
  const which = el("div", { class: "control", hidden: true });
  const sizer = el("div", { hidden: true }, scales(() => { if (b.extra.includes("discoveries") || disc) load(); else if (data) { show(); headline(); } }, ["volume_scale", "capex_scale"]));
  const chooser = () => {
    sizer.hidden = !kind && !b.extra.includes("discoveries") && !(b.extra.includes("mine") && state.mine.length);
    which.hidden = !b.extra.includes("discoveries") || !found;
    if (!which.hidden && !which.childElementCount) which.replaceChildren(many("Which discoveries", [...found].sort((p, q) => short(p.name).localeCompare(short(q.name), "nb")).map((d) => [d.id, short(d.name)]), b.picked, (v) => { b.picked = v; show(); headline(); }, "All that match the filters"));
  };
  settings.append(el("div", { class: "controls" },
    many("Shelf", [["NCS", "Norway"], ["UKCS", "UK"]], b.countries, set("countries"), "None"), many("Also show", [["discoveries", "Open discoveries"], ["mine", "My data"]], b.extra, (v) => { b.extra = v; chooser(); load(); }, "Fields only"), which,
    select("Product", Object.entries(PRODUCTS), b.product, (v) => { b.product = v; fill(); load(); }),
    select("Measured as", Object.entries(BASES), b.basis, set("basis")),
    select("Horizontal axis", [["years_on", "Years since start"], ["year", "Calendar year"]], b.x, set("x", false)),
    select("Colour by", Object.entries(COLOURS), b.colour, set("colour", false)),
    select("Production starts at", [[0, "First production"], [.05, "5% of peak"], [.1, "10% of peak"], [.25, "25% of peak"]], b.threshold, set("threshold"))));

  settings.append(minePanel(() => { if (kind === "MINE" && !state.mine.some((c) => c.name === state.subject.key)) return go({ subject: null }); if (state.mine.length && !b.extra.includes("mine")) { b.extra = [...b.extra, "mine"]; benchmarkView(main); } else if (data) { show(); headline(); chooser(); } }));
  settings.append(sizer);
  if (b.filters.fields) settings.append(el("div", { class: "note" }, b.like ? `Comparing ${likeName()} with its ${b.filters.fields.filter((f) => f !== b.like && f !== "NCS::" + b.like).length} closest analogues. ` : `Comparing with the ${b.filters.fields.length} fields you selected. `, el("button", { type: "button", class: "plain", onclick: () => { b.countries = START().countries; b.filters = START().filters; benchmarkView(main); } }, "Back to all fields")));

  /** Open discoveries and own cases as rows like those of the fields. Discoveries follow the filters that SODIR's data can answer. */
  function extras() {
    const how = { product: b.product, basis: b.basis, threshold: b.threshold }, f = b.filters, within = (v, r) => !r || (isNumber(v) && v >= r[0] && v <= r[1]), up = (v) => (v ? String(v).toUpperCase() : "UNKNOWN");
    const all = b.extra.includes("discoveries"), open = !(all || disc) || !found ? [] : found.filter((d) => "DISC::" + d.id === key || (all && (b.picked.length ? b.picked.includes(d.id) : (!f.hc_type || f.hc_type.includes(up(d.hc_type))) && (!f.area || f.area.includes(up(d.area))) && within(d.oe, f.recoverable))))
      .map((d) => [d, b.made?.["DISC::" + d.id] ? derive(d, b.made["DISC::" + d.id], openDiscoveries.deck) : null]).map(([d, m]) => measures({ key: "DISC::" + d.id, id: d.id, kind: "discovery", country: "Open discovery", label: short(d.name), full: d.name, hc_type: up(d.hc_type), area: up(d.area), status: d.status, operator: d.operator, discovery_year: d.year, recoverable_oil: d.oe - (d.gas ?? 0), recoverable_gas: d.gas, recoverable_oe: d.oe, ...(m && !m.empty ? { source: "fields", capex_mnok: m.capex, modelled_wells: m.producers + m.injectors, producers_drilled: m.producers, injectors_drilled: m.injectors, drainage_strategy: b.made["DISC::" + d.id].drainage || null, profile: m.profile } : { capex_mnok: d.capex, modelled_wells: d.wells, profile: (d.profile ?? []).map((p) => ({ ...p, wells: d.wells })) }) }, how));
    const own = b.extra.includes("mine") || kind === "MINE" ? state.mine.filter((c) => b.extra.includes("mine") || "MINE::" + c.name === key).map((c) => measures(scaledCase(c, scale("volume"), scale("capex")), how)) : [];
    return { open, own, all: [...open, ...own] };
  }
  function headline() {
    const text = document.getElementById("insight"), inside = kind || data.peers.some((p) => p.fldName === key), x = extras(), others = { open: x.open.filter((e) => e.row.fldName !== key).length, own: x.own.filter((e) => e.row.fldName !== key).length };
    text.textContent = data.insight + (inside ? "" : ` ${me} is outside this peer group, so it is not highlighted.`) + (others.open || others.own ? ` Also shown: ${[others.open ? `${others.open} ${kind === "DISC" ? "other " : ""}open ${others.open === 1 ? "discovery" : "discoveries"}` : null, others.own ? `${others.own} of your ${kind === "MINE" ? "other " : ""}cases` : null].filter(Boolean).join(" and ")}.` : "") + (x.all.length ? ` ${x.all.length === 1 ? `${x.all[0].row.label} does not count` : "They never count"} in the medians.${isScaled() ? ` Resources are at ${pct(scale("volume"))} and investment at ${pct(scale("capex"))}.` : ""}` : "");
  }

  function top() {
    headline(); chooser(); tell();
    const absolute = JSON.stringify([b.countries, b.product, b.basis, b.filters, b.threshold, state.files.pt?.name]);
    if (absolute !== drawn) { hero.replaceChildren(...[aurora(data.profiles, key, (k) => fieldLabel(k), data.unit + " a year", pick)].filter(Boolean)); drawn = absolute; }
    if (filters.childElementCount) { filters.querySelector("summary").textContent = summary(); return; }
    const f = b.filters, o = data.options, r = data.ranges, put = (key) => (v) => { if (v === null || v?.length === 0) delete f[key]; else f[key] = v; load(); };
    const pickMany = (key, label) => many(label, o[key], f[key] || [], put(key));
    filters.append(el("details", { class: "filters", open: innerWidth > 900 }, el("summary", {}, summary()), el("div", { class: "controls" },
      pickMany("hc_type", "Hydrocarbon phase"), pickMany("area", "Area"), pickMany("drainage_strategy", "Drainage strategy"), pickMany("status", "Status"), pickMany("formations", "Producing formation"), pickMany("groups", "Group"),
      pickMany("lithology", "Lithology"), pickMany("development_type", "Development type"), pickMany("build", "Host or tieback"), pickMany("sub_area", "Sub-area"),
      select("Pressure regime", [["", "Any"], ["Non-HPHT (stated)", "Stated non-HPHT"], ["HPHT (stated)", "Stated HPHT"]], f.hpht || "", (v) => put("hpht")(v || null)),
      range("In place, million Sm³ o.e.", f.inplace, [0, r.inplace], put("inplace")), range("Recoverable, million Sm³ o.e.", f.recoverable, [0, r.recoverable], put("recoverable")),
      range("Production start", f.start, [r.start_min, r.start_max], put("start")), numberInput("Minimum years on production", f.min_years, put("min_years"), { min: 0, max: 60, step: 1 }),
      check("Keep fields with no reported volumes", f.include_missing, put("include_missing"))),
      el("div", { class: "row" }, el("button", { type: "button", class: "plain", onclick: () => { b.filters = START().filters; benchmarkView(main); } }, "Reset filters"))));
  }
  const summary = () => `${b.filters.fields ? (b.like ? `Closest analogues of ${likeName()}` : "Selected fields") : "Peer group"}: ${data.peers.length} fields, ${new Set(data.profiles.map((p) => p.fldName)).size} with this measure`;
  /** What is known about a discovery or own case in focus, and the shortcuts from there. */
  function tell() {
    const r = extras().all.find((e) => e.row.fldName === key)?.row, d = disc ? found.find((x) => "DISC::" + x.id === key) : null, words = (t) => String(t ?? "").toLowerCase();
    const text = d ? [`Open discovery${d.year ? ` from ${d.year}` : ""}${d.operator ? `, ${d.operator}` : ""}. ${smart(d.oe)} million Sm³ o.e. of ${words(d.hc_type).replaceAll("/", " and ") || "unknown phase"}${scale("volume") === 1 ? "" : `, at ${pct(scale("volume"))} of SODIR's estimate`}; ${words(d.status) || "no status"}.`, r?.source ? ` Its yearly profile comes from the similar fields chosen below, with ${r.producers_drilled} producers and ${r.injectors_drilled} injectors. It is not the operator's plan.` : d.profile?.length ? ` Its yearly profile, ${d.wells} wells and investment are modelled on ${d.best_host ? fieldLabel(d.best_host) : "its best host"}. They are not the operator's plans.` : " No host gives a modelled profile for it."].join("")
      : r ? `Your own case${isNumber(r.recoverable_oe) ? `, ${smart(r.recoverable_oe)} million Sm³ o.e` : ""}. It stays in your browser.` : null;
    const error = el("span", { class: "quiet", role: "status" }), near = state.subject || state.db === "NCS" ? el("button", { type: "button", class: "act off", onclick: async (e) => {
      e.target.disabled = true;
      try {
        // The whole Norwegian shelf is searched, whatever the filters are now.
        const wide = await api("benchmark", { ...request(b), countries: ["NCS"], own: undefined, filters: { include_missing: true, min_years: 3 } }), row = r ?? [...data.peers, ...wide.peers].find((p) => p.fldName === key);
        const like = row ? closest(row, wide.peers.filter((p) => p.fldName !== key), 15).rows : [];
        if (like.length < 5) { error.textContent = `Too little is published about ${me} to find fields like it.`; return; }
        b.countries = ["NCS"]; b.filters = { include_missing: true, fields: [...(kind ? [] : [key]), ...like.map((p) => p.fldName)] }; b.like = key; b.likeName = me;
        if (main.contains(about)) benchmarkView(main);
      } catch (problem) { error.textContent = problem.message; } finally { e.target.disabled = false; }
    } }, "Compare with the 15 closest fields") : null;
    about.replaceChildren(...[text ? el("p", {}, text) : null, el("div", { class: "row" }, b.like === key && b.filters.fields ? null : near, disc ? el("button", { type: "button", class: "act off", onclick: () => { scrollTo(0, 0); go({ space: "tieback", target: state.subject.key }); } }, "See its hosts and value") : null, error)].filter(Boolean));
    if (d && !panel) { panel = profilePanel({ d: () => found.find((x) => "DISC::" + x.id === key), name: me, c: choices(b, key), costs: () => openDiscoveries.deck, changed: () => { show(); headline(); tell(); } }); making.replaceChildren(panel.node); panel.at = foundFor; }
    // The scale sliders change the discovery itself, so the panel is drawn again.
    else if (d && panel.at !== foundFor) { panel.at = foundFor; panel.draw(); }
  }
  const pick = (key) => { key = String(key); if (/^(MINE|DISC)::/.test(key)) { const r = extras().all.find((e) => e.row.fldName === key)?.row; return go({ subject: { kind: key.slice(0, 4), key: key.slice(6), name: r?.label ?? key.slice(6) } }); } const [db, ...rest] = key.split("::"); go({ db, field: rest.join("::") }); };

  /** A shortcut to the peer filter that matters most for cost and time. */
  const buildPick = (label) => select(label, [["", "All fields"], ["Subsea tieback", "Subsea tiebacks only"], ["Own platform or floater", "Own platform or floater only"]], b.filters.build?.length === 1 ? b.filters.build[0] : "", (v) => { if (v) b.filters.build = [v]; else delete b.filters.build; benchmarkView(main); });

  function content() {
    const peers = data.peers, x = extras(), me = peers.find((p) => p.fldName === key) ?? x.all.find((e) => e.row.fldName === key)?.row, openRows = x.open.map((e) => e.row), ownRows = x.own.map((e) => e.row), withOwn = [...peers, ...ownRows, ...(me?.source ? [me] : [])], everything = [...peers, ...openRows, ...ownRows];
    const cat = categories(everything, b.colour), byName = new Map(everything.map((p) => [p.fldName, p]));
    const both = b.countries.length > 1, name = (r) => r.label ?? fieldLabel(r.fldName, both), focus = (r) => r.fldName === key, onpick = (r) => pick(r.fldName);
    const colourName = COLOURS[b.colour].toLowerCase(), box = (value, title, unit, extra = {}) => spread({ rows: withOwn, value, title, unit, cat, name, focus, onpick, ...extra });
    const what = PRODUCTS[b.product].toLowerCase(), yLabel = { absolute: data.unit + " a year", per_well: data.unit + " per producing well a year", pct_recoverable: `% of recoverable ${what} a year`, pct_inplace: `% of in-place ${what} a year` }[b.basis];
    const xOf = (r) => r[b.x], xAxis = { label: b.x === "year" ? "Calendar year" : "Years since production start", key: b.x, say: (v) => (b.x === "year" ? String(v) : `Year ${v}`) };
    const focused = me ? `${name(me)} (in focus${me.kind === "discovery" ? ", modelled" : ""})` : "";
    const perField = (rows, value, faint) => {
      const groups = new Map();
      for (const r of rows) if (isNumber(r[value]) && byName.has(r.fldName)) (groups.get(r.fldName) || groups.set(r.fldName, []).get(r.fldName)).push([xOf(r), r[value]]);
      return [...groups].map(([f, points]) => { const m = byName.get(f), on = f === key;
        if (m.kind === "mine") return { name: on ? focused : "My data", label: m.label, tag: on ? null : m.label, key: f, color: on ? FOCUS : INK, width: 3, points: gaps(points), info: ["My data"] };
        if (m.kind === "discovery") return { name: on ? focused : "Open discovery, modelled", label: `${m.label}, modelled`, key: f, color: on ? FOCUS : cat.color(m), width: on ? 3.2 : undefined, dash: on ? "6 3" : "3 3", faint: !on && openRows.length > 7, tag: on || openRows.length > 7 ? null : m.label, points: gaps(points), info: [m.source ? "Made from similar fields, not a plan" : "Modelled from its volume and best host, not a plan", cat.name(m)] };
        return { name: on ? focused : cat.name(m), label: fieldLabel(f, both), key: f, color: on ? FOCUS : cat.color(m), faint: !on && faint, width: on ? 3.2 : undefined, points: gaps(points),
        info: [cat.name(m), m.drainage_strategy, isNumber(m.recoverable_oe) ? `Recoverable: ${smart(m.recoverable_oe)} million Sm³ o.e.` : null] }; }).sort((p, q) => rankOf(p) - rankOf(q));
    };
    const rankOf = (s) => (s.key === key ? 3 : s.name === "My data" ? 2 : s.dash ? 1 : 0), extraProfiles = x.all.flatMap((e) => e.profile), extraRatios = x.own.flatMap((e) => e.ratios);
    const extraLegend = (open) => [...(open && x.open.some((e) => e.profile.length && e.row !== me) ? [{ name: "Open discovery, modelled", color: SOFT, shape: "dash" }] : []), ...(x.own.some((e) => e.profile.length && e.row !== me) ? [{ name: "My data", color: INK }] : [])];
    const focusLegend = me ? [{ name: focused, color: FOCUS, shape: me.kind === "discovery" ? "dash" : "" }] : [];
    const env = data.envelope, envLines = (points) => [{ name: "Median (P50)", color: INK, width: 2.6, dash: "7 4", points: points("p50") }, { name: "Mean", color: OTHER, width: 2, dash: "2 4", points: points("mean") }];
    const envPoints = (c) => env.map((e) => [e.years_on, e[c]]);
    const empty = peers.length ? null : "No fields match these filters. Remove a filter to widen the peer group.";

    const views = {
      profiles: () => [lines({ title: `${BASES[b.basis]}, ${what}`, subtitle: b.x === "years_on" ? "Shaded band: P90 to P10 across fields in the same production year. Click a line to put that field in focus." : "Click a line to put that field in focus.", empty, height: 480, onpick: pick, unify: false,
        series: [...perField([...(b.each ? data.profiles : data.profiles.filter((p) => p.fldName === key)), ...extraProfiles], "value", b.each), ...(b.x === "years_on" ? envLines(envPoints) : [])],
        legend: [...focusLegend, ...extraLegend(true), ...(b.each ? cat.legend() : []), ...(b.x === "years_on" ? [{ name: "Median (P50)", color: INK, shape: "dash" }, { name: "Mean", color: OTHER, shape: "dash" }] : [])],
        band: b.x === "years_on" ? env.map((e) => [e.years_on, e.p90, e.p10]) : null, x: xAxis, y: { label: yLabel, log: b.log }, data: [...data.profiles, ...extraProfiles] }),
      x.open.length && b.each ? el("p", { class: "quiet" }, (me?.source ? `${name(me)}'s line comes from the similar fields you chose. ${openRows.length > 1 ? "The other dashed lines are" : "Any other discovery is"}` : "Dashed lines are") + " modelled from each discovery's volume and best host with the assumptions on the Tieback page. They are not operators' plans. Select a few under Which discoveries for a clearer chart.") : null,
      el("div", { class: "row" }, check("Show each field", b.each, set("each", false)), check("Logarithmic scale", b.log, set("log", false)), csvButton("Download envelope", "benchmark_envelope", env)),
      table("Which fields contribute", data.coverage, { columns: ["fldName", "country", "included_in_selected_profile", "exclusion_reason", "production_basis"], on: focus })],

      position: () => {
        const rows = [...new Set([...(me ? [me] : []), ...ownRows, ...openRows])], at = rows.find((r) => r.fldName === b.at) ?? rows[0];
        if (!at) return [note(`${name({ fldName: key })} is outside this peer group. Change the filters or pick another field to see its position.`)];
        return [rows.length > 1 ? el("div", { class: "controls" }, select("Show the position of", rows.map((r) => [r.fldName, name(r)]), at.fldName, set("at", false))) : null,
          el("section", { class: "panel" }, el("h3", {}, `${name(at)} among ${peers.length} peers`), el("p", { class: "quiet" }, "Each dot is a field, the tick is the peer median and the large marker is the one you chose. A higher value is not always better, for example for water cut."),
            strips(peers, at, at.source ? METRICS.filter((m) => isNumber(at[m.key])) : at.kind === "discovery" ? METRICS.slice(0, 1) : METRICS, name) || el("p", { class: "empty" }, "Fewer than four fields report these measures. Widen the peer group."))];
      },

      check: () => realityCheck({ rows: [...new Set([...(me && (me.kind || me.country === "NCS") ? [me] : []), ...ownRows])], peers, name, build: buildPick("Analogues from"), redraw: show, addOwn: () => { const panel = main.querySelector(".mine"); panel.open = true; panel.scrollIntoView({ block: "center", behavior: "smooth" }); },
        costs: () => { const asked = JSON.stringify([b.countries, b.filters, { ...prices }, state.files.index?.name]); if (spent?.asked !== asked) spent = { asked, load: api("investment", { ...request(b), own: undefined, currency: "NOK", ...priceBody() }).then((d) => totals(d.annual)).catch(() => new Map()) }; return spent.load; } }),

      schedule: () => schedule({ peers, own: ownRows, subject: me?.kind === "discovery" ? me : null, focusKey, pick }),

      history: () => history({ peers, focusKey, pick }),

      size: () => size(peers, everything, openRows, cat, colourName, name, focus, onpick),

      intensity: () => [el("p", {}, "How much recoverable volume each production well carries, and how hard the field is produced relative to its reserves."), el("div", { class: "grid" },
        box("reserves_per_producer", "Recoverable per drilled producer", "Million Sm³ o.e. per producer", { log: true }), box("peak_offtake_pct", "Peak annual offtake", "% of recoverable in the peak year"),
        box("inplace_per_producer", "In place per drilled producer", "Million Sm³ o.e. per producer", { log: true }), box("years_to_peak", "Time to peak", "Years from start to peak production"))],

      recovery: () => {
        const p = b.rf, odd = peers.filter((r) => r[`rf_${p}_raw`] > 1), unit = { oil: "million Sm³", gas: "billion Sm³", oe: "million Sm³ o.e." }[p], text = { oil: "oil", gas: "gas", oe: "oil equivalent" }[p], stated = peers.filter((r) => isNumber(r.rf_expected_text));
        return [segment("Recovery factor of", [["oil", "Oil"], ["gas", "Gas"], ["oe", "Oil equivalent"]], p, set("rf", false)),
          odd.length ? note(`Left out because recoverable exceeds in place, which happens when SODIR books condensate as oil: ${odd.map(name).join(", ")}.`) : null,
          scatter({ title: `Recovery factor against ${text} in place`, subtitle: `Circle size: recoverable oil equivalent. Colour: ${colourName}.`, rows: withOwn.filter((r) => r[`rf_${p}`] > 0), x: { key: `inplace_${p}`, log: true, label: `In place, ${unit}` }, y: { key: `rf_${p}`, label: "Recovery factor", format: (v) => pct(v), domain: null }, size: "recoverable_oe", medians: true, cat, name, focus, onpick, info: (r) => [`Recoverable: ${smart(r.recoverable_oe)} million Sm³ o.e.`, r.drainage_strategy, r.main_formation] }),
          el("div", { class: "grid" }, ranking({ title: `Recovery factor ranking, ${text}`, rows: withOwn.filter((r) => r[`rf_${p}`] > 0), value: `rf_${p}`, name, color: cat.color, focus, format: (v) => pct(v) }),
            el("div", {}, box(`rf_${p}`, `Recovery factor by ${colourName}`, "Recoverable ÷ in place", { format: (v) => pct(v) }), stated.length ? table("Recovery factors stated in SODIR text", stated, { columns: ["fldName", "rf_initial_text", "rf_expected_text", `rf_${p}`], percent: ["rf_initial_text", "rf_expected_text", `rf_${p}`], on: focus }) : null))];
      },

      wells: () => {
        const [p, i] = b.active ? ["producers_active", "injectors_active"] : ["producers_drilled", "injectors_drilled"], word = b.active ? "Active" : "Drilled", rows = withOwn.filter((r) => r[p] > 0), most = Math.max(10, ...rows.flatMap((r) => [r[p], r[i] || 0]));
        return [segment("Wells counted", [[false, "All drilled wells"], [true, "Active wells only"]], b.active, set("active", false)),
          scatter({ title: "Producers and injectors", subtitle: "Circle size: recoverable oil equivalent. Fields without injectors cannot appear on a logarithmic scale and are listed in the peer table.", rows, x: { key: p, log: true, label: `${word} production wells` }, y: { key: i, log: true, label: `${word} injection wells` }, size: "recoverable_oe", cat, name, focus, onpick,
            info: (r) => [`Recoverable per producer: ${smart(r.reserves_per_producer)} million Sm³ o.e.`], refs: [{ name: "One injector per producer", points: [[1, 1], [most, most]] }, { name: "One injector per two producers", points: [[1, .5], [most, most / 2]] }] }),
          el("div", { class: "grid" }, box("injector_producer_ratio", "Injectors per producer", "Drilled injectors ÷ drilled producers"), box("producers_drilled", "Production wells drilled", "Wells", { log: true, format: (v) => fmt(v) }))];
      },

      ratios: () => {
        const names = { water_cut: "Water cut", gor: "GOR", gas_share: "Gas share", cgr: "Condensate-gas ratio" }, units = { water_cut: "Water ÷ (water + oil)", gor: "Sm³ gas per Sm³ oil", gas_share: "Gas ÷ oil equivalent", cgr: "Million Sm³ condensate per billion Sm³ gas" }, m = b.ratio, share = m === "water_cut" || m === "gas_share";
        const years = new Map();
        for (const r of data.ratios) if (isNumber(r[m])) (years.get(r.years_on) || years.set(r.years_on, []).get(r.years_on)).push(r[m]);
        const median = b.x === "years_on" && years.size > 2 ? [{ name: "Median", color: INK, width: 2.6, dash: "7 4", points: [...years].sort((p, q) => p[0] - q[0]).map(([x, v]) => [x, d3.median(v)]) }] : [];
        return [segment("Ratio", Object.entries(names), m, set("ratio", false)), lines({ title: `${names[m]} through field life`, subtitle: units[m], height: 480, onpick: pick, unify: false, empty, series: [...perField([...data.ratios, ...extraRatios], m, true), ...median], data: data.ratios,
          legend: [...focusLegend, ...extraLegend(false), ...cat.legend(), ...(median.length ? [{ name: "Median", color: INK, shape: "dash" }] : [])], x: xAxis, y: { label: names[m], log: m === "gor", domain: m === "water_cut" ? [0, 1] : undefined, format: share ? (v) => pct(v) : undefined } }),
        el("p", { class: "quiet" }, "Produced water is reported only for recent decades, so early water cut can be missing. A field with water but no oil shows 100%.")];
      },

      curve: () => {
        const own = b.own, mine = (key) => (v) => { own[key] = v; load(); }, unit = data.unit, curve = data.curve;
        return [el("p", {}, "Lay your own profile over the peer envelope, or scale the average peer profile to your volume. Profiles from My data show here too. A file chosen below is sent to the server for the calculation and is not stored; My data stays in your browser."),
          upload("profile", "Choose profile file", ".csv,.xlsx", load), el("div", { class: "row" }, el("button", { type: "button", class: "plain", onclick: template }, "Download a template")), data.profile_error ? note(data.profile_error, "error") : null,
          data.overlay && !data.overlay.length ? note("The imported profile cannot be shown on this measure. It needs well counts or a stated volume.") : null,
          el("div", { class: "controls" }, numberInput(`Your recoverable, ${unit}`, own.recoverable, mine("recoverable"), { min: 0 }), numberInput(`Your in place, ${unit}`, own.inplace, mine("inplace"), { min: 0 }), numberInput("First production year", own.start ?? state.meta.year + 3, mine("start"), { min: 1970, max: 2100, step: 1 }),
            select("Average profile", [["p50", "P50, median"], ["mean", "Mean"], ["p90", "P90, low"], ["p10", "P10, high"]], own.statistic, mine("statistic")), check("Match the stated volume exactly", own.rescale, mine("rescale"))),
          lines({ title: "Peer envelope", subtitle: `${BASES[b.basis]}, ${what}. Shaded band: P90 to P10.`, empty: env.length ? null : "At least three peers are needed for an envelope.", height: 420, band: env.map((e) => [e.years_on, e.p90, e.p10]), data: env, x: { label: "Years since production start", say: (v) => `Year ${v}` }, y: { label: yLabel },
            series: [...envLines(envPoints), ...(data.overlay?.length ? [{ name: "Imported profile", color: FOCUS, width: 3.2, points: data.overlay.map((r) => [r.years_on, r.value]) }] : []), ...perField([...x.own, ...x.open.filter((e) => e.row === me)].flatMap((e) => e.profile).map((r) => ({ ...r, [b.x]: r.years_on })), "value")] }),
          !b.basis.startsWith("pct_") ? el("div", { class: "row" }, el("span", {}, "A scaled average profile needs a percentage measure."), el("button", { type: "button", class: "act", onclick: () => { b.basis = "pct_recoverable"; benchmarkView(main); } }, "Use % of recoverable")) :
            curve?.length ? [lines({ title: `Average profile scaled to ${smart(b.basis === "pct_inplace" ? own.inplace : own.recoverable)} ${unit}`, subtitle: `${smart(curve.at(-1).cumulative)} ${unit} over ${curve.length} years. It stops where fewer than three peers report.`, height: 300, data: curve, series: [{ name: "Annual volume", color: SERIES[1], area: true, points: curve.map((r) => [r.year, r.value]) }], x: { key: "year" }, y: { label: unit + " a year" } }), table("Average profile", curve)] :
              note(`Enter your ${b.basis === "pct_inplace" ? "in-place" : "recoverable"} volume to scale the average profile.`)];
      },

      pt: () => {
        const group = { high: SERIES[0], medium: SERIES[0], low: SERIES[0], stated: SERIES[1], "indexed excerpt": SERIES[3], unverified: SERIES[2], estimate: OTHER }, rows = withOwn.filter((r) => isNumber(r.pressure_bar) && isNumber(r.depth_mid_m)), kinds = [...new Set(rows.filter((r) => !r.kind).map((r) => r.pt_confidence))];
        const kind = { color: (r) => group[r.pt_confidence] ?? SERIES[4], legend: () => kinds.map((k) => ({ name: { estimate: "Depth-based estimate, not measured", unverified: "Unverified literature value", stated: "Stated in SODIR text" }[k] ?? k[0].toUpperCase() + k.slice(1), color: group[k] ?? SERIES[4] })) };
        return [scatter({ title: "Pressure against depth", subtitle: "Initial reservoir pressure at reservoir depth. Points on the line are estimates, not measurements.", rows, x: { key: "pressure_bar", label: "Pressure, bar" }, y: { key: "depth_mid_m", label: "Reservoir depth, m", flip: true, domain: [500, Math.max(5000, ...rows.map((r) => r.depth_mid_m + 200))] }, cat: kind, name, focus, onpick,
          info: (r) => [`Temperature: ${fmt(r.temperature_c)} °C`, r.pt_source], refs: [{ name: "Hydrostatic, 0.101 bar/m", points: [[50.5, 500], [555, 5500]] }] }),
          el("p", {}, "Your own table (field, pressure_bar, temperature_c) replaces the built-in values for the fields it lists."), upload("pt", "Choose P/T file", ".csv,.xlsx", load),
          table("Pressure and temperature", peers.filter((r) => r.country === "NCS"), { columns: ["fldName", "depth_mid_m", "pressure_bar", "temperature_c", "pt_confidence", "pt_source", "hpht_label"], on: focus }),
          how("SODIR publishes no pressure and temperature table. Values come from, in order: your file, the built-in table, numbers in the SODIR description, then an estimate from reservoir depth.", "The estimate uses 0.101 bar per metre and 4 °C plus 35 °C per kilometre of sediment. Fields described as HPHT never get an estimated pressure.", "Built-in values without a checked source are marked unverified. Check them before using them in a decision.")];
      },

      cost: () => cost(peers, cat, colourName, name, focus, key, byName, both, x),

      table: () => [table("Peer table", everything, { on: focus, limit: 60, cells: { fldName: name }, percent: ["rf_oil", "rf_gas", "rf_oe", "cum_water_cut"], columns: ["fldName", "country", "hc_type", "area", "status", "operator", "drainage_strategy", "formations_text", "groups_text", "main_age", "main_lithology", "depth_mid_m", "hpht_label", "development_type", "pressure_bar", "temperature_c", "start_year", "years_on_production", "peak_year", "cum_oe", "recoverable_oe",
        "remaining_oe", "inplace_oe", "rf_oil", "rf_gas", "rf_oe", "producers_drilled", "producers_active", "injectors_drilled", "injectors_active", "injector_producer_ratio", "reserves_per_producer", "peak_offtake_pct", "cum_water_cut", "concept_text", "sub_area"] })],
    };
    const absent = { intensity: "drilled wells or produced volumes", recovery: "volumes in place", wells: "drilled wells", ratios: "produced water or gas", pt: "pressure or temperature", history: "yearly estimates" }[b.tab];
    const missing = me?.kind === "discovery" && absent && !(me.source && ["intensity", "wells"].includes(b.tab)) ? `${name(me)} is not in these charts, because SODIR publishes no ${absent} for an open discovery. They show what its peers have reached. Use Reality check to hold its modelled numbers against them.` : null;
    return [...warnings(data.warnings), both ? el("p", { class: "quiet" }, "UK gas is gas sent to pipeline and UK oil equivalent leaves out NGL, so UK and Norwegian volumes are not fully like for like. UK reserves, wells and costs are not published at field level.") : null, missing ? note(missing) : null, views[b.tab](), ["pt", "cost", "size", "check", "history", "schedule"].includes(b.tab) ? null : method()];
  }

  function cost(peers, cat, colourName, name, focus, key, byName, both, extra) {
    const c = b.cost, holder = el("div"), set = (k) => (v) => { c[k] = v; run(); };
    const metrics = { investment_million: ["Total investment", "money"], per_recoverable_boe: ["Investment per recoverable boe", "boe"], per_produced_boe: ["Investment per produced boe", "boe"], per_development_well_million: ["Field investment per development well", "money"], per_producer_million: ["Field investment per producer", "money"] };
    const run = () => into(holder, () => api("investment", { ...request(b), own: undefined, cutoff: c.cutoff, currency: c.currency, fx: c.fx, ...priceBody() }), (d) => {
      const controls = el("div", { class: "controls" }, buildPick("Compare with"), select("Costs up to", d.years || [], c.cutoff ?? d.cutoff, set("cutoff")), select("Currency", ["NOK", "USD", "EUR", "GBP"], c.currency, set("currency")), c.currency === "NOK" ? null : numberInput(`NOK per ${c.currency}, your rate`, c.fx, set("fx"), { min: .000001 }),
        select("Measure", Object.entries(metrics).map(([k, v]) => [k, v[0]]), c.metric, set("metric")), priceControls(run));
      const index = prices.mode === "file" ? [upload("index", "Choose inflation index", ".csv,.xlsx", run), el("p", { class: "quiet" }, "Columns: year, index. Include every investment year and the year of the price level.")] : null;
      if (!d.years) return note("None of the fields in this peer group has published investment. UK field costs are not published.");
      if (d.needs) return [controls, index, note("Choose an inflation index file to see constant-price costs.")];
      const rate = c.currency === "NOK" ? 1 : c.fx, added = extra.all.map((e) => e.row).filter((r) => r.capex_mnok > 0).map((r) => { const m = r.capex_mnok / rate; return { ...r, investment_million: m, per_recoverable_boe: r.recoverable_oe > 0 ? m / (r.recoverable_oe * 6.28981) : null, per_producer_million: r.kind === "mine" && r.producers_drilled > 0 ? m / r.producers_drilled : null }; });
      const rows = d.summary.map((r) => ({ ...byName.get(r.fldName), ...r })), shown = [...rows, ...added], [label, kind] = metrics[c.metric], money = `million ${d.currency}, ${d.price_basis}`, unit = kind === "boe" ? `${d.currency} per boe, ${d.price_basis}` : money, me = shown.find(focus), listed = rows.some(focus), values = rows.map((r) => r[c.metric]).filter(isNumber);
      const histories = { investment_million: ["Annual investment", money], cumulative_million: ["Cumulative investment", money], per_annual_boe: ["Annual investment per boe produced that year", `${d.currency} per boe`] }, groups = d3.group(d.annual, (r) => r.fldName);
      return [warnings(d.warnings), controls, index, kpis([[me ? name(me) : focusName(), me ? smart(me[c.metric]) : "—", unit], ["Peer median", smart(d3.median(values)), unit], ["Fields with this measure", String(values.length)]]),
        el("div", { class: "grid" }, ranking({ title: label, subtitle: unit, rows: shown, value: c.metric, name, color: cat.color, focus, unit }), spread({ title: `${label} by ${colourName}`, unit, rows: shown, value: c.metric, cat, name, focus, onpick: (r) => pick(r.fldName) })),
        added.length ? el("p", { class: "quiet" }, `Investment for open discoveries is this app's rough estimate in today's money${added.some((r) => r.kind === "mine") ? ", and My data is as entered" : ""}. Field figures are ${d.price_basis === "as reported" ? "as reported, so older fields look cheaper than they would today" : `in ${d.price_basis}`}, and cover the whole field life.`) : null,
        scatter({ title: "Investment against size", subtitle: "Lines show the same investment per boe. Points below a line cost less than it.", height: 440, rows: shown.filter((r) => r.recoverable_oe > 0 && r.investment_million > 0).map((r) => ({ ...r, investment_billion: r.investment_million / 1000 })), x: { key: "recoverable_oe", log: true, label: "Recoverable, million Sm³ o.e." }, y: { key: "investment_billion", log: true, label: `Investment, billion ${d.currency}, ${d.price_basis}` }, cat, name, focus, onpick: (r) => pick(r.fldName),
          info: (r) => [`${smart(r.investment_million / (r.recoverable_oe * 6.28981))} ${d.currency} per boe`, r.build], refs: [50, 100, 200].map((k) => k / rate).map((k) => ({ name: `${smart(k)} ${d.currency} per boe`, points: [[1e-3, k * 6.28981e-6], [1e5, k * 6.28981e2]] })) }),
        segment("Investment history", Object.entries(histories).map(([k, v]) => [k, v[0]]), c.history, set("history")),
        lines({ title: histories[c.history][0], subtitle: "A break in a line is a year without a report, not zero spending.", height: 420, unify: false, onpick: pick, y: { label: histories[c.history][1] }, x: { key: "year" }, data: d.annual, legend: [...(listed ? [{ name: fieldLabel(key, both), color: FOCUS }] : []), ...cat.legend()],
          series: [...groups].map(([f, v]) => ({ name: fieldLabel(f, both), key: f, color: f === key ? FOCUS : cat.color(byName.get(f)), faint: f !== key, width: f === key ? 3.2 : undefined, points: gaps(v.map((r) => [r.year, r[c.history]])) })).sort((p, q) => (p.key === key) - (q.key === key)) }),
        table("Investment by field", d.summary, { on: focus }), csvButton("Download annual costs", "investment_history", d.annual),
        how(prices.mode === "none" ? "Amounts are as SODIR reports them, in the money of each year." : prices.mode === "file" ? "Each year's investment is moved to the chosen price year with your index." : `Each year's investment is moved to the chosen price year. ${prices.mode === "cpi" ? priceNote : ""}`, "A subsea tieback here is a field with subsea wells or templates and no platform or floating unit of its own in SODIR's facility list.", "SODIR reports gross field investment. It is not operating cost, and it includes facilities, so cost per well is not a drilling cost.", "1 Sm³ o.e. = 6.28981 boe. Investment per produced boe uses production up to the chosen year; per recoverable boe uses the latest recoverable estimate.", "The current year is left out. Reported zeros and negative corrections are kept, and missing years are never filled.", "Your exchange rate is applied to every year. It is not a historical conversion.")];
    }, { keep: true });
    run();
    return holder;
  }

  /** How large finds have been over time, and what is still open. */
  function size(peers, everything, openRows, cat, colourName, name, focus, onpick) {
    const dated = everything.filter((r) => r.discovery_year > 1900 && r.recoverable_oe > 0), run = (rows) => { let sum = 0; return d3.rollups(rows, (v) => d3.sum(v, (r) => r.recoverable_oe), (r) => r.discovery_year).sort((p, q) => p[0] - q[0]).map(([year, v]) => [year, (sum += v)]); };
    const fields = dated.filter((r) => !r.kind), line = run(fields), both = openRows.length ? run(dated.filter((r) => r.kind !== "mine")) : [];
    return [scatter({ title: "Recoverable volume by discovery year", subtitle: `Colour: ${colourName}. Logarithmic scale. Click a field or discovery to put it in focus.`, rows: dated, x: { key: "discovery_year", label: "Discovery year", domain: d3.extent(dated, (r) => r.discovery_year).map((v, i) => v + (i ? 2 : -2)), format: String, say: String }, y: { key: "recoverable_oe", log: true, label: "Recoverable, million Sm³ o.e." }, cat, name, focus, onpick, info: (r) => [r.status, r.operator] }),
      dated.length < everything.length ? el("p", { class: "quiet" }, `${everything.length - dated.length} without a discovery year or volume are left out. UK fields have neither.`) : null,
      openRows.length ? null : el("p", {}, "Open discoveries are not shown yet. ", el("button", { type: "button", class: "act off", onclick: () => { b.extra = [...b.extra, "discoveries"]; benchmarkView(main); } }, "Add open discoveries")),
      el("div", { class: "grid" }, lines({ title: "Volume found over time", subtitle: "Running total by discovery year, fields in the peer group only", height: 360, series: [{ name: "Fields", color: SERIES[0], points: line, width: 2.6 }, ...(both.length ? [{ name: "Fields and open discoveries", color: SERIES[1], points: both, dash: "7 4", width: 2.2 }] : [])], x: { key: "year", label: "Discovery year" }, y: { label: "Million Sm³ o.e." } }),
        spread({ title: `Recoverable volume by ${colourName}`, unit: "Million Sm³ o.e.", rows: everything, value: "recoverable_oe", log: true, cat, name, focus, onpick })),
      how("The peer filters apply here too. By default fields with under three years of production are left out; set Minimum years on production to 0 to include new fields and those under development.", "Volumes are SODIR's latest estimates. A field's whole volume is placed in the year of its first discovery, so satellites found later make early years look larger.", "Open means SODIR's status is in clarification phase, likely but unclarified, or not evaluated. Discoveries without a volume are left out.")];
  }

  function template() { const u = new Blob(["year,oil,gas,water,wells\n2030,0.8,0.3,0.0,3\n2031,2.4,0.9,0.1,6\n2032,2.3,0.9,0.4,6\n2033,1.9,0.8,0.9,6\n"], { type: "text/csv" }); const a = el("a", { href: URL.createObjectURL(u), download: "profile_template.csv" }); a.click(); }
  const method = () => how("The current calendar year is left out because it is incomplete, and so is last year until 1 March, when December has normally been published. Year 1 is the first year that reaches your chosen share of peak production.", "Per-well values divide by producers completed and not yet plugged that year. Wells with no plugging date stay counted, so late-life values can be low.", "Recovery factor is the latest recoverable volume divided by the volume in place. Values above 100% are left out.",
    "1 billion Sm³ of gas counts as 1 million Sm³ o.e. P90 is the low case, exceeded by nine fields in ten, and P10 the high case.", "Formations, drainage strategy, depth and concept are read from SODIR's field descriptions by fixed rules. Where the text says nothing, the value stays empty.");
  load(false);
}

const METRICS = [
  { key: "recoverable_oe", name: "Recoverable", unit: "million Sm³ o.e.", log: true }, { key: "rf_oil", name: "Oil recovery factor", unit: "of oil in place", format: (v) => pct(v) }, { key: "rf_gas", name: "Gas recovery factor", unit: "of gas in place", format: (v) => pct(v) },
  { key: "reserves_per_producer", name: "Recoverable per producer", unit: "million Sm³ o.e.", log: true }, { key: "peak_offtake_pct", name: "Peak offtake", unit: "% of recoverable a year" }, { key: "years_to_peak", name: "Time to peak", unit: "years", format: (v) => fmt(v) },
  { key: "injector_producer_ratio", name: "Injectors per producer", unit: "drilled wells" }, { key: "produced_share_oe", name: "Already produced", unit: "of recoverable", format: (v) => pct(v) }, { key: "cum_water_cut", name: "Lifetime water cut", unit: "of liquid", format: (v) => pct(v) }, { key: "years_on_production", name: "Years on production", unit: "years", format: (v) => fmt(v) }];
