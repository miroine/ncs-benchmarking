/** Zoom, pan and select for every chart: mouse wheel, pinch, drag, and the buttons above the plot. */
import { el } from "./util.js";

const d3 = window.d3;
/** A view can offer to use the selected fields as its peer group. Set by the view, cleared when another one opens. */
export const peers = { use: null };

const DRAW = {
  zoom: "M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3M8 5.8v4.4M5.8 8h4.4", pan: "M8 1.8v12.4M1.8 8h12.4M6.2 3.6 8 1.8l1.8 1.8M6.2 12.4 8 14.2l1.8-1.8M3.6 6.2 1.8 8l1.8 1.8M12.4 6.2 14.2 8l-1.8 1.8",
  select: "M2.5 4.5v-2h2M7 2.5h2M11.5 2.5h2v2M13.5 7v1M2.5 7v2M2.5 11.5v2h2M7 13.5h1M8.5 8.5l5.5 2-2.4 1.1L10.5 14z", plus: "M8 3.2v9.6M3.2 8h9.6", minus: "M3.2 8h9.6", reset: "M2.6 8 8 3l5.4 5M4.2 6.8V13h7.6V6.8" };
const icon = (name) => { const s = d3.create("svg").attr("viewBox", "0 0 16 16").attr("width", 17).attr("height", 17).attr("aria-hidden", "true"); s.append("path").attr("d", DRAW[name]); return s.node(); };
const button = (name, label, onclick, extra = {}) => el("button", { type: "button", "aria-label": label, title: label, onclick, ...extra }, icon(name));

// The wheel zooms only after the mouse has moved over a chart since the page last scrolled, so scrolling past a chart never gets stuck in it.
let mouse = [NaN, NaN], resting = true;
addEventListener("pointermove", (e) => { if (e.clientX !== mouse[0] || e.clientY !== mouse[1]) { mouse = [e.clientX, e.clientY]; resting = false; } }, { passive: true, capture: true });
addEventListener("scroll", () => (resting = true), { passive: true, capture: true });

const CLOSEST = 1 / 250;

/** axes: "xy", "x" or "". square keeps both directions at the same scale, for maps. */
export function plotter({ area, axes, square = false, redraw, hide, changed }) {
  const win = {}, base = {}, now = {}, least = {}, chosen = new Set();
  let box = [0, 0, 0, 0], items = [], anchor = null, tool = matchMedia("(pointer: coarse)").matches ? null : "zoom", picked = false, start = null, dragging = false, settled = true, frame = 0;
  const live = () => axes && !area.closest(".sheet"), later = () => { frame ||= requestAnimationFrame(() => { frame = 0; redraw(); }); };
  const at = (e) => { const r = area.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, clampTo = ([x, y]) => [Math.max(box[0], Math.min(box[2], x)), Math.max(box[1], Math.min(box[3], y))];
  const within = ([x, y]) => x >= box[0] - 3 && x <= box[2] + 3 && y >= box[1] - 12 && y <= box[3] + 3;

  const view = {
    /** Call once an axis has its full scale. Applies the zoom and remembers the scale for the mouse. `whole` is the full extent where the chart fits itself to what is shown. */
    fit(axis, scale, { min = 0, whole = scale } = {}) { base[axis] = whole.copy(); least[axis] = min; if (win[axis]) scale.domain(win[axis]); now[axis] = scale; return scale; },
    frame(x0, y0, x1, y1, from = null) { box = [x0, y0, x1, y1]; anchor = from; }, zoomed: (axis) => (axis ? !!win[axis] : !!(win.x || win.y)),
    inside: (x, y) => x >= box[0] - 1 && x <= box[2] + 1 && (y === undefined || (y >= box[1] - 1 && y <= box[3] + 1)),
    /** Something the select tool can catch: its points, or the box it fills. */
    item(id, points, rect) { if (live()) items.push({ id: String(id), points, rect }); },
    clip(svg, id, [x0, y0, x1, y1]) { svg.append("clipPath").attr("id", id).append("rect").attr("x", x0).attr("y", y0).attr("width", Math.max(0, x1 - x0)).attr("height", Math.max(0, y1 - y0)); return `url(#${id})`; },
    chosen, begin: () => { items = []; },
    finish(svg) { svg.selectAll("[data-id]").each(function () { const on = chosen.has(this.dataset.id); this.classList.toggle("dim", chosen.size > 0 && !on); this.classList.toggle("lit", on); }); buttons(); },
  };

  // ---------------------------------------------------------------- zoom and pan, worked out in pixels so it holds for any scale

  const place = (axis, domain, out) => {
    const b = base[axis], r = b.range(), u = domain.map(b), span = Math.abs(u[1] - u[0]) / Math.abs(r[1] - r[0]);
    if (!Number.isFinite(span)) return false;
    if (out) {
      if (span >= .995) { delete win[axis]; return true; }
      const low = Math.min(...u), high = Math.max(...u), first = Math.min(...r), last = Math.max(...r), move = low < first ? first - low : high > last ? last - high : 0;
      domain = u.map((v) => b.invert(v + move));
    } else if (span < CLOSEST || Math.abs(domain[1] - domain[0]) < least[axis]) return false;
    win[axis] = domain;
    return true;
  };
  function zoomBy(factor, [cx, cy]) {
    let moved = false;
    for (const axis of axes) {
      if (!now[axis] || (factor > 1 && !win[axis])) continue;
      const s = now[axis], c = axis === "x" ? cx : cy;
      moved = place(axis, s.range().map((p) => s.invert(c + (p - c) * factor)), factor > 1) || moved;
    }
    if (square && moved && !(win.x && win.y)) { delete win.x; delete win.y; }
    if (moved) { hide(); later(); }
    return moved;
  }
  const centre = () => [(box[0] + box[2]) / 2, anchor === "bottom" ? box[3] : (box[1] + box[3]) / 2];
  const reset = () => { delete win.x; delete win.y; later(); };
  const shift = (scales, dx, dy) => {
    for (const axis of axes) {
      const s = scales[axis], r = s.range(), d = axis === "x" ? dx : dy, full = base[axis].range(), mid = base[axis](s.invert((r[0] + r[1]) / 2 - d));
      if (mid >= Math.min(...full) && mid <= Math.max(...full)) win[axis] = r.map((p) => s.invert(p - d));
    }
    later();
  };

  // ---------------------------------------------------------------- select

  const hits = (rect) => items.filter((i) => (i.rect ? i.rect[0] <= rect[2] && i.rect[2] >= rect[0] && i.rect[1] <= rect[3] && i.rect[3] >= rect[1] : i.points.some(([x, y]) => x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3]))).map((i) => i.id);
  const choose = (ids, add) => { if (!add) chosen.clear(); ids.forEach((id) => chosen.add(id)); changed(); redraw(); };
  const clear = () => { if (chosen.size) { chosen.clear(); changed(); redraw(); } };
  function touch([x, y]) {
    let best = null, near = 16;
    for (const i of items) { const d = i.rect ? (x >= i.rect[0] && x <= i.rect[2] && y >= i.rect[1] && y <= i.rect[3] ? 0 : Infinity) : d3.min(i.points, (p) => Math.hypot(p[0] - x, p[1] - y)) ?? Infinity; if (d < near) { near = d; best = i.id; } }
    if (best === null) return;
    chosen.has(best) ? chosen.delete(best) : chosen.add(best);
    changed(); redraw();
  }

  // ---------------------------------------------------------------- pointer

  const marquee = el("div", { class: "marquee", hidden: true }), fingers = new Map();
  let pinch = null;
  const rectOf = (a, b) => { const r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; if (!axes.includes("y") && start.tool === "zoom") { r[1] = box[1]; r[3] = box[3]; } else if (start.tool === "zoom" && !square) { if (r[3] - r[1] < 14) { r[1] = box[1]; r[3] = box[3]; start.only = "x"; } else if (r[2] - r[0] < 14) { r[0] = box[0]; r[2] = box[2]; start.only = "y"; } else start.only = null; } return r; };
  const stop = () => { start = null; dragging = false; marquee.hidden = true; area.classList.remove("dragging"); };
  const two = () => { const [a, b] = [...fingers.values()]; return { gap: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };

  if (axes) {
    area.append(marquee);
    area.addEventListener("wheel", (e) => {
      if (!live() || !within(at(e)) || (resting && !e.ctrlKey && !area.closest("dialog"))) return;
      const amount = e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 300 : 1) * (e.ctrlKey ? 6 : 1);
      // Zooming out at the full view lets the page scroll on.
      if (amount > 0 && !view.zoomed()) return;
      e.preventDefault();
      zoomBy(Math.max(.72, Math.min(1.4, Math.exp(amount * .0016))), at(e));
    }, { passive: false });
    area.addEventListener("pointerdown", (e) => {
      if (!live()) return;
      settled = true;
      if (e.pointerType === "touch") { fingers.set(e.pointerId, at(e)); if (fingers.size === 2) { stop(); pinch = two(); return; } }
      if (!tool || e.button !== 0 || (e.pointerType === "touch" && !picked) || !within(at(e))) return;
      start = { id: e.pointerId, from: at(e), tool: e.shiftKey && tool === "zoom" ? "pan" : tool, add: e.shiftKey, scales: Object.fromEntries([...axes].map((a) => [a, now[a].copy()])) };
    });
    area.addEventListener("pointermove", (e) => {
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, at(e));
      if (pinch && fingers.size === 2) { const t = two(); if (Math.abs(t.gap - pinch.gap) > 2 && t.gap > 10) { settled = false; zoomBy(pinch.gap / t.gap, t.mid); pinch = t; } return; }
      if (!start || e.pointerId !== start.id) return;
      const p = at(e);
      if (!dragging) {
        if (Math.hypot(p[0] - start.from[0], p[1] - start.from[1]) < 6) return;
        dragging = true; settled = false;
        area.setPointerCapture(e.pointerId); area.classList.add("dragging");
      }
      hide();
      if (start.tool === "pan") return shift(start.scales, p[0] - start.from[0], p[1] - start.from[1]);
      const r = rectOf(clampTo(start.from), clampTo(p));
      marquee.hidden = false; marquee.dataset.tool = start.tool;
      Object.assign(marquee.style, { left: r[0] + "px", top: r[1] + "px", width: r[2] - r[0] + "px", height: r[3] - r[1] + "px" });
    });
    const release = (e) => { fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; };
    area.addEventListener("pointerup", (e) => {
      release(e);
      if (!start || e.pointerId !== start.id) return;
      if (dragging && start.tool !== "pan") {
        let r = rectOf(clampTo(start.from), clampTo(at(e)));
        if (start.tool === "select") choose(hits(r), start.add);
        else if (r[2] - r[0] > 5 && r[3] - r[1] > 5) {
          if (square) { const k = Math.max((r[2] - r[0]) / (box[2] - box[0]), (r[3] - r[1]) / (box[3] - box[1])) / 2, x = (r[0] + r[2]) / 2, y = (r[1] + r[3]) / 2, w = k * (box[2] - box[0]), h = k * (box[3] - box[1]); r = [x - w, y - h, x + w, y + h]; }
          const { scales, only } = start;
          for (const axis of axes) if (!only || only === axis) { const s = scales[axis], [a, b] = axis === "x" ? [r[0], r[2]] : [r[1], r[3]], turned = s.range()[0] > s.range()[1]; place(axis, (turned ? [b, a] : [a, b]).map((v) => s.invert(v)), false); }
          later();
        }
      }
      stop();
    });
    area.addEventListener("pointercancel", (e) => { release(e); stop(); });
    // The click that ends a drag is not a choice. With the select tool, a click picks one mark.
    area.addEventListener("click", (e) => { if (!live()) return; if (!settled) { settled = true; e.stopPropagation(); } else if (tool === "select") { e.stopPropagation(); touch(at(e)); } }, true);
    area.addEventListener("dblclick", () => { if (!live()) return; reset(); clear(); });
  }

  // ---------------------------------------------------------------- buttons

  const use = (name) => { picked = !(picked && tool === name) || !matchMedia("(pointer: coarse)").matches; tool = picked ? name : null; buttons(); };
  const tools = { zoom: button("zoom", "Zoom: drag a box", () => use("zoom")), pan: button("pan", "Move: drag the plot", () => use("pan")), select: button("select", "Select: drag a box or pick marks. Shift adds more", () => use("select")) };
  const out = button("minus", "Zoom out", () => zoomBy(1.5, centre())), into = button("plus", "Zoom in", () => zoomBy(1 / 1.5, centre())), home = button("reset", "Reset view", reset);
  const buttons = () => { for (const [k, b] of Object.entries(tools)) b.setAttribute("aria-pressed", String(tool === k)); out.disabled = home.disabled = !view.zoomed(); area.dataset.tool = tool ?? ""; area.classList.toggle("held", picked && !!tool); };
  const bar = axes ? el("div", { class: "modes", role: "toolbar", "aria-label": "Plot tools" }, Object.values(tools), el("i"), out, into, home) : null;
  if (axes) buttons();
  return { view, bar, clear, marquee, escape: stop };
}
