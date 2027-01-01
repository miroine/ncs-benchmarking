/** A discovery's yearly profile made from fields like it: the reader decides which fields count, how much, how the reservoir is drained and with how many wells. Worked out in the browser. */
import { api, el, fmt, pct, smart, fieldLabel, isNumber, state, select, numberInput, segment, note, how, kpis, saveCsv } from "./util.js";
import { lines, FOCUS, INK, OTHER } from "./charts.js";
import { closest } from "./check.js";

const d3 = window.d3, MOST = 60, FIRST = 10;
let shelf = null, asked = null;

/** Every Norwegian field with at least three years of production, as shares of its recoverable volume. Loaded once. */
export async function loadShelf() {
  asked ||= api("benchmark", { countries: ["NCS"], product: "oe", basis: "pct_recoverable", threshold: .05, filters: { min_years: 3, include_missing: true } }).then(prepare).catch((e) => { asked = null; throw e; });
  return (shelf = await asked);
}
export const forgetShelf = () => { shelf = asked = null; };

function prepare(d) {
  const by = d3.group(d.profiles.filter((p) => isNumber(p.value) && p.years_on >= 1), (p) => p.fldName), fields = [];
  for (const r of d.peers) {
    const p = by.get(r.fldName);
    if (!p || p.length < 3 || !(r.recoverable_oe > 0)) continue;
    const seen = Array(d3.max(p, (q) => q.years_on)).fill(0);
    for (const q of p) seen[q.years_on - 1] = Math.max(0, q.value);
    const done = Math.min(1, d3.sum(seen) / 100), top = d3.maxIndex(seen);
    fields.push({ ...r, seen: seen.length, done, early: !/shut/i.test(r.status ?? "") && (done < .35 || seen.length - top < 3), curve: complete(seen, /shut/i.test(r.status ?? "")) });
  }
  return { fields, effect: wells(fields.filter((f) => !f.early)) };
}

/** The whole life of a field in percent. What is left to produce declines from the latest rate at the pace that uses it up. */
function complete(seen, over) {
  const out = [...seen], left = 100 - d3.sum(seen), rate = d3.mean(seen.slice(-2));
  if (!over && left > 0 && rate > 0) for (let q = rate, r = left / (left + rate); out.length < MOST && q > .02;) out.push((q *= r));
  const all = d3.sum(out);
  return out.map((v) => 100 * v / all);
}

/** How peak-year production goes with wells across the shelf, at equal field size: least squares on logarithms. */
function wells(fields) {
  const rows = fields.filter((f) => f.producers_drilled > 0 && f.peak_offtake_pct > 0).map((f) => [[1, Math.log(f.producers_drilled / f.recoverable_oe), Math.log(f.recoverable_oe), Math.log(1 + (f.injectors_drilled ?? 0) / f.producers_drilled)], Math.log(f.peak_offtake_pct)]);
  const fallback = { producers: 50, injectors: 0, n: rows.length, fitted: false };
  if (rows.length < 20) return fallback;
  const a = d3.range(4).map((i) => [...d3.range(4).map((j) => d3.sum(rows, ([x]) => x[i] * x[j])), d3.sum(rows, ([x, y]) => x[i] * y)]);
  for (let i = 0; i < 4; i++) {
    const k = d3.greatest(d3.range(i, 4), (r) => Math.abs(a[r][i]));
    if (Math.abs(a[k][i]) < 1e-9) return fallback;
    [a[i], a[k]] = [a[k], a[i]];
    for (let r = 0; r < 4; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c < 5; c++) a[r][c] -= f * a[i][c]; }
  }
  const found = (i) => Math.round(100 * Math.max(0, Math.min(1, a[i][4] / a[i][i])));
  // More producers must speed things up somewhat. Where the fields show no such pattern, a plain assumption is used and named as one.
  return { producers: found(1) < 10 ? 50 : found(1), injectors: found(3), n: rows.length, fitted: found(1) >= 10 };
}

const fresh = () => ({ mode: "model", drainage: "", use: {}, weight: {}, added: [], producers: null, injectors: null, effect: {} });
/** The reader's choices for one discovery. They last until the page is reloaded. */
export const choices = (b, id) => ((b.made ||= {})[id] ||= fresh());

const stated = (v) => (v && v !== "Not stated" ? v : null);
/** The fields on offer: the closest ones with the chosen drainage, then those the reader added. */
function sources(d, c) {
  const like = { recoverable_oe: d.oe, hc_type: d.hc_type, area: d.area }, ranked = closest(like, shelf.fields, Infinity).rows;
  const first = ranked.filter((f) => !c.drainage || f.drainage_strategy === c.drainage).slice(0, FIRST), names = new Set(first.map((f) => f.fldName));
  return [...first, ...ranked.filter((f) => c.added.includes(f.fldName) && !names.has(f.fldName))].map((f) => ({ ...f, on: c.use[f.fldName] ?? !f.early, weight: c.weight[f.fldName] ?? Math.round(100 * f.match) }));
}

/** The same total produced s times as fast. */
function faster(curve, s) {
  const total = [0]; for (const v of curve) total.push(total.at(-1) + v);
  const at = (t) => { const i = Math.floor(t); return i >= curve.length ? total.at(-1) : total[i] + (t - i) * curve[i]; }, out = [];
  for (let k = 1; out.length < MOST && at(s * (k - 1)) < 99.7; k++) out.push(at(s * k) - at(s * (k - 1)));
  const all = d3.sum(out);
  return out.map((v) => v / all);
}

/** Profile, wells and investment from the chosen fields, or null while the model is used or no field is chosen. */
export function derive(d, c, costs) {
  if (c?.mode !== "fields" || !shelf) return null;
  const list = sources(d, c), used = list.filter((f) => f.on && f.weight > 0), all = d3.sum(used, (f) => f.weight);
  if (!all) return { list, used, empty: true };
  const mix = d3.range(d3.max(used, (f) => f.curve.length)).map((t) => d3.sum(used, (f) => f.weight * (f.curve[t] ?? 0)) / all);
  const drilled = used.filter((f) => f.producers_drilled > 0), share = d3.sum(drilled, (f) => f.weight), e = { ...shelf.effect, ...c.effect };
  const density = share ? Math.exp(d3.sum(drilled, (f) => f.weight * Math.log(f.producers_drilled / f.recoverable_oe)) / share) : null, ratio = share ? d3.sum(drilled, (f) => f.weight * (f.injectors_drilled ?? 0) / f.producers_drilled) / share : 0;
  const usual = { producers: Math.max(1, Math.round(density ? density * d.oe : d.wells ?? 1)) }; usual.injectors = Math.round(usual.producers * ratio);
  const producers = Math.max(1, Math.round(c.producers ?? usual.producers)), injectors = Math.max(0, Math.round(c.injectors ?? usual.injectors));
  const speed = Math.max(.33, Math.min(3, (producers / usual.producers) ** (e.producers / 100) * ((1 + injectors / producers) / (1 + usual.injectors / usual.producers)) ** (e.injectors / 100)));
  const start = d.profile?.[0]?.year ?? state.meta.year + 4, gas = (d.gas ?? 0) / d.oe, curve = faster(mix, speed), total = producers + injectors;
  const extra = costs && isNumber(d.capex) && isNumber(d.wells) ? costs.capex_scale / 100 * ((total - d.wells) * costs.well_cost + (Math.ceil(total / 4) - Math.ceil(d.wells / 4)) * costs.template_cost) : 0;
  return { list, used, all, usual, producers, injectors, speed, effect: e, capex: isNumber(d.capex) ? d.capex + extra : null, profile: curve.map((v, i) => ({ year: start + i, oe: v * d.oe, oil: v * d.oe * (1 - gas), gas: v * d.oe * gas, wells: producers })) };
}

/** The panel. `changed` redraws the charts of the view; d() gives the discovery as it is scaled now. */
export function profilePanel({ d, name, c, costs, changed }) {
  const body = el("div"), node = el("details", { class: "assume derive", open: true }, el("summary", {}, `How the yearly profile of ${name} is made`), body);
  const draw = () => {
    const top = segment("Profile from", [["model", "Model on the best host"], ["fields", "Similar fields"]], c.mode, async (v) => {
      c.mode = v;
      if (v === "fields" && !shelf) { body.replaceChildren(el("p", { class: "quiet", role: "status" }, "Loading the fields.")); try { await loadShelf(); } catch (e) { c.mode = "model"; draw(); body.append(note(e.message, "error")); return; } }
      draw(); changed();
    });
    if (c.mode !== "fields" || !shelf) return body.replaceChildren(el("div", { class: "row" }, top), el("p", { class: "quiet" }, "The model builds up, holds a plateau and declines, within the room on the host. Choose Similar fields to take the shape from real fields instead, and to set the drainage strategy, producers and injectors."));
    const made = derive(d(), c, costs()), share = new Map(), result = el("div"), put = (k) => (v) => { c[k] = v; refresh(); };
    const kinds = d3.rollups(shelf.fields.filter((f) => stated(f.drainage_strategy)), (v) => v.length, (f) => f.drainage_strategy).sort((a, b) => b[1] - a[1]);
    const count = (k, label, min) => numberInput(label, made.empty ? null : made[k], put(k), { min, max: 400, step: 1 }), wellInputs = { producers: count("producers", "Producers", 1), injectors: count("injectors", "Injectors", 0) };
    const strength = (k, label) => numberInput(label, c.effect[k] ?? shelf.effect[k], (v) => { if (v === null) delete c.effect[k]; else c.effect[k] = v; refresh(); }, { min: 0, max: 100, step: 1, title: "100 means that 10% more wells give a 10% higher peak. 0 means no effect." });
    const row = (f) => {
      const cell = el("td", { class: "n" }); share.set(f.fldName, cell);
      const use = select("", [[true, "Yes"], [false, "No"]], f.on, (v) => { c.use[f.fldName] = v; refresh(); }), weight = numberInput("", f.weight, (v) => { if (v === null) delete c.weight[f.fldName]; else c.weight[f.fldName] = v; refresh(); }, { min: 0, max: 100, step: 1 });
      use.querySelector("select").setAttribute("aria-label", `Use ${fieldLabel(f.fldName)}`); weight.querySelector("input").setAttribute("aria-label", `Weight of ${fieldLabel(f.fldName)}`);
      return el("tr", {}, el("th", { scope: "row" }, fieldLabel(f.fldName)), el("td", {}, use), el("td", {}, weight), cell, [pct(f.match), smart(f.recoverable_oe), fmt(f.producers_drilled), fmt(f.injectors_drilled), fmt(f.peak_offtake_pct, 1), fmt(f.years_to_peak), pct(f.done)].map((v) => el("td", { class: "n" }, v)), el("td", {}, stated(f.drainage_strategy) ?? "—"), el("td", {}, (f.hc_type ? f.hc_type[0] + f.hc_type.slice(1).toLowerCase() : "—").replaceAll("/", " and ")));
    };
    const rest = shelf.fields.filter((f) => !made.list.some((g) => g.fldName === f.fldName)).map((f) => [f.fldName, fieldLabel(f.fldName)]).sort((a, b) => a[1].localeCompare(b[1], "nb"));
    const all = (v) => () => { made.list.forEach((f) => { c.use[f.fldName] = v; }); draw(); changed(); }, plain = (text, onclick) => el("button", { type: "button", class: "plain", onclick }, text);
    function refresh() {
      const m = derive(d(), c, costs());
      for (const f of m.list) share.get(f.fldName).textContent = m.used.some((u) => u.fldName === f.fldName) ? pct(f.weight / m.all) : "—";
      // Unless the reader has typed a number, the wells follow the chosen fields.
      if (!m.empty) for (const k of ["producers", "injectors"]) wellInputs[k].querySelector("input").value = m[k];
      summary(m); changed();
    }
    function summary(m) {
      if (m.empty) return result.replaceChildren(note("No field is used. Set at least one to Yes with a weight above zero. Until then the charts show the model."));
      const q = d(), best = d3.greatest(m.profile, (p) => p.oe), from = (rows) => rows.map((p, i) => [i + 1, p.oe]), was = d3.greatest(q.profile ?? [], (p) => p.oe), e = m.effect;
      const typed = m.producers !== m.usual.producers || m.injectors !== m.usual.injectors;
      result.replaceChildren(...[kpis([["Peak-year volume", smart(best.oe), `million Sm³ o.e., year ${m.profile.indexOf(best) + 1}`], ["Peak share", `${fmt(100 * best.oe / q.oe, 1)}%`, `of recoverable${was ? `, the model has ${fmt(100 * was.oe / q.oe, 1)}%` : ""}`], ["Wells", `${m.producers} + ${m.injectors}`, `producers and injectors; the fields suggest ${m.usual.producers} + ${m.usual.injectors}`], ["Investment", isNumber(m.capex) ? fmt(m.capex / 1000, 1) : "—", `billion NOK${isNumber(q.capex) ? `, the model has ${fmt(q.capex / 1000, 1)}` : ""}`]]),
        typed && Math.abs(m.speed - 1) < .005 ? note("This change of wells does not alter the profile, because the effect of wells is set to zero or cancels out.") : typed ? el("p", {}, `With these wells the volume is produced ${m.speed > 1 ? `${pct(m.speed - 1)} faster` : `${pct(1 - m.speed)} slower`} than the chosen fields suggest.`) : null,
        lines({ title: `Yearly profile of ${name}`, subtitle: "Thin lines: the chosen fields, scaled to the same volume", height: 300, endLabels: false, unify: false, x: { label: "Years since production start", say: (v) => `Year ${v}`, key: "years_on" }, y: { label: "Million Sm³ o.e. a year" }, legend: [{ name: "From similar fields", color: FOCUS }, ...(was ? [{ name: "Model on the best host", color: INK, shape: "dash" }] : []), { name: "Chosen fields", color: OTHER }],
          series: [...m.used.map((f) => ({ name: "Chosen fields", key: f.fldName, label: fieldLabel(f.fldName), color: OTHER, faint: true, points: f.curve.map((v, i) => [i + 1, v * q.oe / 100]), info: [`Weight ${pct(f.weight / m.all)}`, `Reported to year ${f.seen}, estimated after that`] })), ...(was ? [{ name: "Model on the best host", key: "model", label: "Model on the best host", color: INK, dash: "6 4", points: from(q.profile) }] : []), { name: "From similar fields", key: "own", label: name, color: FOCUS, width: 3.2, points: from(m.profile) }] }),
        el("div", { class: "row" }, plain("Download this profile", () => saveCsv(`${name} profile`, m.profile.map((p) => ({ year: p.year, oe: p.oe, oil: p.oil, gas: p.gas, producers: m.producers, injectors: m.injectors })))), plain("Back to the defaults", () => { Object.assign(c, fresh(), { mode: "fields" }); draw(); changed(); }))].filter(Boolean));
    }
    const wrote = shelf.effect;
    body.replaceChildren(...[el("div", { class: "row" }, top),
      el("div", { class: "controls" }, select("Drainage strategy", [["", "Any"], ...kinds.map(([k, n]) => [k, `${k} (${n} fields)`])], c.drainage, (v) => { c.drainage = v; c.producers = c.injectors = null; draw(); changed(); }), wellInputs.producers, wellInputs.injectors, strength("producers", "Effect of producers, %"), strength("injectors", "Effect of injectors, %")),
      c.drainage && made.list.length < 3 ? note(`Only ${made.list.length} ${made.list.length === 1 ? "field has" : "fields have"} this drainage strategy. Add others below, or choose Any.`) : null,
      el("div", { class: "scroll", tabIndex: 0, role: "region", "aria-label": "Fields the profile is made from" }, el("table", {}, el("thead", {}, el("tr", {}, ["Field", "Use", "Weight", "Share", "Match", "Recoverable o.e.", "Producers", "Injectors", "Peak year, %", "Years to peak", "Produced", "Drainage", "Phase"].map((h, i) => el("th", { scope: "col", class: i > 2 && i < 11 ? "n" : "" }, h)))), el("tbody", {}, made.list.map(row)))),
      el("div", { class: "row" }, el("div", { class: "add" }, select("Add a field", [["", "Choose"], ...rest], "", (v) => { if (v) { c.added.push(v); c.use[v] = true; draw(); changed(); } })), plain("Use all", all(true)), plain("Use none", all(false)), plain("Same weight for all", () => { made.list.forEach((f) => { c.weight[f.fldName] = 50; }); draw(); changed(); })),
      result,
      how(`The ${FIRST} closest Norwegian fields are offered, ranked on size, phase and area. With a drainage strategy chosen, only fields with that strategy are ranked. The weight starts at the match. Fields that have produced under 35%, or peaked within the last two years, start at No, because most of their profile would be a guess.`,
        "Each field's production is turned into a share of its recoverable volume. What is left is added as a decline from its latest rate. The profile is the weighted average, times the discovery's volume. An average of fields that peak in different years is flatter than any one of them.",
        `Wells change how fast the volume comes, never the volume itself. ${wrote.fitted ? `The effect is read from ${wrote.n} Norwegian fields of comparable size: 10% more producers goes with a ${fmt(100 * (1.1 ** (wrote.producers / 100) - 1), 1)}% higher peak year. That is a pattern between fields, not proof of what one more well does here.` : "The Norwegian fields show no clear effect of producers, so 50% is the app's own assumption: 10% more producers gives a 5% higher peak year."} Well counts include wells drilled late in life. Change the effect if you know better.`,
        "The drainage strategy chooses which fields count. It does not change the recoverable volume; use the Resources slider for that.", "Extra or fewer wells change the investment by the well and template cost under Assumptions on the Tieback page. The hosts, breakeven and value on that page still use the model.", "Your choices stay in this browser tab until you reload the page.")].filter(Boolean));
    for (const f of made.list) share.get(f.fldName).textContent = made.used.some((u) => u.fldName === f.fldName) ? pct(f.weight / made.all) : "—";
    summary(made);
  };
  draw();
  return { node, draw };
}
