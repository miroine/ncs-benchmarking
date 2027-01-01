/** Charts drawn with D3 7 as SVG (and one canvas). Colours are CSS variables, so both themes work without redrawing. */
import { el, fmt, pct, smart, save, saveCsv, isNumber, title } from "./util.js";
import { plotter, peers } from "./plot.js";

const d3 = window.d3;
export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)"];
export const FOCUS = "var(--focus)", OTHER = "var(--s0)", INK = "var(--ink)", SOFT = "var(--soft)";

// ---------------------------------------------------------------- colour by category

const assigned = {};
/** Each category keeps its colour for the whole session. The six most common get a hue; the rest share the neutral. */
export function categories(rows, column) {
  const value = (r) => (r[column] === null || r[column] === undefined || r[column] === "" ? "Not stated" : String(r[column]));
  if (column === "country") assigned.country = { NCS: SERIES[0], UKCS: SERIES[1] };
  const map = (assigned[column] ||= {});
  const counts = d3.rollups(rows, (v) => v.length, value).sort((a, b) => b[1] - a[1]);
  for (const [name] of counts) {
    if (name in map) continue;
    const used = new Set(Object.values(map)), free = SERIES.find((c) => !used.has(c));
    map[name] = /not stated|unknown/i.test(name) || !free ? OTHER : free;
  }
  const names = column === "country" ? { NCS: "Norway", UKCS: "UK" } : {};
  const label = (n) => names[n] ?? (n === n.toUpperCase() && !/^(WAG|FPSO|TLP|HPHT|COND)$/.test(n) ? title(n).replace(/\/(\p{L})/gu, (_, c) => "/" + c.toLowerCase()) : n === "COND" ? "Condensate" : n);
  return {
    color: (r) => map[value(r)] ?? OTHER, name: (r) => label(value(r)), raw: value,
    legend: () => {
      const shown = counts.filter(([n]) => map[n] !== OTHER).map(([n]) => ({ name: label(n), color: map[n] }));
      const rest = counts.filter(([n]) => map[n] === OTHER);
      return rest.length ? [...shown, { name: rest.length === 1 ? label(rest[0][0]) : `Other or not stated (${rest.length} groups)`, color: OTHER }] : shown;
    },
  };
}

// ---------------------------------------------------------------- fields, discoveries and own cases

/** Rows without a kind are fields. Medians and percentiles use only those. */
const KIND = { discovery: "Open discovery", mine: "My data" }, reported = (r) => !r.kind;
const kinds = (rows, always) => { const has = ["discovery", "mine"].filter((k) => rows.some((r) => r.kind === k)); return has.length ? [...(always ? [] : [{ name: "Field", color: SOFT, shape: "dot" }]), ...has.map((k) => ({ name: KIND[k], color: k === "mine" ? INK : SOFT, shape: k === "mine" ? "diamond" : "ring" }))] : []; };
const mark = (r, radius) => d3.symbol(r.kind === "mine" ? d3.symbolDiamond : d3.symbolCircle, r.kind === "mine" ? 2.4 * Math.max(6, radius) ** 2 : Math.PI * radius ** 2)();
const paint = (node, r, color, opacity = 1) => (r.kind === "discovery" ? node.style("fill", "var(--surface)").attr("fill-opacity", .6).style("stroke", color).attr("stroke-width", 2) : node.style("fill", r.kind === "mine" ? INK : color).attr("fill-opacity", r.kind === "mine" ? 1 : opacity).style("stroke", "var(--surface)").attr("stroke-width", 1.5));

// ---------------------------------------------------------------- frame

const tip = document.getElementById("tip");
/** First entry is the heading. Others are text, or {text, color} to show a colour key. */
export function showTip(event, lines) {
  tip.replaceChildren(...lines.filter(Boolean).map((l, i) => {
    if (!i) return el("b", {}, l);
    const key = l.color ? el("i") : null;
    if (key) key.style.background = l.color;
    return el("span", {}, key, l.text ?? l);
  }));
  tip.hidden = false;
  const box = tip.getBoundingClientRect(), x = event.clientX, y = event.clientY;
  tip.style.transform = `translate(${Math.max(8, x + 16 + box.width > innerWidth - 8 ? x - box.width - 16 : x + 16)}px, ${Math.max(8, Math.min(innerHeight - box.height - 8, y - box.height / 2))}px)`;
}
export const hideTip = () => (tip.hidden = true);
addEventListener("scroll", hideTip, { passive: true, capture: true });

const seen = new Set(), still = matchMedia("(prefers-reduced-motion: reduce)");
let serial = 0;

/** Copies the drawing with its computed colours, adds title and legend, and saves it as SVG or PNG. */
async function picture(area, heading, subtitle, legend, type) {
  const source = area.querySelector("svg"), copy = source.cloneNode(true), css = getComputedStyle(document.documentElement), color = (n) => css.getPropertyValue(n).trim();
  const props = ["fill", "stroke", "opacity", "stroke-width", "stroke-dasharray", "fill-opacity", "font-size", "font-weight", "stop-color", "stop-opacity", "display", "paint-order", "stroke-linejoin"];
  const from = source.querySelectorAll("*"), to = copy.querySelectorAll("*");
  from.forEach((n, i) => { const s = getComputedStyle(n); for (const p of props) to[i].style.setProperty(p, s.getPropertyValue(p)); });
  copy.querySelectorAll("[data-hover]").forEach((n) => n.remove());
  const { width: w, height: h } = source.viewBox.baseVal, solid = (c) => { const probe = el("i"); probe.style.color = c; document.body.append(probe); const v = getComputedStyle(probe).color; probe.remove(); return v; };
  let x = 0, row = 0;
  const keys = legend.length < 2 ? [] : legend.map((l) => { const size = 26 + l.name.length * 6.6; if (x && x + size > w) { x = 0; row++; } const at = [x, row]; x += size; return [l, at]; });
  const top = 58 + (keys.length ? (row + 1) * 18 + 6 : 0), W = w + 40, H = h + top + 34;
  const svg = d3.create("svg").attr("xmlns", "http://www.w3.org/2000/svg").attr("viewBox", `0 0 ${W} ${H}`).attr("width", W).attr("height", H).attr("font-family", "Roboto, Segoe UI, Arial, sans-serif");
  const text = (t, tx, ty, size, fill, weight = 400) => svg.append("text").attr("x", tx).attr("y", ty).attr("font-size", size).attr("font-weight", weight).attr("fill", fill).text(t);
  svg.append("rect").attr("width", W).attr("height", H).attr("fill", color("--surface"));
  text(heading, 20, 28, 17, color("--ink"), 600);
  if (subtitle) text(subtitle, 20, 46, 12, color("--soft"));
  for (const [l, [kx, ky]] of keys) { svg.append("rect").attr("x", 20 + kx).attr("y", 60 + ky * 18).attr("width", 11).attr("height", 5).attr("fill", solid(l.color)); text(l.name, 36 + kx, 67 + ky * 18, 12, color("--soft")); }
  copy.setAttribute("x", 20); copy.setAttribute("y", top); copy.setAttribute("width", w); copy.setAttribute("height", h);
  svg.node().append(copy);
  text(`ncs-benchmarking. Source: SODIR, NSTA.${document.getElementById("demo").hidden ? "" : " DEMO DATA, invented."}`, 20, H - 12, 11, color("--soft"));
  const content = new XMLSerializer().serializeToString(svg.node());
  if (type === "svg") return save(heading + ".svg", content, "image/svg+xml");
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(content);
  await image.decode();
  const canvas = el("canvas");
  canvas.width = W * 2; canvas.height = H * 2;
  canvas.getContext("2d").drawImage(image, 0, 0, W * 2, H * 2);
  canvas.toBlob((blob) => save(heading + ".png", blob, "image/png"));
}

/** Title, clickable legend, save and full-screen controls, and a chart area redrawn whenever its size changes. */
/** axes says which directions can be zoomed: "xy", "x" or "". describe(ids) sums up what the select tool caught. */
export function figure({ title: heading, subtitle, legend = [], data, height = 340, draw, empty, axes = "", square, describe }) {
  const area = el("div", { class: "chart" }), none = empty || !data?.length, off = new Set();
  // A legend entry controls the series with its name, or else those that share its colour.
  const entry = (name, color) => legend.find((l) => l.name === name) ?? legend.find((l) => l.color === color);
  const caught = el("div", { class: "caught", hidden: true, role: "status" });
  const plot = plotter({ area, axes: none ? "" : axes, square, redraw: () => render(), hide: () => hideTip(), changed: () => sum() });
  const view = Object.assign(plot.view, { first: false, id: "f" + serial++, hidden: (name, color) => off.has(entry(name, color)) });
  /** What is selected, in words, with what can be done with it. */
  function sum() {
    const ids = [...view.chosen], { names = [], text, rows = [] } = ids.length ? describe?.(view.chosen) ?? {} : {}, fields = ids.filter((id) => /^(NCS|UKCS)::/.test(id));
    caught.hidden = !ids.length;
    caught.replaceChildren(...(ids.length ? [el("p", {}, el("b", {}, names.length ? `${names.length} selected` : "Selected"), names.length ? `: ${names.slice(0, 14).join(", ")}${names.length > 14 ? ` and ${names.length - 14} more` : ""}. ` : ". ", text ?? ""),
      el("div", {}, peers.use && fields.length >= 3 ? el("button", { type: "button", class: "act off", onclick: () => { const use = peers.use; node.closest("dialog")?.close(); use(fields); } }, "Compare only these") : null,
        rows.length ? el("button", { type: "button", class: "plain", onclick: () => saveCsv(heading + " selection", rows) }, "Download CSV") : null, el("button", { type: "button", class: "plain", onclick: plot.clear }, "Clear selection"))] : []));
  }
  const menu = el("details", { class: "many save" }, el("summary", {}, "Save"), el("div", {}, [["PNG image", () => picture(area, heading, subtitle, legend.filter((l) => !off.has(l)), "png")], ["SVG drawing", () => picture(area, heading, subtitle, legend.filter((l) => !off.has(l)), "svg")], ["CSV data", () => saveCsv(heading, data)]]
    .map(([t, f]) => el("button", { type: "button", class: "plain", onclick: () => { menu.open = false; f(); } }, t))));
  const expand = el("button", { type: "button", class: "plain wide", onclick: () => (node.closest("dialog") ? node.closest("dialog").close() : enlarge()) }, "Full screen");
  const keys = legend.map((l) => {
    const i = el("i", { class: l.shape || "" });
    i.style[["dot", "block", "diamond"].includes(l.shape) ? "background" : "borderColor"] = l.color;
    return el("button", { type: "button", "aria-pressed": "true", title: "Show or hide", onclick: () => { off.has(l) ? off.delete(l) : off.add(l); if (off.size === legend.length) off.clear(); keys.forEach((k, n) => k.setAttribute("aria-pressed", String(!off.has(legend[n])))); render(); } }, i, l.name);
  });
  const node = el("figure", {}, el("header", {}, el("div", {}, el("h3", {}, heading), subtitle ? el("p", {}, subtitle) : null), none ? null : el("div", { class: "actions" }, menu, expand)),
    none || (legend.length < 2 && !plot.bar) ? null : el("div", { class: "bar" }, legend.length < 2 ? el("span") : el("div", { class: "legend", role: "group", "aria-label": "Show or hide" }, keys), plot.bar), area, caught);
  if (none) { area.append(el("p", { class: "empty" }, empty || "No data reported for this chart.")); return node; }
  let last = 0;
  function render() {
    const width = Math.round(area.clientWidth);
    if (!width) return;
    last = width;
    const big = node.closest("dialog"), h = big ? Math.max(height, innerHeight - (area.getBoundingClientRect().top - big.getBoundingClientRect().top) - 40) : height;
    view.first = !seen.has(heading) && !still.matches && document.visibilityState === "visible";
    seen.add(heading);
    const svg = d3.create("svg").attr("viewBox", `0 0 ${width} ${h}`).attr("height", h).attr("role", "img").attr("aria-label", `${heading}. ${subtitle || ""} The values are in the CSV download.`);
    view.begin();
    draw(svg, width, h, view);
    area.replaceChildren(...[svg.node(), axes ? plot.marquee : null].filter(Boolean));
    view.finish(svg);
  }
  function enlarge() {
    const place = document.createComment(""), dialog = el("dialog", { class: "full", "aria-label": heading });
    node.replaceWith(place);
    dialog.append(node);
    document.body.append(dialog);
    dialog.addEventListener("close", () => { document.body.append(tip); hideTip(); place.replaceWith(node); dialog.remove(); expand.textContent = "Full screen"; render(); });
    dialog.showModal();
    dialog.append(tip);                                   // the tooltip has to be inside the dialog to appear above it
    expand.textContent = "Close";
    render();
  }
  new ResizeObserver(() => { if (Math.round(area.clientWidth) !== last) render(); }).observe(area);
  return node;
}

/** Fades from the series colour to nothing. */
function fade(svg, id, color, strength = .38) {
  const g = svg.append("linearGradient").attr("id", id).attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", 1);
  g.append("stop").attr("offset", 0).style("stop-color", color).style("stop-opacity", strength);
  g.append("stop").attr("offset", 1).style("stop-color", color).style("stop-opacity", .02);
  return `url(#${id})`;
}

/** Text with an outline in the panel colour, readable on top of lines. */
const callout = (svg, x, y, text, anchor = "middle") => svg.append("text").attr("class", "label halo").attr("x", x).attr("y", y).attr("text-anchor", anchor).attr("pointer-events", "none").text(text);

/** Decades on a log axis, with steps between them when the range is short. */
function logTicks(scale) {
  const [a, b] = d3.extent(scale.domain()), span = Math.log10(b / a), steps = span <= 1 ? d3.range(1, 10) : span <= 2.01 ? [1, 2, 5] : [1];
  const out = d3.range(Math.floor(Math.log10(a) + 1e-9), Math.ceil(Math.log10(b)) + 1).flatMap((e) => steps.map((k) => +(k * 10 ** e).toPrecision(6))).filter((v) => v >= a * .9999 && v <= b * 1.0001);
  return out.length < 4 && span < 1 ? d3.ticks(a, b, 5) : out;
}
/** Axis labels. Zoomed in, rounding can make neighbours read the same, so decimals are added until they differ. */
function labels(ticks, format) {
  const same = (t) => { const v = t.filter((x) => x !== ""); return new Set(v).size < v.length; }, text = ticks.map(format);
  if (!same(text)) return text;
  const share = text.every((t) => /%$/.test(t)) && Math.abs(parseFloat(text.at(-1).replace("−", "-").replaceAll(",", "")) - 100 * ticks.at(-1)) <= .51;
  for (let d = 1; d < 6; d++) { const t = ticks.map((v) => (share ? pct(v, d) : fmt(v, d) + (/%$/.test(text[0]) ? "%" : ""))); if (!same(t)) return t; }
  return text;
}
const compact = (v) => (v !== 0 && Math.abs(v) < .01 ? d3.format("~g")(v) : Math.abs(v) >= 1e4 ? d3.format("~s")(v).replace("G", "B") : fmt(v, Math.max(0, Math.min(2, (String(+v.toPrecision(6)).split(".")[1] || "").length))));
function yAxis(svg, y, left, right, { label, format = compact, log } = {}) {
  const ticks = log ? logTicks(y) : y.ticks(5);
  const g = svg.append("g").attr("class", "axis");
  g.selectAll("line").data(ticks).join("line").attr("x1", left).attr("x2", right).attr("y1", y).attr("y2", y);
  const words = labels(ticks, format);
  g.selectAll("text").data(ticks).join("text").attr("x", left - 8).attr("y", (t) => y(t) + 4).attr("text-anchor", "end").text((_, i) => words[i]);
  if (label) svg.append("text").attr("x", 0).attr("y", 11).text(label);
}
function xAxis(svg, x, bottom, { label, format = compact, log, right, ticks = 7 } = {}) {
  // Years are whole numbers, so a zoomed axis must not name halves.
  const values = (log ? logTicks(x) : x.ticks(ticks)).filter((v) => format !== String || Number.isInteger(v)), words = labels(values, format);
  const g = svg.append("g").attr("class", "axis");
  g.selectAll("text").data(values).join("text").attr("x", x).attr("y", bottom + 18).attr("text-anchor", "middle").text((_, i) => words[i]);
  if (label) svg.append("text").attr("x", right).attr("y", bottom + 36).attr("text-anchor", "end").text(label);
}
const extent = (values, log) => {
  const v = values.filter((n) => isNumber(n) && (!log || n > 0));
  if (!v.length) return log ? [1, 10] : [0, 1];
  if (log) return [10 ** Math.floor(Math.log10(d3.min(v))), 10 ** Math.ceil(Math.log10(d3.max(v)) + 1e-9)];
  return [Math.min(0, d3.min(v)), Math.max(0, d3.max(v)) || 1];
};

// ---------------------------------------------------------------- lines

/** series: [{name, color, points: [[x, y]], width, dash, faint, area, key}]; `y: null` leaves a visible gap. */
export function lines({ series, x = {}, y = {}, band, refs = [], legend, data, unify = series.length <= 6, onpick, endLabels = !x.date, ...rest }) {
  series = series.filter((s) => s.points.some((p) => isNumber(p[1])));
  const good = (p) => isNumber(p[1]) && (!y.log || p[1] > 0);
  const keyed = series.some((s) => s.key), when = x.say ?? x.format ?? String, say = y.say ?? y.format ?? smart;
  return figure({
    axes: "xy", ...rest,
    // Charts with a line per field catch fields. Charts with a few named lines catch a stretch of the axis.
    describe: (ids) => {
      if (keyed) { const got = d3.groups(series.filter((s) => ids.has(s.key)), (s) => s.key).map(([, v]) => v[0]); return { names: got.map((s) => s.label ?? s.name), rows: got.flatMap((s) => s.points.filter(good).map(([a, b]) => ({ name: s.label ?? s.name, [x.key || "x"]: a, value: b }))) }; }
      const xs = [...ids].map(Number), [a, b] = d3.extent(xs), parts = series.filter((s) => s.width !== 1).map((s) => [s, s.points.filter((p) => good(p) && p[0] >= a && p[0] <= b).map((p) => p[1])]).filter(([, v]) => v.length);
      return { text: `${when(a)} to ${when(b)}. ${parts.map(([s, v]) => `${s.name}: average ${say(d3.mean(v))}, lowest ${say(d3.min(v))}, highest ${say(d3.max(v))}`).join(". ")}.`, rows: series.flatMap((s) => s.points.filter((p) => good(p) && p[0] >= a && p[0] <= b).map(([k, v]) => ({ series: s.name, [x.key || "x"]: k, value: v }))) };
    },
    data: series.length ? data ?? series.flatMap((s) => s.points.map(([a, b]) => ({ series: s.name, [x.key || "x"]: a, value: b }))) : [],
    legend: legend ?? series.map((s) => ({ name: s.name, color: s.color, shape: s.dash ? "dash" : "" })),
    draw(svg, w, h, view) {
      const shown = series.filter((s) => !view.hidden(s.name, s.color)), full = shown.flatMap((s) => s.points.filter(good));
      // Names at the line ends when there are few series and enough room.
      const named = endLabels && unify && shown.length > 1 && shown.length <= 5 && w > 560 && !view.zoomed() && shown.every((s) => s.name.length < 24) ? shown : [];
      const m = { l: 52, r: named.length ? 14 + d3.max(named, (s) => s.name.length) * 6.3 : 14, t: 28, b: x.label ? 44 : 26 };
      const years = !x.date && !x.format && full.every((p) => Number.isInteger(p[0])), sx = d3.scaleLinear(x.domain ?? d3.extent([...full.map((p) => p[0]), ...refs.map((r) => r.x)].filter(isNumber)), [m.l, w - m.r]);
      if (sx.domain()[0] === sx.domain()[1]) sx.domain([sx.domain()[0] - 1, sx.domain()[1] + 1]);
      view.fit("x", sx, { min: years ? 2 : x.date ? .25 : 0 });
      view.frame(m.l, m.t, w - m.r, h - m.b, "bottom");
      const inside = (v) => !view.zoomed("x") || (v >= sx.domain()[0] && v <= sx.domain()[1]);
      const all = full.filter((p) => inside(p[0])), bands = (band || []).filter((b) => inside(b[0]));
      // Height follows what is in sight until the reader zooms it too.
      const tall = (points, edges) => { const s = (y.log ? d3.scaleLog() : d3.scaleLinear()).domain(y.domain ?? extent([...points.map((p) => p[1]), ...edges.map((b) => b[2]), ...refs.map((r) => r.y)], y.log)).range([h - m.b, m.t]); return y.domain || y.log ? s : s.nice(5); };
      const sy = view.fit("y", tall(all, bands), { whole: tall(full, band || []) }), high = view.zoomed("y"), seen = (p) => inside(p[0]) && (!high || view.inside(sx(p[0]), sy(p[1])));
      yAxis(svg, sy, m.l, w - m.r, y);
      const zoomedMonths = x.date && sx.domain()[1] - sx.domain()[0] < 4;
      xAxis(svg, sx, h - m.b, { ...x, right: w - m.r, ticks: Math.min(w < 480 ? 5 : 9, years ? Math.max(1, sx.domain()[1] - sx.domain()[0]) : 9), format: zoomedMonths ? x.say : x.format ?? ((v) => (Number.isInteger(v) ? String(v) : "")) });
      const clip = svg.append("clipPath").attr("id", view.id + "c").append("rect").attr("x", m.l - (view.zoomed("x") ? 0 : 3)).attr("y", high ? m.t : 0).attr("height", high ? h - m.b - m.t : h - m.b + 3).attr("width", w - m.l - m.r + 6);
      if (view.first) clip.attr("width", 0).transition().duration(750).ease(d3.easeCubicOut).attr("width", w - m.l - m.r + 6);
      const plot = svg.append("g").attr("clip-path", `url(#${view.id}c)`);
      const low = Math.max(sy.domain()[0], y.log ? sy.domain()[0] : 0), cap = (v) => (y.log ? Math.max(v, sy.domain()[0]) : v);
      if (band?.length) {
        const edge = (i) => d3.line().x((p) => sx(p[0])).y((p) => sy(cap(p[i])))(band);
        plot.append("path").attr("d", d3.area().x((p) => sx(p[0])).y0((p) => sy(cap(p[1]))).y1((p) => sy(cap(p[2])))(band)).style("fill", "var(--s1)").attr("opacity", .2);
        for (const i of [1, 2]) plot.append("path").attr("d", edge(i)).attr("fill", "none").style("stroke", "var(--s1)").attr("opacity", .75).attr("stroke-width", 1);
      }
      for (const r of refs) {
        const g = svg.append("g"), v = isNumber(r.x);
        if (v ? !inside(r.x) : high && !view.inside(m.l, sy(r.y))) continue;
        g.append("line").attr("x1", v ? sx(r.x) : m.l).attr("x2", v ? sx(r.x) : w - m.r).attr("y1", v ? m.t : sy(r.y)).attr("y2", v ? h - m.b : sy(r.y)).style("stroke", r.color ?? SOFT).attr("stroke-dasharray", "2 4").attr("stroke-width", v ? 1.6 : 1);
        if (r.name) callout(g, v ? sx(r.x) - 6 : w - m.r, v ? m.t + 12 : sy(r.y) - 5, r.name, "end");
      }
      const path = d3.line().defined(good).x((p) => sx(p[0])).y((p) => sy(p[1])), marks = new Map();
      shown.forEach((s, i) => {
        if (s.area) plot.append("path").attr("d", d3.area().defined(good).x((p) => sx(p[0])).y0(sy(low)).y1((p) => sy(p[1]))(s.points)).attr("fill", fade(svg, view.id + "g" + i, s.color));
        marks.set(s, plot.append("path").attr("class", "line").attr("data-id", s.key ?? null).attr("d", path(s.points)).attr("fill", "none").style("stroke", s.color).attr("stroke-width", s.width ?? (s.faint ? 1.2 : 2.2)).attr("opacity", s.faint ? .5 : s.opacity ?? 1).attr("stroke-dasharray", s.dash || null).attr("stroke-linejoin", "round").attr("stroke-linecap", s.dash ? null : "round"));
        // An isolated year has no neighbour to connect to, so it needs a dot to be seen.
        s.points.forEach((p, k) => { if (good(p) && !(s.points[k - 1] && good(s.points[k - 1])) && !(s.points[k + 1] && good(s.points[k + 1]))) plot.append("circle").attr("cx", sx(p[0])).attr("cy", sy(p[1])).attr("r", 2.5).attr("data-id", s.key ?? null).style("fill", s.color).attr("opacity", s.faint ? .5 : 1); });
      });
      if (keyed) for (const s of shown) { if (s.key) view.item(s.key, s.points.filter((p) => good(p) && seen(p)).map((p) => [sx(p[0]), sy(p[1])])); }
      else {
        for (const v of new Set(all.map((p) => p[0]))) view.item(v, null, [sx(v), 0, sx(v), h]);
        if (view.chosen.size) { const [a, b] = d3.extent([...view.chosen].map(Number)); plot.insert("rect", ":first-child").attr("x", sx(a) - 2).attr("width", Math.max(4, sx(b) - sx(a) + 4)).attr("y", m.t).attr("height", h - m.t - m.b).style("fill", "var(--accent)").attr("opacity", .16); }
      }
      // Own cases are named at their highest point, because several can share one colour.
      for (const s of shown.filter((q) => q.tag)) {
        const p = d3.greatest(s.points.filter((q) => good(q) && seen(q)), (q) => q[1]);
        if (p) svg.append("text").attr("class", "label halo").attr("x", Math.min(sx(p[0]) + 6, w - 6)).attr("y", Math.max(m.t, sy(p[1]) - 7)).attr("text-anchor", sx(p[0]) > w - 120 ? "end" : "start").text(s.tag);
      }
      const top = bands.length ? d3.greatest(bands, (b) => b[2]) : null;
      if (top && w > 420 && !high) { callout(svg, sx(top[0]) + 6, sy(top[2]) - 6, "P10", "start"); const later = bands.find((b) => b[0] >= top[0] + 3) ?? bands.at(-1); callout(svg, sx(later[0]), sy(cap(later[1])) + 13, "P90"); }
      const mine = shown.find((s) => s.color === FOCUS && s.points.some((p) => good(p) && seen(p)));
      if (mine && !y.domain) {
        const p = d3.greatest(mine.points.filter((q) => good(q) && seen(q)), (q) => q[1]), px = sx(p[0]), best = p[1] >= d3.max(mine.points.filter(good), (q) => q[1]);
        svg.append("circle").attr("cx", px).attr("cy", sy(p[1])).attr("r", 5).style("fill", "var(--surface)").style("stroke", FOCUS).attr("stroke-width", 2.5);
        callout(svg, px + (px > w - 170 ? -10 : 10), Math.max(m.t - 2, sy(p[1]) - 8), `${best ? "Peak" : "Highest here"} ${say(p[1])}, ${when(p[0]).toLowerCase()}`, px > w - 170 ? "end" : "start");
      }
      if (named.length) {
        const ends = named.map((s) => ({ s, p: s.points.filter(good).at(-1) })).map((e) => ({ ...e, y: sy(e.p[1]) + 4 })).sort((a, b) => a.y - b.y);
        ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 13); });
        for (let i = ends.length - 1, limit = h - m.b + 2; i >= 0; i--) { ends[i].y = Math.min(ends[i].y, limit); limit = ends[i].y - 13; }
        for (const e of ends) { svg.append("circle").attr("cx", sx(e.p[0])).attr("cy", sy(e.p[1])).attr("r", 3).style("fill", e.s.color); svg.append("text").attr("class", "label").attr("x", w - m.r + 8).attr("y", e.y).text(e.s.name); }
      }
      const flat = shown.flatMap((s) => s.points.filter((p) => good(p) && seen(p)).map((p) => ({ s, p })));
      const hover = svg.append("g").attr("data-hover", "").attr("pointer-events", "none").attr("visibility", "hidden"), rule = hover.append("line").attr("y1", m.t).attr("y2", h - m.b).style("stroke", SOFT), dots = hover.append("g");
      const find = d3.Delaunay.from(flat, (f) => sx(f.p[0]), (f) => sy(f.p[1]));
      let lit;
      const unlight = () => { if (lit?.faint) marks.get(lit).attr("opacity", .5).attr("stroke-width", 1.2); };
      const leave = () => { hideTip(); hover.attr("visibility", "hidden"); unlight(); lit = null; };
      const dot = (s, p) => dots.append("circle").attr("cx", sx(p[0])).attr("cy", sy(p[1])).attr("r", 4.5).style("fill", s.color).style("stroke", "var(--surface)").attr("stroke-width", 2);
      svg.append("rect").attr("data-hover", "").attr("x", m.l).attr("y", 0).attr("width", Math.max(0, w - m.l - m.r)).attr("height", h - m.b + 8).attr("fill", "transparent").style("cursor", onpick ? "pointer" : null)
        .on("pointermove", (e) => {
          const [px, py] = d3.pointer(e, svg.node());
          if (!flat.length) return;
          const hit = flat[find.find(px, py)];
          if (!hit) return;
          unlight();
          lit = hit.s;
          if (lit.faint) marks.get(lit).attr("opacity", 1).attr("stroke-width", 2.6);
          hover.attr("visibility", "visible");
          rule.attr("x1", sx(hit.p[0])).attr("x2", sx(hit.p[0]));
          dots.selectAll("*").remove();
          if (unify) {
            const at = shown.map((s) => ({ s, p: s.points.find((q) => q[0] === hit.p[0]) })).filter((a) => a.p && good(a.p));
            at.forEach((a) => dot(a.s, a.p));
            showTip(e, [when(hit.p[0]), ...at.sort((a, b) => b.p[1] - a.p[1]).map((a) => ({ text: `${a.s.name}: ${say(a.p[1])}`, color: a.s.color }))]);
          } else {
            dot(hit.s, hit.p);
            const middle = band?.length && shown.find((s) => /median/i.test(s.name))?.points.find((q) => q[0] === hit.p[0]);
            showTip(e, [hit.s.label ?? hit.s.name, `${when(hit.p[0])}: ${say(hit.p[1])}`, middle && !/median/i.test(hit.s.name) ? `Peer median: ${say(middle[1])}` : null, ...(hit.s.info || [])]);
          }
        }).on("pointerleave", leave).on("click", () => { if (lit?.key) onpick?.(lit.key); });
    },
  });
}

/** Inserts null years so a line breaks where a year is missing. */
export function gaps(points) {
  const out = [];
  for (const p of [...points].sort((a, b) => a[0] - b[0])) {
    const before = out.at(-1);
    if (before && p[0] - before[0] > 1) out.push([before[0] + 1, null]);
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- bars

/** Yearly bars. stack: values add up (negatives go below zero); otherwise bars stand side by side. */
export function bars({ rows, keys, x = "year", y = {}, stack = true, totals, ...rest }) {
  const kept = keys.filter((k) => rows.some((r) => isNumber(r[k.key]) && r[k.key] !== 0));
  return figure({
    axes: "x", ...rest, describe: (ids) => { const got = rows.filter((r) => ids.has(String(r[x]))), [a, b] = d3.extent(got, (r) => r[x]); return { text: `${a === b ? a : `${a} to ${b}`}. ${kept.map((k) => `${k.name}: ${smart(d3.sum(got, (r) => r[k.key]))} in all`).join(", ")}.`, rows: got }; }, data: kept.length ? rows : [], legend: kept.map((k) => ({ name: k.name, color: k.color, shape: "block" })),
    draw(svg, w, h, view) {
      const kept = keys.filter((k) => rows.some((r) => isNumber(r[k.key]) && r[k.key] !== 0) && !view.hidden(k.name, k.color));
      const m = { l: 58, r: 10, t: 24, b: 26 };
      const first = d3.min(rows, (r) => r[x]), final = d3.max(rows, (r) => r[x]), by = new Map(rows.map((r) => [r[x], r]));
      const line = view.fit("x", d3.scaleLinear([first - .5, final + .5], [m.l, w - m.r]), { min: 2 }), years = d3.range(Math.max(first, Math.ceil(line.domain()[0] - .499)), Math.min(final, Math.floor(line.domain()[1] + .499)) + 1);
      const gapped = years.length > w / 9 ? .1 : .26, pitch = line(1) - line(0), sx = Object.assign((v) => line(v - .5) + pitch * gapped / 2, { bandwidth: () => pitch * (1 - gapped), step: () => pitch });
      view.frame(m.l, m.t, w - m.r, h - m.b);
      const total = (r, sign) => d3.sum(kept, (k) => (Math.sign(r[k.key]) === sign ? r[k.key] : 0)), near = years.map((v) => by.get(v)).filter(Boolean);
      const sy = d3.scaleLinear(stack ? [d3.min(near, (r) => total(r, -1)) ?? 0, d3.max(near, (r) => total(r, 1)) || 1] : extent(near.flatMap((r) => kept.map((k) => r[k.key]))), [h - m.b, m.t]).nice(5);
      yAxis(svg, sy, m.l, w - m.r, y);
      const step = Math.ceil(years.length / Math.max(2, Math.floor((w - m.l) / 46)));
      svg.append("g").selectAll("text").data(years.filter((v) => v % step === 0 && view.inside(sx(v) + sx.bandwidth() / 2))).join("text").attr("x", (v) => sx(v) + sx.bandwidth() / 2).attr("y", h - m.b + 18).attr("text-anchor", "middle").text(String);
      const glow = svg.append("rect").attr("data-hover", "").attr("y", m.t).attr("height", h - m.t - m.b).attr("width", sx.step()).style("fill", "var(--ink)").attr("opacity", .08).attr("visibility", "hidden");
      const holder = svg.append("g").attr("clip-path", view.clip(svg, view.id + "b", [m.l, 0, w - m.r, h]));
      for (const year of years) {
        const r = by.get(year);
        if (!r) continue;
        view.item(year, null, [sx(year), m.t, sx(year) + sx.bandwidth(), h - m.b]);
        let up = 0, down = 0;
        kept.forEach((k, i) => {
          const v = r[k.key];
          if (!isNumber(v) || v === 0) return;
          let from = 0, left = sx(year), width = sx.bandwidth();
          if (stack) { from = v > 0 ? up : down; if (v > 0) up += v; else down += v; } else { width /= kept.length; left += i * width; }
          const a = sy(from), b = sy(from + v), size = Math.abs(a - b);
          holder.append("rect").attr("data-id", year).attr("x", left).attr("y", Math.min(a, b)).attr("rx", size > 4 && width > 6 ? 1.5 : 0).attr("width", Math.max(.6, width - (stack || width < 4 ? 0 : 1))).attr("height", Math.max(.5, size - (stack && size > 3 ? 1 : 0))).style("fill", k.color);
        });
      }
      if (sy.domain()[0] < 0) svg.append("line").attr("x1", m.l).attr("x2", w - m.r).attr("y1", sy(0)).attr("y2", sy(0)).style("stroke", SOFT);
      svg.append("rect").attr("x", m.l).attr("y", 0).attr("width", Math.max(0, w - m.l - m.r)).attr("height", h).attr("fill", "transparent").on("pointermove", (e) => {
        const year = Math.max(years[0], Math.min(years.at(-1), Math.round(line.invert(d3.pointer(e, svg.node())[0])))), r = by.get(year), values = r ? kept.filter((k) => isNumber(r[k.key])) : [];
        glow.attr("x", sx(year) - (sx.step() - sx.bandwidth()) / 2).attr("visibility", "visible");
        showTip(e, [String(year), ...(values.length ? values.map((k) => ({ text: `${k.name}: ${smart(r[k.key])}`, color: k.color })) : ["Not reported"]), totals && values.length > 1 ? `${totals}: ${smart(d3.sum(values, (k) => r[k.key]))}` : null]);
      }).on("pointerleave", () => { hideTip(); glow.attr("visibility", "hidden"); });
    },
  });
}

const idOf = (r, name) => String(r.fldName ?? r.id ?? name(r));
/** Names and the middle value of the selected rows. */
const middle = (rows, name, parts) => (ids) => { const got = rows.filter((r) => ids.has(idOf(r, name))); return { names: got.map(name), text: got.length > 1 ? parts.map(([key, label, show]) => `Median ${label}: ${show(d3.median(got, (r) => r[key]))}`).join(". ") + "." : "", rows: got.map((r) => ({ name: name(r), ...Object.fromEntries(parts.map(([key]) => [key, r[key]])) })) }; };

/** Ranked horizontal bars, one per field. */
export function ranking({ rows, value, name, color, focus, format = smart, unit = "", median = true, ...rest }) {
  const list = rows.filter((r) => isNumber(r[value])).sort((a, b) => b[value] - a[value]);
  return figure({
    axes: "x", ...rest, data: list.map((r) => ({ field: name(r), [value]: r[value] })), height: 34 + list.length * 21, describe: middle(list, name, [[value, "value", format]]),
    draw(svg, w, h, view) {
      const left = Math.min(w > 800 ? 210 : 150, w * .34), right = w - 62, sx = view.fit("x", d3.scaleLinear(extent(list.map((r) => r[value])), [left, right])), held = (v) => Math.max(left, Math.min(right, v));
      view.frame(left, 20, right, h);
      if (view.zoomed()) { const ticks = sx.ticks(4), words = labels(ticks, format); svg.append("g").selectAll("text").data(ticks).join("text").attr("x", sx).attr("y", 12).attr("text-anchor", "middle").text((_, i) => words[i]); }
      list.forEach((r, i) => view.item(idOf(r, name), null, [0, 27 + i * 21, w, 43 + i * 21]));
      const g = svg.append("g").selectAll("g").data(list).join("g").attr("data-id", (r) => idOf(r, name)).attr("transform", (_, i) => `translate(0,${26 + i * 21})`);
      g.append("text").attr("class", (r) => (focus(r) ? "label" : "")).attr("x", left - 8).attr("y", 12).attr("text-anchor", "end").style("fill", (r) => (focus(r) ? FOCUS : null)).text((r) => { const t = name(r); return t.length * 6.1 > left ? t.slice(0, left / 6.6) + "…" : t; });
      g.append("rect").attr("x", (r) => held(Math.min(sx(0), sx(r[value])))).attr("y", 2).attr("height", 14).attr("rx", 2).attr("width", (r) => Math.max(view.zoomed() ? 0 : 1, Math.abs(held(sx(r[value])) - held(sx(0))))).style("fill", (r) => (focus(r) ? FOCUS : r.kind === "mine" ? INK : color(r))).attr("opacity", (r) => (r.kind === "discovery" ? .5 : 1));
      g.append("text").attr("x", (r) => held(Math.max(sx(0), sx(r[value]))) + 6).attr("y", 13).text((r) => format(r[value]));
      g.append("rect").attr("width", w).attr("height", 21).attr("fill", "transparent").on("pointermove", (e, r) => showTip(e, [name(r), `${format(r[value])} ${unit}`])).on("pointerleave", hideTip);
      if (median && list.filter(reported).length > 2) {
        const v = d3.median(list.filter(reported), (r) => r[value]);
        if (!view.inside(sx(v))) return;
        svg.append("line").attr("x1", sx(v)).attr("x2", sx(v)).attr("y1", 20).attr("y2", h).style("stroke", INK).attr("stroke-dasharray", "3 4");
        if (!view.zoomed()) svg.append("text").attr("class", "label").attr("x", sx(v)).attr("y", 13).attr("text-anchor", sx(v) > w * .7 ? "end" : "middle").text(`Median ${format(v)}`);
      }
    },
  });
}

// ---------------------------------------------------------------- distributions and scatter

/** One row per category: every field as a dot, the middle half as a bar, the median as a tick. */
export function spread({ rows, value, cat, name, focus, log, format = smart, unit, onpick, ...rest }) {
  const list = rows.filter((r) => isNumber(r[value]) && (!log || r[value] > 0));
  const groups = d3.groups(list, cat.raw).map(([, v]) => ({ name: cat.name(v[0]), color: cat.color(v[0]), rows: v, median: d3.median(v.filter(reported), (r) => r[value]) })).sort((a, b) => (b.median ?? -1) - (a.median ?? -1));
  return figure({
    axes: "x", ...rest, describe: middle(list, name, [[value, "value", format]]), legend: kinds(list), subtitle: rest.subtitle ?? `${unit.replace(/\.$/, "")}. Bar: middle half of the group. Tick: median.`, data: list.map((r) => ({ field: name(r), group: cat.name(r), [value]: r[value] })), height: 32 + groups.length * 58,
    draw(svg, w, h, view) {
      const sx = (log ? d3.scaleLog() : d3.scaleLinear()).domain(extent(list.map((r) => r[value]), log)).range([10, w - 12]);
      if (!log) sx.nice();
      view.fit("x", sx);
      view.frame(10, 0, w - 12, h - 22);
      const cut = view.zoomed(), safe = cut ? view.clip(svg, view.id + "s", [6, 0, w - 8, h - 22]) : null;
      const ticks = log ? logTicks(sx) : sx.ticks(w < 420 ? 4 : 6), words = labels(ticks, (t) => format(t).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")), axis = svg.append("g").attr("class", "axis");
      axis.selectAll("line").data(ticks).join("line").attr("x1", sx).attr("x2", sx).attr("y1", 0).attr("y2", h - 22);
      axis.selectAll("text").data(ticks).join("text").attr("x", sx).attr("y", h - 6).attr("text-anchor", "middle").text((_, i) => words[i]);
      groups.forEach((g, i) => {
        const top = i * 58, mid = top + 37, v = g.rows.filter(reported).map((r) => r[value]);
        svg.append("text").attr("class", "label").attr("x", 10).attr("y", top + 15).text(`${g.name} (${v.length})`);
        if (v.length > 3) svg.append("rect").attr("clip-path", safe).attr("x", sx(d3.quantile(v, .25))).attr("width", Math.max(1, sx(d3.quantile(v, .75)) - sx(d3.quantile(v, .25)))).attr("y", mid - 8).attr("height", 16).attr("rx", 2).style("fill", g.color).attr("opacity", .28);
        if (isNumber(g.median) && view.inside(sx(g.median))) svg.append("rect").attr("x", sx(g.median) - 1).attr("width", 2).attr("y", mid - 16).attr("height", 32).style("fill", INK);
        // Dots are pushed apart sideways to the axis, so every field stays visible at its own value.
        const spot = new Map(g.rows.filter((r) => !cut || view.inside(sx(r[value]))).map((r) => [r, { x: sx(r[value]), y: mid, home: sx(r[value]), r: focus(r) ? 8 : 5.2 }])), room = 17;
        d3.forceSimulation([...spot.values()]).force("x", d3.forceX((n) => n.home).strength(1)).force("y", d3.forceY(mid).strength(.08)).force("apart", d3.forceCollide((n) => n.r).iterations(3)).stop().tick(90);
        const dots = g.rows.filter((r) => !focus(r)).concat(g.rows.filter(focus)).filter((r) => spot.has(r) && (focus(r) || !view.hidden(r.kind ? KIND[r.kind] : "Field", "")));
        dots.forEach((r) => view.item(idOf(r, name), [[spot.get(r).home, Math.max(mid - room, Math.min(mid + room, spot.get(r).y))]]));
        svg.append("g").selectAll("path").data(dots).join("path").attr("data-id", (r) => idOf(r, name)).attr("transform", (r) => `translate(${spot.get(r).home},${Math.max(mid - room, Math.min(mid + room, spot.get(r).y))})`).attr("d", (r) => mark(r, focus(r) ? 7 : r.kind === "mine" ? 6 : 4.5))
          .each(function (r) { paint(d3.select(this), r, focus(r) ? FOCUS : g.color); }).style("cursor", onpick ? "pointer" : null)
          .on("pointermove", (e, r) => showTip(e, [name(r), `${format(r[value])} ${unit || ""}`, g.name])).on("pointerleave", hideTip).on("click", (_, r) => onpick?.(r));
      });
    },
  });
}

export function scatter({ rows, x, y, size, cat, name, focus, info = () => [], labels = true, medians = false, refs = [], onpick, height = 480, ...rest }) {
  const list = rows.filter((r) => isNumber(r[x.key]) && isNumber(r[y.key]) && (!x.log || r[x.key] > 0) && (!y.log || r[y.key] > 0));
  return figure({
    axes: "xy", ...rest, describe: middle(list, name, [[x.key, x.label, x.say ?? x.format ?? smart], [y.key, y.label, y.say ?? y.format ?? smart]]), height, legend: [...(cat?.legend() ?? []).map((l) => ({ ...l, shape: "dot" })), ...kinds(list, true), ...refs.map((r) => ({ name: r.name, color: SOFT, shape: "dash" }))],
    data: list.map((r) => ({ field: name(r), [x.key]: r[x.key], [y.key]: r[y.key], ...(size ? { [size]: r[size] } : {}) })),
    draw(svg, w, h, view) {
      const showing = list.filter((r) => focus(r) || !(r.kind && view.hidden(KIND[r.kind], "")) && (r.kind === "mine" || !cat || !view.hidden(cat.name?.(r) ?? cat.key?.(r), cat.color(r))));
      const m = { l: 54, r: 16, t: 28, b: 44 };
      const sx = (x.log ? d3.scaleLog() : x.root ? d3.scaleSqrt() : d3.scaleLinear()).domain(x.domain ?? extent(list.map((r) => r[x.key]), x.log)).range([m.l, w - m.r]);
      const sy = (y.log ? d3.scaleLog() : d3.scaleLinear()).domain(y.domain ?? extent(list.map((r) => r[y.key]), y.log)).range(y.flip ? [m.t, h - m.b] : [h - m.b, m.t]);
      if (!x.log && !x.domain) sx.nice(); if (!y.log && !y.domain) sy.nice();
      view.fit("x", sx, { min: x.format === String ? 2 : 0 }); view.fit("y", sy);
      view.frame(m.l, m.t, w - m.r, h - m.b);
      const visible = view.zoomed() ? showing.filter((r) => view.inside(sx(r[x.key]), sy(r[y.key]))) : showing;
      yAxis(svg, sy, m.l, w - m.r, y);
      xAxis(svg, sx, h - m.b, { ...x, right: w - m.r });
      const clip = "c" + Math.random().toString(36).slice(2);
      svg.append("clipPath").attr("id", clip).append("rect").attr("x", m.l).attr("y", m.t).attr("width", w - m.l - m.r).attr("height", h - m.t - m.b);
      refs.forEach((r) => svg.append("path").attr("clip-path", `url(#${clip})`).attr("d", d3.line()(r.points.map(([a, b]) => [sx(a), sy(b)]))).attr("fill", "none").style("stroke", SOFT).attr("stroke-dasharray", "3 5"));
      if (medians && showing.filter(reported).length > 4) {
        const mx = d3.median(showing.filter(reported), (r) => r[x.key]), my = d3.median(showing.filter(reported), (r) => r[y.key]), across = view.inside(sx(mx)), up = view.inside(m.l, sy(my));
        if (across) svg.append("line").attr("x1", sx(mx)).attr("x2", sx(mx)).attr("y1", m.t).attr("y2", h - m.b).style("stroke", INK).attr("opacity", .45);
        if (up) svg.append("line").attr("x1", m.l).attr("x2", w - m.r).attr("y1", sy(my)).attr("y2", sy(my)).style("stroke", INK).attr("opacity", .45);
        if (across) callout(svg, sx(mx) + 5, h - m.b - 6, `Median ${(x.say ?? x.format ?? smart)(mx)}`, "start");
        if (up) callout(svg, w - m.r, sy(my) - 5, `Median ${(y.say ?? y.format ?? smart)(my)}`, "end");
      }
      const radius = d3.scaleSqrt([0, d3.max(list, (r) => (size ? r[size] : 1)) || 1], [4, 22]), rr = (r) => (size ? radius(Math.max(0, r[size] || 0)) : 6), first = (r) => (focus(r) ? 2 : r.kind === "mine" ? 1 : 0);
      visible.forEach((r) => view.item(idOf(r, name), [[sx(r[x.key]), sy(r[y.key])]]));
      svg.append("g").attr("clip-path", view.zoomed() ? view.clip(svg, view.id + "z", [m.l - 8, m.t - 8, w - m.r + 8, h - m.b + 8]) : null).selectAll("path").data([...visible].sort((a, b) => first(a) - first(b) || rr(b) - rr(a))).join("path").attr("data-id", (r) => idOf(r, name)).attr("transform", (r) => `translate(${sx(r[x.key])},${sy(r[y.key])})`).attr("d", (r) => mark(r, rr(r)))
        .each(function (r) { paint(d3.select(this), r, focus(r) ? FOCUS : cat ? cat.color(r) : SERIES[0], focus(r) ? .95 : .72); }).style("cursor", onpick ? "pointer" : null)
        .on("pointermove", (e, r) => showTip(e, [name(r), `${x.label}: ${(x.say ?? smart)(r[x.key])}`, `${y.label}: ${(y.say ?? y.format ?? smart)(r[y.key])}`, ...info(r)])).on("pointerleave", hideTip).on("click", (_, r) => onpick?.(r));
      if (!labels) return;
      // Names only where they do not collide; the field in focus always gets one.
      // Where all dots are the same small size, a name must not cover a dot either, and may move to its side.
      const taken = size ? [] : visible.map((r) => [sx(r[x.key]) - 6, sy(r[y.key]) - 6, sx(r[x.key]) + 6, sy(r[y.key]) + 6]), clear = (b) => b[0] >= m.l && b[2] <= w && b[1] >= 14 && !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
      for (const r of [...visible].sort((a, b) => first(b) - first(a) || rr(b) - rr(a))) {
        const t = name(r), px = sx(r[x.key]), cy = sy(r[y.key]), half = t.length * 3.1, spots = [["middle", px, cy - rr(r) - 5], ...(size ? [] : [["start", px + 10, cy + 4], ["end", px - 10, cy + 4], ["middle", px, cy + rr(r) + 13]])];
        const box = ([side, tx, ty]) => { const left = side === "middle" ? tx - half : side === "end" ? tx - 2 * half : tx; return [left, ty - 10, left + 2 * half, ty + 2]; };
        let spot = spots.find((p) => clear(box(p)));
        if (!spot) { if (!first(r)) continue; spot = [px + half > w ? "end" : "middle", px, spots[0][2]]; }
        taken.push(box(spot));
        svg.append("text").attr("class", "label halo").attr("x", spot[1]).attr("y", spot[2]).attr("text-anchor", spot[0]).style("fill", focus(r) ? FOCUS : null).attr("pointer-events", "none").text(t);
      }
    },
  });
}

// ---------------------------------------------------------------- position strips

/** Where the field in focus sits among its peers, metric by metric. */
export function strips(rows, current, metrics, name, tail = null) {
  const out = [];
  for (const m of metrics) {
    const list = rows.filter((r) => isNumber(r[m.key]) && (!m.log || r[m.key] > 0)).sort((a, b) => a[m.key] - b[m.key]);
    if (list.length < 4) continue;
    const mine = current?.[m.key], has = isNumber(mine) && (!m.log || mine > 0), below = has ? list.filter((r) => r[m.key] < mine).length / Math.max(1, list.length - (list.some((r) => r.fldName === current.fldName) ? 1 : 0)) : null;
    const holder = el("div");
    const say = m.format ?? smart;
    out.push(el("div", { class: "strip" }, el("div", {}, m.name, el("br"), el("small", {}, m.unit)), holder, el("div", {}, el("b", {}, has ? say(mine) : "—"), el("small", {}, has ? `Higher than ${Math.round(100 * Math.min(1, below))}%` : "Not reported"))));
    new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      if (!w) return;
      const sx = (m.log ? d3.scaleLog() : d3.scaleLinear()).domain(tail && has ? d3.extent([list[0][m.key], list.at(-1)[m.key], mine]) : [list[0][m.key], list.at(-1)[m.key]]).range([7, w - 7]);
      if (sx.domain()[0] === sx.domain()[1]) sx.domain(m.log ? [sx.domain()[0] / 2, sx.domain()[0] * 2] : [sx.domain()[0] - 1, sx.domain()[0] + 1]);
      const svg = d3.create("svg").attr("viewBox", `0 0 ${w} 30`).attr("aria-hidden", "true");
      svg.append("line").attr("x1", 0).attr("x2", w).attr("y1", 15).attr("y2", 15).style("stroke", "var(--line)");
      if (tail) { const [a, z] = [tail, 1 - tail].map((q) => sx(d3.quantile(list, q, (r) => r[m.key]))); svg.append("rect").attr("x", a).attr("width", Math.max(2, z - a)).attr("y", 6).attr("height", 18).attr("rx", 2).style("fill", SERIES[0]).attr("opacity", .18); }
      svg.append("g").selectAll("circle").data(list).join("circle").attr("cx", (r) => sx(r[m.key])).attr("cy", 15).attr("r", 4).style("fill", SERIES[0]).attr("opacity", .5).on("pointermove", (e, r) => showTip(e, [name(r), `${say(r[m.key])} ${m.unit}`])).on("pointerleave", hideTip);
      const mid = sx(d3.median(list, (r) => r[m.key]));
      svg.append("rect").attr("x", mid - 1).attr("width", 2).attr("y", 5).attr("height", 20).style("fill", INK);
      if (has) svg.append("circle").attr("cx", sx(mine)).attr("cy", 15).attr("r", 8).style("fill", FOCUS).style("stroke", "var(--surface)").attr("stroke-width", 2).attr("pointer-events", "none");
      holder.replaceChildren(svg.node());
    }).observe(holder);
  }
  return out.length ? el("div", { class: "strips" }, out) : null;
}

/** Produced, remaining and recoverable volume on one bar scaled to the volume in place. */
export function volumeBar(g) {
  const produced = g.produced, end = isNumber(g.remaining) ? produced + g.remaining : null, top = Math.max(...[g.in_place, end, g.recoverable, produced].filter(isNumber));
  const complete = [produced, g.remaining, g.recoverable, g.in_place].every(isNumber) && top > 0;
  return figure({
    title: `${g.product}, ${g.unit}`, subtitle: complete ? `${smart(produced)} produced of ${smart(g.recoverable)} recoverable and ${smart(g.in_place)} in place.` : null, height: 74, empty: complete ? null : `Produced, remaining and in-place ${g.product.toLowerCase()} volumes are not all reported.`, data: [g],
    legend: [{ name: "Produced", color: SERIES[0], shape: "block" }, { name: "Remaining", color: SERIES[1], shape: "block" }, { name: "Recoverable estimate", color: FOCUS }],
    draw(svg, w) {
      const sx = d3.scaleLinear([0, top], [0, w]);
      svg.append("rect").attr("width", w).attr("y", 8).attr("height", 30).style("fill", "var(--raised)");
      svg.append("rect").attr("width", sx(produced)).attr("y", 8).attr("height", 30).style("fill", SERIES[0]);
      svg.append("rect").attr("x", sx(produced) + 2).attr("width", Math.max(0, sx(g.remaining) - 2)).attr("y", 8).attr("height", 30).style("fill", SERIES[1]);
      svg.append("rect").attr("x", Math.min(w - 3, sx(g.recoverable) - 1.5)).attr("width", 3).attr("y", 2).attr("height", 42).style("fill", FOCUS);
      svg.append("text").attr("y", 62).text("0");
      svg.append("text").attr("x", w).attr("y", 62).attr("text-anchor", "end").text(`${smart(top)}${top === g.in_place ? " in place" : ""}`);
    },
  });
}

// ---------------------------------------------------------------- aurora

/** Every producing field as a curtain of light: height is annual volume, position is calendar year, newest fields in front. */
export function aurora(profiles, focus, label, unit, onpick) {
  const canvas = el("canvas", { role: "img", "aria-label": "Annual production of every field in the comparison, by calendar year. The same values are in the production profile chart and its CSV." });
  const node = el("div", { class: "aurora" }, canvas, el("p", {}, "Each curtain is one field's annual production. Touch one to name it, select it to put it in focus."));
  const fields = d3.groups(profiles.filter((p) => isNumber(p.raw)), (p) => p.fldName).map(([key, rows]) => ({ key, rows: rows.sort((a, b) => a.year - b.year), start: d3.min(rows, (r) => r.year) })).filter((f) => f.rows.length > 1).sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
  if (fields.length < 2) return null;
  let hover = null, shapes = [];
  const domain = [d3.min(fields, (f) => f.start), d3.max(fields, (f) => f.rows.at(-1).year)], peak = d3.max(fields, (f) => d3.max(f.rows, (r) => r.raw));
  function paint() {
    const w = node.clientWidth, h = Math.min(400, Math.max(270, w * .3));
    if (!w) return;
    const ratio = Math.min(2, devicePixelRatio || 1), css = getComputedStyle(document.documentElement), color = (n) => css.getPropertyValue(n).trim(), light = document.documentElement.dataset.theme === "light";
    canvas.width = w * ratio; canvas.height = h * ratio; canvas.style.height = h + "px";
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    const pad = parseFloat(getComputedStyle(document.getElementById("main")).paddingLeft) || 16;
    const x = d3.scaleLinear(domain, [pad, w - pad]), rowY = d3.scaleLinear([0, fields.length - 1], [h * .42, h - 34]), tall = d3.scaleSqrt([0, peak], [0, h * .4]);
    const tint = d3.scaleLinear([0, .5, 1], [color("--s3"), color("--s1"), color("--s2")]).interpolate(d3.interpolateRgb);
    c.font = "12px Roboto, sans-serif"; c.textAlign = "center"; c.fillStyle = color("--soft");
    for (const t of x.ticks(w < 600 ? 4 : 9)) c.fillText(String(t), x(t), h - 8);
    shapes = fields.map((f, i) => {
      const base = rowY(i), pts = [[f.start - .5, 0], ...f.rows.map((r) => [r.year, r.raw]), [f.rows.at(-1).year + .5, 0]];
      const shape = new Path2D(d3.area().x((p) => x(p[0])).y0(base).y1((p) => base - tall(p[1])).curve(d3.curveMonotoneX)(pts)), edge = new Path2D(d3.line().x((p) => x(p[0])).y((p) => base - tall(p[1])).curve(d3.curveMonotoneX)(pts));
      return { f, shape, edge, base, top: base - tall(d3.max(f.rows, (r) => r.raw)), color: tint(i / (fields.length - 1)) };
    });
    const one = (s, strong) => {
      const main = strong ? color("--focus") : s.color, g = c.createLinearGradient(0, s.top, 0, s.base), rgb = d3.color(main);
      g.addColorStop(0, rgb.copy({ opacity: strong ? .75 : light ? .42 : .5 })); g.addColorStop(1, rgb.copy({ opacity: 0 }));
      c.fillStyle = g; c.fill(s.shape);
      c.strokeStyle = main; c.globalAlpha = strong ? 1 : .8; c.lineWidth = strong ? 2.4 : 1; c.stroke(s.edge); c.globalAlpha = 1;
    };
    shapes.filter((s) => s.f.key !== focus).forEach((s) => one(s, s.f.key === hover));
    const mine = shapes.find((s) => s.f.key === focus);
    if (mine) {
      one(mine, true);
      const best = d3.greatest(mine.f.rows, (r) => r.raw);
      c.fillStyle = color("--focus"); c.font = "600 13px Roboto, sans-serif"; c.textAlign = x(best.year) > w * .85 ? "right" : x(best.year) < w * .12 ? "left" : "center";
      c.fillText(label(focus), x(best.year), mine.top - 8);
    }
    canvas.pick = (px, py) => {
      const test = (s) => c.isPointInPath(s.shape, px * ratio, py * ratio);
      const found = [...shapes].reverse().find(test);
      return found && { field: found.f, row: d3.least(found.f.rows, (r) => Math.abs(x(r.year) - px)) };
    };
  }
  canvas.addEventListener("pointermove", (e) => {
    const hit = canvas.pick?.(e.offsetX, e.offsetY), key = hit?.field.key ?? null;
    if (hit) showTip(e, [label(key), `${hit.row.year}: ${smart(hit.row.raw)} ${unit}`]); else hideTip();
    if (key !== hover) { hover = key; paint(); }
  });
  canvas.addEventListener("pointerleave", () => { hideTip(); if (hover) { hover = null; paint(); } });
  canvas.addEventListener("click", (e) => { const hit = canvas.pick?.(e.offsetX, e.offsetY); if (hit) onpick(hit.field.key); });
  new ResizeObserver(paint).observe(node);
  const repaint = () => (node.isConnected ? paint() : removeEventListener("themechange", repaint));
  addEventListener("themechange", repaint);
  return node;
}
