/** Tieback screening: every open discovery against its nearest platform, then one discovery or map point against all hosts around it. */
import { state, el, api, fmt, pct, smart, title, isNumber, into, note, warnings, how, table, select, numberInput, check, many, kpis, link } from "./util.js";
import { categories, scatter } from "./charts.js";
import { shelfMap, short } from "./shelfmap.js";
import { go } from "./app.js";

const d3 = window.d3;
const pick = { unlikely: false, fluid: [], area: [], reach: null, radius: 60, at: { fluid: "OIL", oe: null } };
const SYSTEM = { gas: "gas", liquids: "liquids including water", oe: "oil equivalent" };
const phase = (t) => (t ? title(t).replace(/\/(\p{L})/gu, (_, c) => " and " + c.toLowerCase()) : "Not stated");
const print = () => el("button", { type: "button", class: "act off", onclick: () => window.print() }, "Print or save as PDF");
const opener = (d) => el("button", { type: "button", class: "name", onclick: () => { scrollTo(0, 0); go({ space: "tieback", target: String(d.id) }); } }, d.name);
const fieldName = (n) => (n ? el("button", { type: "button", class: "name", onclick: () => { scrollTo(0, 0); go({ space: "fields", db: "NCS", field: n, section: "overview" }); } }, title(n)) : "—");

export function tiebackView(main) { return state.target ? one(main) : list(main); }

// ---------------------------------------------------------------- all open discoveries

function list(main) {
  const body = el("div");
  main.replaceChildren(el("h1", {}, "Where could it tie back?"), body);
  const load = () => into(body, () => api("discoveries", { unlikely: pick.unlikely }), (d) => {
    const holder = el("div"), all = d.discoveries, values = (k) => [...new Set(all.map((r) => r[k]).filter(Boolean))].sort();
    const draw = () => {
      const rows = all.filter((r) => (!pick.fluid.length || pick.fluid.includes(r.hc_type)) && (!pick.area.length || pick.area.includes(r.area)) && (!isNumber(pick.reach) || r.host_km <= pick.reach)).sort((a, b) => (b.oe ?? -1) - (a.oe ?? -1));
      const sized = rows.filter((r) => isNumber(r.oe)), total = d3.sum(sized, (r) => r.oe), close = sized.filter((r) => r.host_km <= 30);
      holder.replaceChildren(
        el("p", { class: "lead" }, rows.length ? `${rows.length} open discoveries hold ${smart(total)} million Sm³ o.e. in SODIR's estimates. ${close.length} of them, with ${smart(d3.sum(close, (r) => r.oe))} million Sm³ o.e., lie within 30 km of a processing platform.` : "No open discovery matches these filters."),
        scatter({ title: "Size against distance to the nearest processing platform", subtitle: "Select a discovery to screen its hosts", rows: sized.filter((r) => r.oe > 0), x: { key: "host_km", root: true, label: "Distance, km", say: (v) => `${fmt(v)} km` }, y: { key: "oe", label: "Recoverable, million Sm³ o.e.", log: true, say: (v) => `${smart(v)} million Sm³ o.e.` },
          cat: categories(rows, "hc_type"), name: (r) => short(r.name), focus: () => false, info: (r) => [r.status, r.operator, `Nearest: ${title(r.facility)}`], onpick: (r) => { scrollTo(0, 0); go({ target: String(r.id) }); } }),
        table("Open discoveries", rows, { limit: 60, columns: ["name", "oe", "hc_type", "host_km", "host", "status", "year", "operator", "area", "resource_class"], cells: { name: opener, host: (r) => title(r.host), hc_type: (r) => phase(r.hc_type), oe: (r) => smart(r.oe) } }));
    };
    draw();
    return [warnings(d.warnings), el("div", { class: "controls" }, many("Hydrocarbon phase", values("hc_type").map((v) => [v, phase(v)]), pick.fluid, (v) => { pick.fluid = v; draw(); }), many("Area", values("area"), pick.area, (v) => { pick.area = v; draw(); }), numberInput("Nearest platform within, km", pick.reach, (v) => { pick.reach = v; draw(); }, { min: 1, max: 500 }),
      check("Include those SODIR calls unlikely", pick.unlikely, (v) => { pick.unlikely = v; load(); })), holder,
      how("Open means SODIR's status is: in clarification phase, likely but unclarified, or not evaluated.", "Discoveries whose resources SODIR counts in another discovery are left out, so volumes are not counted twice.", "Volumes are SODIR's latest official estimates. Some new discoveries have none yet; they are in the table but not in the chart.", "Distance runs from the middle of the discovery outline to the nearest surface facility in service that SODIR lists with processing.", "To screen any other place, open a field's map, select a point and choose Screen a tieback.")];
  });
  load();
}

// ---------------------------------------------------------------- one discovery or point

function one(main) {
  const body = el("div"), point = state.target.includes(","), [lon, lat] = state.target.split(",").map(Number);
  const head = el("h1", {}, point ? "Tieback from this point" : "Tieback screening");
  main.replaceChildren(el("p", { class: "back" }, el("button", { type: "button", class: "plain", onclick: () => go({ target: null }) }, "← All open discoveries")), head, body);
  const load = () => into(body, () => api("tieback", { radius: pick.radius, ...(point ? { lon, lat, fluid: pick.at.fluid, oe: pick.at.oe } : { id: Number(state.target) }) }), (d) => {
    const t = d.target, hosts = d.hosts, near = [...hosts].sort((a, b) => a.km - b.km)[0], name = point ? "Your point" : short(t.name), cluster = d3.sum(d.nearby, (r) => r.oe);
    if (!point) { head.textContent = t.name; document.title = `${short(t.name)} | ncs-benchmarking`; }
    const share = (h) => (isNumber(h.room) ? pct(1 - h.room) : null);
    const lead = !hosts.length ? `No processing platform lies within ${fmt(d.radius)} km. Widen the search, or look at a stand-alone development.`
      : `The nearest processing platform is ${title(near.facility)}, ${fmt(near.km)} km away.${share(near) ? ` Its field last produced ${share(near)} of its best year for ${SYSTEM[d.system]}.` : ""}${hosts[0] !== near ? ` ${title(hosts[0].facility)} screens best at ${fmt(hosts[0].km)} km.` : ""}`;
    const bar = (v, text, label) => el("div", { class: "meter" }, el("span", {}, label), el("i", {}, isNumber(v) ? el("b", { style: `width:${Math.round(100 * Math.max(0, Math.min(1, v)))}%` }) : null), el("em", {}, text));
    const cards = hosts.slice(0, 6).map((h, i) => el("li", {},
      el("header", {}, el("strong", {}, `${i + 1}. ${title(h.facility)}`), el("span", { class: "score", title: "Screening score" }, fmt(100 * h.score))),
      el("p", { class: "quiet" }, [h.field ? `${title(h.field)} field` : "Field outside SODIR's production data", title(h.kind), isNumber(h.water_depth_m) ? `${fmt(h.water_depth_m)} m water` : null, h.same_operator ? "same operator" : h.operator].filter(Boolean).join(", ")),
      bar(1 - h.km / d.radius, `${fmt(h.km)} km`, "Distance"),
      bar(h.room, isNumber(h.room) ? `${pct(h.room)} below its best year` : "Not public", "Room"),
      bar(isNumber(h.years_left) ? h.years_left / 10 : null, isNumber(h.years_left) ? `${fmt(h.years_left, h.years_left < 10 ? 1 : 0)} years at today's rate` : "Not public", "Reserves left"),
      h.facilities.length ? el("p", { class: "quiet" }, `Also in this field: ${h.facilities.map(title).join(", ")}`) : null));
    const flat = hosts.map(({ facilities, ...h }) => ({ ...h, other_facilities: facilities.join("; ") }));
    return [warnings(d.warnings), el("p", { class: "lead" }, lead),
      point ? null : kpis([["Recoverable", smart(t.oe), "million Sm³ o.e."], ["Phase", phase(t.hc_type)], ["Discovered", t.year ? String(t.year) : "—"], ["Open discoveries nearby", fmt(d.nearby.length), cluster ? `${smart(cluster)} million Sm³ o.e. more within ${fmt(Math.min(d.radius, 25))} km` : `within ${fmt(Math.min(d.radius, 25))} km`]]),
      point ? null : el("p", { class: "quiet" }, [t.status, t.operator, isNumber(t.oil) ? `Oil ${smart(t.oil)} million Sm³, gas ${smart(t.gas)} billion Sm³` : null].filter(Boolean).join(". "), ". ", t.page ? link(t.page, "SODIR fact page") : null),
      el("div", { class: "controls" }, select("Search within", [[20, "20 km"], [40, "40 km"], [60, "60 km"], [100, "100 km"], [150, "150 km"]], pick.radius, (v) => { pick.radius = v; load(); }),
        point ? [select("Phase", [["OIL", "Oil"], ["OIL/GAS", "Oil and gas"], ["GAS", "Gas"], ["GAS/CONDENSATE", "Gas and condensate"]], pick.at.fluid, (v) => { pick.at.fluid = v; load(); }), numberInput("Recoverable, million Sm³ o.e.", pick.at.oe, (v) => { pick.at.oe = v; load(); }, { min: .1 })] : null, print()),
      el("div", { class: "split" }, shelfMap({ title: t.name ? "Hosts around the discovery" : "Hosts around your point", subtitle: "Dashed lines run to the best three hosts. Straight lines, not pipeline routes.", target: { ...t, name: undefined }, name, outlines: d.outlines, hosts, nearby: d.nearby, radius: d.radius, ties: 3, height: 520, onpick: (p) => go({ space: "fields", db: "NCS", field: p.field, section: "overview" }) }),
        hosts.length ? el("ol", { class: "hosts" }, cards) : null),
      hosts.length ? table("Possible hosts", flat, { columns: ["facility", "field", "km", "score", "room", "last_year", "years_left", "remaining_oe", "water_depth_m", "startup", "design_life", "operator"], percent: ["room", "score"], cells: { facility: (r) => title(r.facility), field: (r) => fieldName(r.field), startup: (r) => (r.startup ? String(r.startup) : "—"), km: (r) => fmt(r.km, 1) } }) : null,
      d.nearby.length ? table("Open discoveries nearby", d.nearby, { columns: ["name", "km", "oe", "hc_type", "status", "operator"], cells: { name: opener, hc_type: (r) => phase(r.hc_type), km: (r) => fmt(r.km, 1) } }) : null,
      d.alike.length ? table("Fields of similar size and phase", d.alike, { columns: ["name", "match", "recoverable_oe", "hc_type", "km", "concept_text", "drainage_strategy", "rf_oe", "years_to_peak", "producers_drilled"], percent: ["match", "rf_oe"], cells: { name: (r) => fieldName(r.name), hc_type: (r) => phase(r.hc_type), km: (r) => fmt(r.km) } }) : null,
      note("Room is a hint, not a capacity. It compares the host field's latest full year with its best year. Capacity taken by other fields already tied in, planned infill wells, contracts and weight limits are not public. Ask the host operator."),
      how("The score is 40% distance, 35% room and 25% reserves left, each from 0 to 1. Distance reaches 0 at the edge of the search, and reserves left reach 1 at 10 years. Values that are not public count as 0.",
        `For a gas discovery, room is read from the host's gas. For oil it is read from oil, condensate and water together, because water often fills an old host. Here it uses ${SYSTEM[d.system]}.`,
        "Reserves left is SODIR's remaining volume for the host field divided by its latest full year. Good reserves on the host mean it will probably still be there.",
        "Operator, water depth and facility age are shown but not scored.", "Similar fields match at least 50% on size, phase and distance. Only those are compared, because SODIR publishes no reservoir description for discoveries.")];
  }, { keep: true });
  load();
}
