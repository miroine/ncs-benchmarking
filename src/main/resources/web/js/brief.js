/** One A4 page about a field, made to be printed or saved as PDF. */
import { state, el, api, fmt, pct, smart, title, isNumber, into, warnings, note } from "./util.js";
import { bars, SERIES } from "./charts.js";
import { shelfMap, short } from "./shelfmap.js";
import { outcomes, outcomeTable } from "./analogues.js";

const WIDTH = 718;       // A4 less 10 mm margins, at 96 pixels an inch
const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Long source texts stop after two lines, so the page stays one page. */
const clamp = (text) => (text ? el("div", { class: "clamp" }, text) : null);

export function brief(d) {
  const holder = el("div");
  into(holder, () => Promise.all([api("analogues", { name: d.name }).catch((e) => ({ failed: e.message })), api("surroundings", { name: d.name }).catch((e) => ({ failed: e.message }))]), ([like, around]) => {
    const m = d.master || {}, f = d.fact || {}, top = like.fields?.slice(0, 10) ?? [], t = around.trend || {}, last = d.annual.filter((r) => r.year < state.meta.year && r.oe > 0).at(-1), name = title(d.name);
    const compare = like.target ? outcomes(like.target, top).slice(0, 6) : [];
    const rf = compare.find((o) => o.key === (m.recoverable_gas > m.recoverable_oil ? "rf_gas" : "rf_oil"));
    const words = [
      `${name} is ${/^[aeiou]/i.test(m.hc_type) ? "an" : "a"} ${title(m.hc_type).toLowerCase().replace("/", " and ")} field in the ${title(m.area)}${m.operator ? `, operated by ${m.operator}` : ""}.`,
      m.start_year ? `Production began in ${m.start_year} and peaked in ${m.peak_year} at ${smart(m.peak_oe)} million Sm³ o.e. a year.` : null,
      last && isNumber(m.produced_share_oe) ? `By now ${pct(Math.min(1, m.produced_share_oe))} of the recoverable volume is produced, and ${last.year} gave ${smart(last.oe)} million Sm³ o.e.` : null,
      rf && isNumber(rf.mine) ? `Its ${rf.name.toLowerCase()} of ${rf.show(rf.mine)} compares with a median of ${rf.show(rf.median)} among its closest analogues.` : null].filter(Boolean).join(" ");
    const number = (label, value, unit) => el("div", {}, el("dt", {}, label), el("dd", {}, value), el("small", {}, unit));
    const rows = (items) => el("table", { class: "facts" }, el("tbody", {}, items.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== "—").map(([k, v]) => el("tr", {}, el("th", { scope: "row" }, k), el("td", {}, v)))));
    const span = (a, b) => (!isNumber(a) ? null : !isNumber(b) || a === b ? `${fmt(a)} m` : `${fmt(a)} to ${fmt(b)} m`), stated = (v) => (v === "Not stated" ? null : v);
    const near = around.nearby ?? [];
    const sheet = el("article", { class: "sheet", "data-theme": "light" },
      el("header", {}, el("div", {}, el("h2", {}, name), el("p", {}, [m.status, m.operator, title(m.area)].filter(Boolean).join(", "))), el("p", {}, "Field brief", el("br"), new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }))),
      state.meta.demo ? el("p", { class: "invented" }, "Demo data. Every name and number is invented.") : null,
      el("p", { class: "words" }, words),
      el("dl", {}, number("Recoverable", smart(m.recoverable_oe), "million Sm³ o.e."), number("Remaining", smart(m.remaining_oe), "million Sm³ o.e."), number("In place", smart(m.inplace_oe), "million Sm³ o.e."), number("Oil recovery", pct(m.rf_oil), "recoverable ÷ in place"), number("Producers", fmt(m.producers_active), `active, ${fmt(m.producers_drilled)} drilled`), number("Injectors", fmt(m.injectors_active), `active, ${fmt(m.injectors_drilled)} drilled`)),
      el("div", { class: "two" },
        bars({ title: "Annual production", subtitle: "Million Sm³ o.e. NGL as liquid volume. Latest year incomplete.", height: 196, rows: d.annual, keys: [{ key: "oil", name: "Oil", color: SERIES[0] }, { key: "gas", name: "Gas", color: SERIES[1] }, { key: "condensate", name: "Condensate", color: SERIES[3] }, { key: "ngl", name: "NGL", color: SERIES[2] }] }),
        around.target ? shelfMap({ title: "Location", subtitle: "Platforms with processing and open discoveries", target: around.target, name, outlines: around.outlines, hosts: around.facilities, nearby: near, radius: 40, height: 196 }) : note(around.failed ?? "SODIR has no outline for this field.")),
      el("div", { class: "two" },
        el("section", {}, el("h3", {}, "Development"), rows([["Discovered", f.discovery_year], ["Plan approved", f.pdo_year], ["Concept", (f.concept || []).join(", ")], ["Water depth", span(f.water_depth_min_m, f.water_depth_max_m)], ["Oil export", clamp(stated(f.liquids_export_route))], ["Gas export", clamp(stated(f.gas_export_route))]])),
        el("section", {}, el("h3", {}, "Reservoir"), rows([["Formations", clamp((f.formations || []).join(", "))], ["Age", (f.ages || []).join(", ")], ["Lithology", (f.lithology || []).join(", ")], ["Depth", span(f.depth_min_m, f.depth_max_m)], ["Drainage", stated(f.drainage_strategy)], ["Pressure and temperature", isNumber(m.pressure_bar) ? `${fmt(m.pressure_bar)} bar, ${fmt(m.temperature_c)} °C (${String(m.pt_confidence ?? "").toLowerCase()})` : null]]))),
      el("section", {}, el("h3", {}, "Against its closest analogues"), top.length ? [el("p", { class: "small" }, `${list(top.slice(0, 5).map((r) => `${title(r.name)} (${pct(r.match)})`))} match best. Orange: ${name}. Black line: median of the closest ${top.length}.`), outcomeTable(d.name, compare, true)] : el("p", { class: "small" }, like.failed ?? "Too little is published to find analogues.")),
      el("div", { class: "two" },
        el("section", {}, el("h3", {}, "As a host"), rows([["Processing platforms", (around.facilities ?? []).map((h) => title(h.facility)).join(", ") || "None listed by SODIR"].map((v, i) => (i ? clamp(v) : v)), ["Gas, latest full year", isNumber(t.gas_share) ? `${pct(t.gas_share)} of its best year` : null], ["Liquids with water", isNumber(t.liquids_share) ? `${pct(t.liquids_share)} of its best year` : null], ["Reserves left", isNumber(t.years_left) ? `${fmt(t.years_left, 1)} years at the latest rate` : null]])),
        el("section", {}, el("h3", {}, "Open discoveries within 40 km"), near.length ? el("table", { class: "facts" }, el("tbody", {}, near.slice(0, 5).map((r) => el("tr", {}, el("th", { scope: "row" }, short(r.name)), el("td", {}, `${fmt(r.km)} km`), el("td", {}, isNumber(r.oe) ? `${smart(r.oe)} million Sm³ o.e.` : "no estimate yet"))), near.length > 5 ? el("tr", {}, el("td", { colSpan: 3 }, `and ${near.length - 5} more`)) : null)) : el("p", { class: "small" }, "None."))),
      el("footer", {}, "Source: SODIR FactPages and FactMaps. Reservoir and development facts are read from SODIR's texts by fixed rules. Room on a host is a hint from public production, not a capacity. For screening only."));
    const fit = el("div", { class: "fit" }, sheet), scale = () => { const w = fit.clientWidth; if (w) sheet.style.setProperty("--zoom", Math.min(1, w / WIDTH)); };
    new ResizeObserver(scale).observe(fit);
    return [warnings([...(like.warnings ?? []), ...(around.warnings ?? [])]), el("div", { class: "row sheettools" }, el("button", { type: "button", class: "act", onclick: () => window.print() }, "Print or save as PDF"), el("span", { class: "quiet" }, "One A4 page. In the print window, choose Save as PDF to keep a copy.")), fit];
  });
  return holder;
}
