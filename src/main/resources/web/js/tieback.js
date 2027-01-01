/** Tieback screening: every open discovery against its nearest platform, then one discovery or map point against all hosts around it. */
import { state, el, api, fmt, pct, smart, title, isNumber, into, note, warnings, how, table, select, numberInput, check, many, kpis, link } from "./util.js";
import { categories, scatter } from "./charts.js";
import { shelfMap, short } from "./shelfmap.js";
import { deck, assumptions, billion, plain, breakevenText, rangeText, chanceText, priceText, costs, ranges, swings, published, valueNotes, scales, scale } from "./value.js";
import { go } from "./app.js";

const d3 = window.d3;
const pick = { unlikely: false, fluid: [], area: [], reach: null, chart: "breakeven", rank: "breakeven", radius: 60, at: { fluid: "OIL", oe: null }, with: null, jointHost: null, of: null };
const SYSTEM = { gas: "gas", liquids: "liquids including water", oe: "oil equivalent" };
const phase = (t) => (t ? title(t).replace(/\/(\p{L})/gu, (_, c) => " and " + c.toLowerCase()) : "Not stated");
const print = () => el("button", { type: "button", class: "act off", onclick: () => window.print() }, "Print or save as PDF");
const opener = (d, text = d.name) => el("button", { type: "button", class: "name", onclick: () => { scrollTo(0, 0); go({ space: "tieback", target: String(d.id) }); } }, text);
const fieldName = (n) => (n ? el("button", { type: "button", class: "name", onclick: () => { scrollTo(0, 0); go({ space: "fields", db: "NCS", field: n, section: "overview" }); } }, title(n)) : "—");

export function tiebackView(main) { return state.target ? one(main) : list(main); }

// ---------------------------------------------------------------- all open discoveries

function list(main) {
  const body = el("div");
  const panel = assumptions(() => load());
  main.replaceChildren(el("h1", {}, "Where could it tie back?"), scales(() => load()), panel, body);
  const load = () => into(body, () => api("discoveries", { unlikely: pick.unlikely, profiles: true, deck }), (d) => {
    panel.show(d);
    const holder = el("div"), all = d.discoveries, values = (k) => [...new Set(all.map((r) => r[k]).filter(Boolean))].sort();
    const draw = () => {
      const rows = all.filter((r) => (!pick.fluid.length || pick.fluid.includes(r.hc_type)) && (!pick.area.length || pick.area.includes(r.area)) && (!isNumber(pick.reach) || r.host_km <= pick.reach)).sort((a, b) => (b.oe ?? -1) - (a.oe ?? -1));
      for (const r of all) { r.breakeven_oil = isNumber(r.breakeven) ? r.breakeven * d.deck.oil : null; r.range = rangeText(r, d.deck).replace(/ USD per bbl/, "") || null; }
      const sized = rows.filter((r) => isNumber(r.oe) && r.oe > 0), pays = sized.filter((r) => r.breakeven < 1), byValue = pick.chart === "breakeven";
      holder.replaceChildren(
        el("p", { class: "lead" }, rows.length ? `${rows.length} open discoveries hold ${smart(d3.sum(sized, (r) => r.oe))} million Sm³ o.e. ${scale("volume") === 1 ? "in SODIR's estimates" : `at ${pct(scale("volume"))} of SODIR's estimates`}. In this rough case ${pays.length} of them, with ${smart(d3.sum(pays, (r) => r.oe))} million Sm³ o.e., break even below ${priceText(d.deck)}.` : "No open discovery matches these filters."),
        scatter({ title: byValue ? "Size against breakeven on the best host" : "Size against distance to the nearest processing platform", subtitle: byValue ? `Oil price that makes after-tax value zero, with gas moved by the same share. Left of the line pays at ${plain(d.deck.oil)} USD per bbl. Select a discovery to see its hosts.` : "Select a discovery to screen its hosts", rows: byValue ? sized.filter((r) => r.breakeven <= 3) : sized,
          x: byValue ? { key: "breakeven_oil", label: "Breakeven, USD per bbl", format: (v) => fmt(v), say: (v) => `${fmt(v)} USD per bbl` } : { key: "host_km", root: true, label: "Distance, km", say: (v) => `${fmt(v)} km` }, y: { key: "oe", label: "Recoverable, million Sm³ o.e.", log: true, say: (v) => `${smart(v)} million Sm³ o.e.` },
          refs: byValue && sized.length ? [{ name: "Assumed oil price", points: [[d.deck.oil, d3.min(sized, (r) => r.oe) / 10], [d.deck.oil, d3.max(sized, (r) => r.oe) * 10]] }] : [],
          cat: categories(rows, "hc_type"), name: (r) => short(r.name), focus: () => false, info: (r) => [r.status, r.operator, r.best_host ? `Best value on ${title(r.best_host)}, ${fmt(r.best_km)} km` : `Nearest: ${title(r.facility)}`, isNumber(r.capex) ? `Investment ${billion(r.capex)} billion NOK` : null].filter(Boolean), onpick: (r) => { scrollTo(0, 0); go({ target: String(r.id) }); } }),
        byValue && sized.some((r) => !(r.breakeven <= 3)) ? el("p", { class: "quiet" }, `Not in the chart: ${sized.filter((r) => !(r.breakeven <= 3)).map((r) => short(r.name)).join(", ")}. They need more than three times the assumed prices, or their hosts give too little room.`) : null,
        together(d.groups, new Set(rows.map((r) => r.id)), all),
        table("Open discoveries", rows, { limit: 60, columns: ["name", "oe", "breakeven_oil", "range", "chance", "npv", "capex", "wells", "best_host", "best_km", "check_first", "host_km", "hc_type", "status", "year", "operator", "area", "resource_class"], cells: { name: opener, chance: (r) => chanceText(r.chance), check_first: (r) => r.flags?.[0] ?? "—", best_host: (r) => (r.best_host ? title(r.best_host) : "—"), hc_type: (r) => phase(r.hc_type), oe: (r) => smart(r.oe), breakeven_oil: (r) => (isNumber(r.breakeven_oil) ? fmt(r.breakeven_oil) : "—"), npv: (r) => billion(r.npv), capex: (r) => billion(r.capex), wells: (r) => (isNumber(r.wells) ? fmt(r.wells) : "—"), best_km: (r) => (isNumber(r.best_km) ? fmt(r.best_km) : "—"), host_km: (r) => (isNumber(r.host_km) ? fmt(r.host_km) : "—") } }));
    };
    draw();
    return [warnings(d.warnings), el("div", { class: "controls" }, select("Chart shows", [["breakeven", "Breakeven"], ["distance", "Distance"]], pick.chart, (v) => { pick.chart = v; draw(); }), many("Hydrocarbon phase", values("hc_type").map((v) => [v, phase(v)]), pick.fluid, (v) => { pick.fluid = v; draw(); }), many("Area", values("area"), pick.area, (v) => { pick.area = v; draw(); }), numberInput("Nearest platform within, km", pick.reach, (v) => { pick.reach = v; draw(); }, { min: 1, max: 500 }),
      check("Include those SODIR calls unlikely", pick.unlikely, (v) => { pick.unlikely = v; load(); })), holder, published(d.published, d.year, d.deck.cost_growth),
      how("Open means SODIR's status is: in clarification phase, likely but unclarified, or not evaluated.", "Discoveries whose resources SODIR counts in another discovery are left out, so volumes are not counted twice.", "Volumes are SODIR's latest official estimates. Some new discoveries have none yet; they are in the table but not in the chart.", "Distance runs from the middle of the discovery outline to the nearest surface facility in service that SODIR lists with processing.", "Each discovery is valued on every host within 60 km, or on its nearest one if none is that near. The table shows the host with the lowest breakeven among those whose room can be read from public data, and the others only when there is no such host. Value and investment are in billion NOK.", ...valueNotes, "To screen any other place, open a field's map, select a point and choose Screen a tieback.")];
  });
  load();
}

/** Neighbours that are worth more as one project, best first. */
function together(groups, shown, all) {
  const rows = (groups ?? []).filter((g) => g.members.some((m) => shown.has(m.id))), byId = new Map(all.map((r) => [r.id, r]));
  if (!rows.length) return null;
  const paid = rows.filter((g) => g.npv > 0 && g.members.some((m) => !(m.npv_alone > 0)));
  return el("section", {}, el("h2", {}, "Better together"), el("p", {}, `${rows.length} ${rows.length === 1 ? "group" : "groups"} of neighbours within 25 km ${rows.length === 1 ? "is" : "are"} worth more as one project with a shared line and host work.${paid.length ? ` ${rows.length === 1 ? "It brings" : `${paid.length} of them ${paid.length === 1 ? "brings" : "bring"}`} in at least one discovery that does not pay alone.` : ""} Open a discovery to change the partners.`),
    table("Joint projects", rows.map((g) => ({ ...g, legs: undefined, flags: g.flags[0] ?? null })), { columns: ["members", "facility", "oe", "km", "capex", "breakeven_oil", "npv", "npv_apart", "gain", "flags"], csv: rows.map((g) => ({ discoveries: g.members.map((m) => m.name).join("; "), host: g.facility, oe: g.oe, km: g.km, wells: g.wells, capex_mnok: g.capex, breakeven_usd_bbl: g.breakeven_oil, npv_mnok: g.npv, each_alone_mnok: g.npv_apart, gain_mnok: g.gain })),
      cells: { members: (g) => el("span", { class: "names" }, g.members.map((m) => opener(byId.get(m.id) ?? m, short(m.name)))), facility: (g) => title(g.facility), oe: (g) => smart(g.oe), km: (g) => fmt(g.km), capex: (g) => billion(g.capex), breakeven_oil: (g) => (isNumber(g.breakeven_oil) ? fmt(g.breakeven_oil) : "—"), npv: (g) => billion(g.npv), npv_apart: (g) => billion(g.npv_apart), gain: (g) => billion(g.gain) } }));
}

/** One discovery with the neighbours the reader ticks, or the best set the app finds. */
function jointly(d, name, load) {
  const j = d.joint;
  if (!j) return null;
  const others = j.members.slice(1), picked = new Set(others.map((m) => m.id)), auto = pick.with === null, self = j.members[0], better = j.gain > 1;
  const names = others.map((m) => short(m.name)), said = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const text = !others.length ? (auto ? "No neighbour makes the project worth more in this rough case. Tick one to see what it would do." : "Tick a neighbour to see what it would do.")
    : `${name} with ${said} on ${title(j.facility)}: worth ${billion(j.npv)} billion NOK as one project, against ${billion(j.npv_apart)} if each ${better ? "goes" : "went"} alone. ${isNumber(j.breakeven_oil) ? `Breakeven is ${fmt(j.breakeven_oil)} USD per bbl.` : ""}${j.npv < 0 ? " It still does not pay at the assumed prices." : ""}`;
  const redo = (v) => { pick.with = v; load(); };
  return el("section", { class: "joint" }, el("h2", {}, "Develop it with its neighbours"), el("p", { class: "lead" }, text),
    el("div", { class: "controls" }, select("On host", [[null, "Best host"], ...j.hosts.map((h) => [h, title(h)])], pick.jointHost, (v) => { pick.jointHost = v; load(); })),
    el("div", { class: "partners", role: "group", "aria-label": "Neighbours in the project" }, j.choices.map((c) => check(`${short(c.name)}, ${fmt(c.km)} km, ${smart(c.oe)} million Sm³ o.e.`, picked.has(c.id), (on) => { on ? picked.add(c.id) : picked.delete(c.id); redo([...picked]); }))),
    auto ? null : el("button", { type: "button", class: "plain", onclick: () => redo(null) }, "Back to the best set"),
    others.length ? [kpis([["Gain from joining", billion(j.gain), "billion NOK after tax"], ["Joint breakeven", isNumber(j.breakeven_oil) ? fmt(j.breakeven_oil) : "—", `USD per bbl, ${rangeText(j, d.deck).replace(" USD per bbl", "")} low to high`], ["Chance it pays", chanceText(j.chance)], ["Investment", billion(j.capex), `billion NOK, ${fmt(j.wells)} wells, ${fmt(j.km)} km of line`]]),
      table("What each discovery brings", j.members, { columns: ["name", "oe", "hc_type", "npv_alone", "adds"], cells: { name: (m) => (m.id >= 0 && m !== self ? opener(m) : m.name ?? name), hc_type: (m) => phase(m.hc_type), oe: (m) => smart(m.oe), npv_alone: (m) => billion(m.npv_alone), adds: (m) => billion(m.adds) } }),
      j.flags.length ? el("ul", { class: "flags" }, j.flags.map((f) => el("li", {}, f))) : null] : null);
}

// ---------------------------------------------------------------- one discovery or point

function one(main) {
  const body = el("div"), point = state.target.includes(","), [lon, lat] = state.target.split(",").map(Number);
  const head = el("h1", {}, point ? "Tieback from this point" : "Tieback screening");
  main.replaceChildren(el("p", { class: "back" }, el("button", { type: "button", class: "plain", onclick: () => go({ target: null }) }, "← All open discoveries")), head, body);
  if (pick.of !== state.target) Object.assign(pick, { of: state.target, with: null, jointHost: null });
  const panel = assumptions(() => load());
  head.after(scales(() => load()), panel);
  const load = () => into(body, () => api("tieback", { deck, radius: pick.radius, ...(pick.with ? { with: pick.with } : {}), ...(pick.jointHost ? { jointHost: pick.jointHost } : {}), ...(point ? { lon, lat, fluid: pick.at.fluid, oe: pick.at.oe } : { id: Number(state.target) }) }), (d) => {
    panel.show(d);
    const t = d.target, gas = d.system === "gas", rank = d.hosts.some((h) => isNumber(h.breakeven)) ? pick.rank : "score";
    const hosts = [...d.hosts].sort((a, b) => (rank === "breakeven" ? (b.room_known === true) - (a.room_known === true) || (a.breakeven ?? 1e9) - (b.breakeven ?? 1e9) || b.score - a.score : rank === "km" ? a.km - b.km : b.score - a.score)), top = hosts.find((h) => isNumber(h.breakeven)), pays = top && top.breakeven < 1, near = [...hosts].sort((a, b) => a.km - b.km)[0], name = point ? "Your point" : short(t.name), cluster = d3.sum(d.nearby, (r) => r.oe);
    if (!point) { head.textContent = t.name; document.title = `${short(t.name)} | ncs-benchmarking`; }
    const share = (h) => (isNumber(h.room) ? pct(1 - h.room) : null);
    const lead = !hosts.length ? `No processing platform lies within ${fmt(d.radius)} km. Widen the search, or look at a stand-alone development.`
      : `The nearest processing platform is ${title(near.facility)}, ${fmt(near.km)} km away.${share(near) ? ` Its field last produced ${share(near)} of its best year for ${SYSTEM[d.system]}.` : ""}${top ? ` The lowest breakeven is ${breakevenText(top)} on ${title(top.facility)}, ${pays ? "below" : "above"} the assumed ${plain(d.deck.oil)}.${gas ? ` That goes with a gas price of ${top.breakeven_gas.toFixed(2)} NOK per Sm³.` : ""}` : ""}`;
    const bar = (v, text, label) => el("div", { class: "meter" }, el("span", {}, label), el("i", {}, isNumber(v) ? el("b", { style: `width:${Math.round(100 * Math.max(0, Math.min(1, v)))}%` }) : null), el("em", {}, text));
    const cards = hosts.slice(0, 6).map((h, i) => el("li", {},
      el("header", {}, el("strong", {}, `${i + 1}. ${title(h.facility)}`), el("span", { class: "score" }, isNumber(h.breakeven) ? breakevenText(h) : "No value")),
      el("p", { class: "quiet" }, [h.field ? `${title(h.field)} field` : "Field outside SODIR's production data", title(h.kind), isNumber(h.water_depth_m) ? `${fmt(h.water_depth_m)} m water` : null, h.same_operator ? "same operator" : h.operator].filter(Boolean).join(", ")),
      bar(1 - h.km / d.radius, `${fmt(h.km)} km`, "Distance"),
      bar(h.room, isNumber(h.room) ? `${pct(h.room)} below its best year` : "Not public", "Room"),
      bar(isNumber(h.years_left) ? h.years_left / 10 : null, isNumber(h.years_left) ? `${fmt(h.years_left, h.years_left < 10 ? 1 : 0)} years at today's rate` : "Not public", "Reserves left"),
      isNumber(h.capex) ? el("p", { class: "worth" }, `Investment ${billion(h.capex)} billion NOK. ${isNumber(h.npv) ? `After-tax value ${billion(h.npv)}. Breakeven ${rangeText(h, d.deck) || "above ten times the assumed prices"} from low to high. Chance it pays: ${chanceText(h.chance)}.` : ""}`) : null,
      (h.flags || []).length ? el("ul", { class: "flags" }, h.flags.map((f) => el("li", {}, f))) : null,
      h.facilities.length ? el("p", { class: "quiet" }, `Also in this field: ${h.facilities.map(title).join(", ")}`) : null));
    const flat = hosts.map(({ facilities, swings, flags, ...h }) => ({ ...h, other_facilities: facilities.join("; "), notes: (flags || []).join(" ") }));
    return [warnings(d.warnings), el("p", { class: "lead" }, lead),
      point ? null : kpis([["Recoverable", smart(t.oe), isNumber(t.oe_source) ? `million Sm³ o.e., SODIR says ${smart(t.oe_source)}` : "million Sm³ o.e."], ["Phase", phase(t.hc_type)], ["Discovered", t.year ? String(t.year) : "—"], ["Open discoveries nearby", fmt(d.nearby.length), cluster ? `${smart(cluster)} million Sm³ o.e. more within ${fmt(Math.min(d.radius, 25))} km` : `within ${fmt(Math.min(d.radius, 25))} km`]]),
      point ? null : el("p", { class: "quiet" }, [t.status, t.operator, isNumber(t.oil) ? `Oil ${smart(t.oil)} million Sm³, gas ${smart(t.gas)} billion Sm³` : null].filter(Boolean).join(". "), ". ", t.page ? link(t.page, "SODIR fact page") : null),
      el("div", { class: "controls" }, select("Search within", [[20, "20 km"], [40, "40 km"], [60, "60 km"], [100, "100 km"], [150, "150 km"]], pick.radius, (v) => { pick.radius = v; load(); }), select("Rank hosts by", [["breakeven", "Breakeven"], ["score", "Screening score"], ["km", "Distance"]], pick.rank, (v) => { pick.rank = v; load(); }),
        point ? [select("Phase", [["OIL", "Oil"], ["OIL/GAS", "Oil and gas"], ["GAS", "Gas"], ["GAS/CONDENSATE", "Gas and condensate"]], pick.at.fluid, (v) => { pick.at.fluid = v; load(); }), numberInput("Recoverable, million Sm³ o.e.", pick.at.oe, (v) => { pick.at.oe = v; load(); }, { min: .1 })] : null, print()),
      el("div", { class: "split" }, shelfMap({ title: t.name ? "Hosts around the discovery" : "Hosts around your point", subtitle: "Dashed lines run to the best three hosts. Straight lines, not pipeline routes.", target: { ...t, name: undefined }, name, outlines: d.outlines, hosts, nearby: d.nearby, radius: d.radius, ties: 3, legs: d.joint?.members.length > 1 ? d.joint.legs : [], height: 520, onpick: (p) => go({ space: "fields", db: "NCS", field: p.field, section: "overview" }) }),
        hosts.length ? el("ol", { class: "hosts" }, cards) : null),
      top ? [el("div", { class: "grid" }, ranges(hosts, (h) => title(h.facility), d.deck), swings(top, title(top.facility))), costs(hosts, (h) => title(h.facility))] : hosts.length && !isNumber(t.oe) ? note(point ? "Enter a recoverable volume above to see cost and breakeven." : "SODIR gives no volume for this discovery yet, so cost and breakeven are left out. Screen it as a map point to try a volume.") : null,
      jointly(d, name, load),
      hosts.length ? table("Possible hosts", flat, { columns: ["facility", "field", "km", "breakeven_oil", "breakeven_gas", "chance", "npv", "npv_p90", "npv_p10", "npv_before_tax", "value_per_capex", "capex", "wells", "score", "room", "last_year", "years_left", "remaining_oe", "water_depth_m", "startup", "design_life", "operator"], percent: ["room", "score"], cells: { facility: (r) => title(r.facility), field: (r) => fieldName(r.field), startup: (r) => (r.startup ? String(r.startup) : "—"), km: (r) => fmt(r.km, 1), breakeven_oil: (r) => (isNumber(r.breakeven_oil) ? fmt(r.breakeven_oil) : "—"), breakeven_gas: (r) => (isNumber(r.breakeven_gas) ? r.breakeven_gas.toFixed(2) : "—"), chance: (r) => chanceText(r.chance), npv_p90: (r) => billion(r.npv_p90), npv_p10: (r) => billion(r.npv_p10), npv: (r) => billion(r.npv), npv_before_tax: (r) => billion(r.npv_before_tax), capex: (r) => billion(r.capex), wells: (r) => (isNumber(r.wells) ? fmt(r.wells) : "—"), value_per_capex: (r) => (isNumber(r.value_per_capex) ? r.value_per_capex.toFixed(2) : "—") } }) : null,
      d.nearby.length ? table("Open discoveries nearby", d.nearby, { columns: ["name", "km", "oe", "hc_type", "status", "operator"], cells: { name: opener, hc_type: (r) => phase(r.hc_type), km: (r) => fmt(r.km, 1) } }) : null,
      d.alike.length ? table("Fields of similar size and phase", d.alike, { columns: ["name", "match", "recoverable_oe", "hc_type", "km", "concept_text", "drainage_strategy", "rf_oe", "years_to_peak", "producers_drilled"], percent: ["match", "rf_oe"], cells: { name: (r) => fieldName(r.name), hc_type: (r) => phase(r.hc_type), km: (r) => fmt(r.km) } }) : null,
      note("Room is a hint, not a capacity. It compares the host field's latest full year with its best year. Capacity taken by other fields already tied in, planned infill wells, contracts and weight limits are not public. Ask the host operator."),
      note("Cost and breakeven are rough, for ranking only. Most inputs are assumptions, and a real project can cost far more or less than the rule gives."), published(d.published, d.year, d.deck.cost_growth),
      how(...valueNotes, "The score is 40% distance, 35% room and 25% reserves left, each from 0 to 1. Distance reaches 0 at the edge of the search, and reserves left reach 1 at 10 years. Values that are not public count as 0.",
        `For a gas discovery, room is read from the host's gas. For oil it is read from oil, condensate and water together, because water often fills an old host. Here it uses ${SYSTEM[d.system]}.`,
        "Reserves left is SODIR's remaining volume for the host field divided by its latest full year. Good reserves on the host mean it will probably still be there.",
        "Operator, water depth and facility age are shown but not scored.", "Similar fields match at least 50% on size, phase and distance. Only those are compared, because SODIR publishes no reservoir description for discoveries.")];
  }, { keep: true });
  load();
}
