/** A schematic map in the chart style: outlines, platforms and distances. It prints and saves like any other chart. */
import { isNumber, fmt, title } from "./util.js";
import { figure, SERIES, FOCUS, INK, SOFT } from "./charts.js";

const d3 = window.d3;
const inland = (p) => isNumber(p?.lon) && isNumber(p?.lat);

export function shelfMap({ target, name, outlines = [], hosts = [], nearby = [], radius = 60, ties = 0, legs = [], height = 480, onpick, ...rest }) {
  const data = [...hosts.map((h) => ({ kind: "platform", name: h.facility, field: h.field, km: h.km, lon: h.lon, lat: h.lat })), ...nearby.map((d) => ({ kind: "discovery", name: d.name, km: d.km, lon: d.lon, lat: d.lat }))];
  return figure({
    axes: "xy", square: true, ...rest, height, describe: (ids) => { const got = data.filter((d) => ids.has(d.name)); return { names: got.map((d) => (d.kind === "platform" ? title(d.name) : short(d.name))), rows: got }; }, data: [{ kind: "target", name, lon: target.lon, lat: target.lat }, ...data],
    legend: [{ name, color: FOCUS, shape: "block" }, { name: "Processing platform", color: SERIES[1], shape: "block" }, outlines.length > 1 ? { name: "Field", color: SERIES[0], shape: "block" } : null, nearby.length ? { name: "Open discovery", color: SERIES[3], shape: "block" } : null, legs.length ? { name: "Shared line", color: INK } : null].filter(Boolean),
    draw(svg, w, h, view) {
      const dlat = radius / 111.2, dlon = dlat / Math.cos(target.lat * Math.PI / 180), box = [[target.lon - dlon, target.lat - dlat], [target.lon + dlon, target.lat + dlat]];
      const flat = d3.geoMercator().fitExtent([[14, 14], [w - 14, h - 14]], { type: "MultiPoint", coordinates: box }), sx = view.fit("x", d3.scaleLinear([0, w], [0, w])), sy = view.fit("y", d3.scaleLinear([0, h], [0, h])), project = (p) => { const q = flat(p); return [sx(q[0]), sy(q[1])]; }, at = (p) => project([p.lon, p.lat]), line = d3.line();
      const clip = view.id + "m";
      svg.append("clipPath").attr("id", clip).append("rect").attr("width", w).attr("height", h);
      svg.append("rect").attr("width", w).attr("height", h).style("fill", "var(--page)").attr("rx", 3);
      const g = svg.append("g").attr("clip-path", `url(#${clip})`), taken = [];
      const label = (x, y, text, { color = INK, weight = 400, force = false, anchor = "middle" } = {}) => {
        const wide = text.length * 6.1, left = anchor === "middle" ? x - wide / 2 : anchor === "end" ? x - wide : x, b = [left, y - 11, left + wide, y + 3];
        if (!force && (b[0] < 2 || b[2] > w - 2 || b[1] < 2 || b[3] > h - 26 || taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]))) return false;
        taken.push(b);
        g.append("text").attr("class", "label halo").attr("x", x).attr("y", y).attr("text-anchor", anchor).attr("font-weight", weight).style("fill", color).style("stroke", "var(--page)").text(text);
        return true;
      };
      const shape = (o, color, fill, width) => (o.rings || []).forEach((r) => g.append("path").attr("d", line(r.map((p) => project(p)))).style("fill", color).attr("fill-opacity", fill).style("stroke", color).attr("stroke-width", width));
      const c = at(target);
      // Distance rings give scale without a grid.
      const km = (d) => Math.abs(project([target.lon, target.lat + d / 111.2])[1] - c[1]);
      view.frame(0, 0, w, h);
      const shown = radius * (sx.domain()[1] - sx.domain()[0]) / w, step = shown <= 6 ? 1 : shown <= 12 ? 2 : shown <= 25 ? 5 : shown <= 60 ? 20 : 50;
      for (let d = step; d <= radius; d += step) {
        g.append("circle").attr("cx", c[0]).attr("cy", c[1]).attr("r", km(d)).attr("fill", "none").style("stroke", "var(--line)").attr("stroke-dasharray", "2 5");
        label(c[0] + 4, c[1] - km(d) - 4, `${d} km`, { anchor: "start", color: SOFT, force: true });
      }
      if (!view.hidden("Field")) outlines.filter((o) => o.name !== target.name).forEach((o) => shape(o, "var(--s1)", .14, 1));
      const open = view.hidden("Open discovery") ? [] : nearby;
      open.forEach((o) => shape(o, "var(--s4)", .3, 1.2));
      shape(target, "var(--focus)", .35, 2);
      const platforms = view.hidden("Processing platform") ? [] : hosts.filter(inland);
      platforms.slice(0, ties).forEach((p) => { const q = at(p); g.append("line").attr("x1", c[0]).attr("y1", c[1]).attr("x2", q[0]).attr("y2", q[1]).style("stroke", "var(--focus)").attr("stroke-width", 1.4).attr("stroke-dasharray", "5 4").attr("opacity", .8); });
      if (!view.hidden("Shared line")) legs.forEach((l) => g.append("path").attr("d", line([project(l.from), project(l.to)])).attr("fill", "none").style("stroke", INK).attr("stroke-width", 2.4));
      if (!target.rings) g.append("circle").attr("cx", c[0]).attr("cy", c[1]).attr("r", 6).style("fill", "var(--focus)");
      label(c[0], c[1] - 9, name, { color: FOCUS, weight: 600, force: true });
      for (const p of platforms) {
        const q = at(p);
        view.item(p.facility, [q]);
        g.append("rect").attr("data-id", p.facility).attr("x", q[0] - 4.5).attr("y", q[1] - 4.5).attr("width", 9).attr("height", 9).style("fill", "var(--s2)").style("stroke", "var(--page)").attr("stroke-width", 1.5).style("cursor", onpick ? "pointer" : null).on("click", () => p.field && onpick?.(p));
      }
      for (const p of platforms) { const q = at(p), t = title(p.facility) + (isNumber(p.km) ? `, ${fmt(p.km)} km` : ""); label(q[0] + 9, q[1] + 4, t, { anchor: "start", weight: 500 }) || label(q[0] - 9, q[1] + 4, t, { anchor: "end", weight: 500 }) || label(q[0], q[1] + 18, t, { weight: 500 }); }
      open.filter(inland).forEach((d) => { const q = at(d); view.item(d.name, [q]); label(q[0], q[1] + 4, short(d.name), { color: "var(--s4)" }); });
      if (!view.hidden("Field")) outlines.filter((o) => o.name && o.name !== target.name && inland(o)).forEach((o) => { const q = at(o); label(q[0], q[1] + 4, title(o.name), { color: SOFT }); });
    },
  });
}
/** "7324/8-1 (Wisting)" reads as Wisting where space is short. */
export const short = (n) => String(n ?? "").match(/\((.+)\)$/)?.[1] ?? String(n ?? "").replace(/^\S+\s+(?:[A-Z]{1,2}\s+)?(?=[A-ZÆØÅ][a-zæøå])/, "");
