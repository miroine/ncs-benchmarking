/** How long projects take: discovery to approved plan, and approved plan to first production. */
import { el, api, fmt, smart, fieldLabel, isNumber, into, note, warnings, how, table, select, kpis } from "./util.js";
import { figure, scatter, spread, categories, showTip, hideTip, SERIES, FOCUS, INK } from "./charts.js";
import { deck } from "./value.js";

const d3 = window.d3;
const chosen = { by: "build", since: 2000, build: "", size: "", peers: false };
const SIZES = [["", "Any size"], ["small", "Under 5 million Sm³ o.e."], ["middle", "5 to 25"], ["large", "25 and over"]];
const sizeOf = (v) => (!isNumber(v) || v <= 0 ? null : v < 5 ? "small" : v < 25 ? "middle" : "large");
const span = (a, b) => (isNumber(a) && isNumber(b) && b >= a ? b - a : null);
const years = (v) => (isNumber(v) ? fmt(v, Number.isInteger(v) ? 0 : 1) : "—");

/** Adds the three durations to a field or case. */
export const durations = (r) => ({ ...r, to_plan: span(r.discovery_year, r.pdo_year), to_first: span(r.pdo_year, r.first_year), total: span(r.discovery_year, r.first_year) });

export function schedule({ peers, own, subject, focusKey, pick }) {
  const holder = el("div"), put = (k) => (v) => { chosen[k] = v; run(); };
  const run = () => into(holder, () => api("schedule", {}), (d) => {
    const inside = new Set(peers.map((p) => p.fldName)), key = focusKey(), all = d.fields.map(durations), known = all.filter((f) => isNumber(f.pdo_year)), wrong = known.filter((f) => (isNumber(f.discovery_year) && f.discovery_year > f.pdo_year) || (isNumber(f.first_year) && f.first_year < f.pdo_year));
    const fits = (f) => (!chosen.since || f.pdo_year >= chosen.since) && (!chosen.build || f.build === chosen.build) && (!chosen.size || sizeOf(f.recoverable_oe) === chosen.size) && (!chosen.peers || inside.has(f.fldName));
    const rows = known.filter((f) => !wrong.includes(f) && fits(f)), mine = own.map(durations).filter((c) => isNumber(c.to_plan) || isNumber(c.to_first)), shown = [...rows, ...mine];
    const name = (r) => r.label ?? fieldLabel(r.fldName), focus = (r) => r.fldName === key, onpick = (r) => pick(r.fldName), cat = categories(shown.map((r) => ({ ...r })), chosen.by), info = (r) => [`Discovered ${r.discovery_year ?? "—"}, approved ${r.pdo_year}, producing ${r.first_year ?? "not yet"}`, r.build];
    const three = (k) => { const v = rows.map((r) => r[k]).filter(isNumber); return v.length > 2 ? { n: v.length, low: d3.quantile(v, .1), mid: d3.median(v), high: d3.quantile(v, .9) } : null; }, plan = three("to_plan"), first = three("to_first"), whole = three("total"), lead = deck.lead ?? 4;
    const box = (s) => (s ? [years(s.mid), `years, ${fmt(s.low)} to ${fmt(s.high)} for eight in ten`] : ["—", "too few fields"]);
    const waiting = d.open.map((o) => d.year - o.discovery_year), old = d3.median(waiting);
    const recent = [...rows].filter((r) => isNumber(r.to_plan)).sort((a, b) => b.pdo_year - a.pdo_year || b.recoverable_oe - a.recoverable_oe).slice(0, 40), timeline = [...mine.filter((r) => isNumber(r.discovery_year) && isNumber(r.pdo_year)), ...recent];
    return [warnings(d.warnings), el("div", { class: "controls" }, select("Plans approved", [[0, "Any year"], [1990, "Since 1990"], [2000, "Since 2000"], [2010, "Since 2010"], [2015, "Since 2015"]], chosen.since, put("since")), select("Host or tieback", [["", "All"], "Subsea tieback", "Own platform or floater"], chosen.build, put("build")), select("Size", SIZES, chosen.size, put("size")),
        select("Which fields", [[false, "Whole Norwegian shelf"], [true, "Current peer group"]], chosen.peers, put("peers")), select("Group by", [["build", "Host or tieback"], ["hc_type", "Hydrocarbon phase"], ["area", "Area"]], chosen.by, put("by"))),
      first && plan ? el("p", { class: "lead" }, `The middle project waited ${years(plan.mid)} years from discovery to an approved plan, then took ${years(first.mid)} years to first production. Eight in ten needed ${fmt(first.low)} to ${fmt(first.high)} years after approval.`) : note("Too few fields fit these choices. Widen them to see the spread."),
      subject && isNumber(subject.discovery_year) ? waited(subject, rows, d.year) : null,
      kpis([["Discovery to approved plan", ...box(plan)], ["Approved plan to production", ...box(first)], ["Discovery to production", ...box(whole)], ["Fields", String(rows.length), `${rows.filter((r) => !isNumber(r.first_year)).length} not producing yet`]]),
      timeline.length ? bars(timeline, name, focus, onpick) : null,
      el("div", { class: "grid" }, spread({ title: "Approved plan to production", unit: "Years", rows: shown, value: "to_first", cat, name, focus, onpick, format: years }), spread({ title: "Discovery to approved plan", unit: "Years", rows: shown, value: "to_plan", cat, name, focus, onpick, format: years })),
      el("div", { class: "grid" }, scatter({ title: "Has building become faster?", subtitle: "Years from approved plan to production, by year of approval", height: 380, rows: shown, x: { key: "pdo_year", label: "Plan approved", format: String, say: String, domain: rows.length ? d3.extent(shown, (r) => r.pdo_year).map((v, i) => v + (i ? 1 : -1)) : undefined }, y: { key: "to_first", label: "Years to production", format: years }, cat, name, focus, onpick, info }),
        scatter({ title: "Do larger fields take longer?", subtitle: "Years from approved plan to production, by recoverable volume", height: 380, rows: shown.filter((r) => r.recoverable_oe > 0), x: { key: "recoverable_oe", log: true, label: "Recoverable, million Sm³ o.e." }, y: { key: "to_first", label: "Years to production", format: years }, cat, name, focus, onpick, info })),
      waiting.length ? el("p", {}, `${waiting.length} open discoveries have waited ${years(old)} years in the middle, and ${waiting.filter((w) => w >= 20).length} of them 20 years or more. The Tieback page assumes ${years(lead)} years from today to first production, planning and approval included.`) : null,
      table("Schedule by field", [...rows].sort((a, b) => b.pdo_year - a.pdo_year).map((r) => ({ fldName: r.fldName, build: r.build, discovery_year: r.discovery_year, pdo_year: r.pdo_year, first_year: r.first_year, to_plan: r.to_plan, to_first: r.to_first, total: r.total, recoverable_oe: r.recoverable_oe, hc_type: r.hc_type, area: r.area, operator: r.operator })), { on: focus, limit: 60 }),
      how("The discovery year is that of the first discovery SODIR counts in the field. The approval year is the first one named in SODIR's field description, so later plans for new phases are not included. First production is the first year with reported volumes.", "Everything is in whole years, so each figure can be off by up to one year.",
        "A subsea tieback here is a field with subsea wells or templates and no platform or floating unit of its own in SODIR's facility list.", `${all.length - known.length} fields have no approval year in the text.${wrong.length ? ` Left out because the years do not follow each other: ${wrong.map((f) => fieldLabel(f.fldName)).join(", ")}.` : ""}`,
        "Fields that are approved but not producing count for the wait to approval only. Discoveries that were never developed are not in the wait, so it understates how long a typical discovery takes.", "To compare your own case, give it a discovery year, a plan approval year and a first production year or a yearly profile under My data.")];
  }, { keep: true });
  run();
  return holder;
}

/** How long an open discovery has waited, next to those that did get a plan. */
function waited(subject, rows, now) {
  const wait = now - subject.discovery_year, others = rows.map((r) => r.to_plan).filter(isNumber), longer = others.filter((v) => v > wait).length;
  return el("p", {}, `${subject.label} was found in ${subject.discovery_year} and has waited ${years(wait)} years without an approved plan. ${others.length < 5 ? "" : longer ? `${fmt(100 * longer / others.length)}% of the fields here waited longer than that before theirs was approved.` : "No field here waited that long before its plan was approved."}`);
}

/** One line per project: waiting before approval, then building. */
function bars(rows, name, focus, onpick) {
  const wait = "Discovery to approved plan", build = "Approved plan to production";
  return figure({ title: "From discovery to production", subtitle: `The ${rows.length} latest approved plans. Select a field to put it in focus.`, height: 44 + rows.length * 21, axes: "x", describe: (ids) => { const got = rows.filter((r) => ids.has(r.fldName)), mid = (k) => years(d3.median(got.map((r) => r[k]).filter(isNumber))); return { names: got.map(name), text: got.length > 1 ? `Median wait ${mid("to_plan")} years, then ${mid("to_first")} years to production.` : "", rows: got.map((r) => ({ field: name(r), discovery_year: r.discovery_year, pdo_year: r.pdo_year, first_year: r.first_year })) }; }, data: rows.map((r) => ({ field: name(r), discovery_year: r.discovery_year, pdo_year: r.pdo_year, first_year: r.first_year })), legend: [{ name: wait, color: SERIES[0], shape: "block" }, { name: build, color: SERIES[1], shape: "block" }],
    draw(svg, w, h, view) {
      const left = Math.min(150, w * .32), x = view.fit("x", d3.scaleLinear([d3.min(rows, (r) => r.discovery_year), d3.max(rows, (r) => r.first_year ?? r.pdo_year) + 1], [left, w - 34]), { min: 2 }), axis = svg.append("g").attr("class", "axis"), ticks = x.ticks(w < 480 ? 4 : 8).filter(Number.isInteger), clip = view.clip(svg, view.id + "t", [left - 2, 0, w, h]);
      view.frame(left, 18, w - 34, h);
      axis.selectAll("line").data(ticks).join("line").attr("x1", x).attr("x2", x).attr("y1", 18).attr("y2", h - 4);
      axis.selectAll("text").data(ticks).join("text").attr("x", x).attr("y", 12).attr("text-anchor", "middle").text(String);
      rows.forEach((r, i) => {
        const y = 26 + i * 21, me = focus(r), t = name(r), row = svg.append("g").attr("data-id", r.fldName), marks = row.append("g").attr("clip-path", clip);
        view.item(r.fldName, null, [0, y, w, y + 14]);
        row.append("text").attr("class", me || r.kind === "mine" ? "label" : "").attr("x", left - 8).attr("y", y + 11).attr("text-anchor", "end").style("fill", me ? FOCUS : null).text(t.length * 6.1 > left ? t.slice(0, left / 6.8) + "…" : t);
        if (!view.hidden(wait, SERIES[0])) marks.append("rect").attr("x", x(r.discovery_year)).attr("y", y + 4).attr("height", 6).attr("width", Math.max(1.5, x(r.pdo_year) - x(r.discovery_year))).style("fill", SERIES[0]).attr("opacity", .6);
        if (isNumber(r.to_first) && !view.hidden(build, SERIES[1])) marks.append("rect").attr("x", x(r.pdo_year) + 1).attr("y", y).attr("height", 14).attr("rx", 2).attr("width", Math.max(2, x(r.first_year) - x(r.pdo_year) - 1)).style("fill", me ? FOCUS : r.kind === "mine" ? INK : SERIES[1]);
        marks.append("text").attr("x", x(r.first_year ?? r.pdo_year) + 6).attr("y", y + 11).text(isNumber(r.to_first) ? years(r.to_first) : "not yet");
        svg.append("rect").attr("width", w).attr("height", 21).attr("y", y - 3).attr("fill", "transparent").style("cursor", "pointer").on("pointermove", (e) => showTip(e, [t, `Discovered ${r.discovery_year}, plan approved ${r.pdo_year}`, r.first_year ? `First production ${r.first_year}` : "Not producing yet", isNumber(r.recoverable_oe) ? `${smart(r.recoverable_oe)} million Sm³ o.e.` : null].filter(Boolean))).on("pointerleave", hideTip).on("click", () => onpick(r));
      });
    } });
}
