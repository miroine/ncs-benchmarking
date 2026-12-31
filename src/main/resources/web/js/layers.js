/** SODIR layers on the map: the panel to find, stack and fade them, and what lies under a click. */
import { el, api, link, fmt } from "./util.js";
import { go } from "./app.js";

const PRESETS = [["Fields and infrastructure", [502, 304, 311]], ["Exploration", [204, 503, 604]], ["Licences", [502, 614]], ["Geology", [502, 702, 704]], ["Seismic", [502, 405, 404]], ["CO2 storage", [207, 311, 626]]];
/** Drawing order: points, lines, outlines, then the layers SODIR fills with colour, which start half transparent so that they do not hide the rest. */
const filled = (l) => l.kind === "area" && (/licensing|geology/i.test(l.group) || /^(plays|area status)$/i.test(l.name));
const rank = (l) => (l.kind === "point" ? 0 : l.kind === "line" ? 1 : filled(l) ? 3 : 2), STORE = "ncs-map-layers", MOST = 12;
const legends = new Map();

/** Remembered per browser. Storage can be missing or blocked, and then the defaults apply. */
function recall(db) { try { return JSON.parse(localStorage.getItem(STORE))?.[db]; } catch { return null; } }
function remember(db, items) {
  try { localStorage.setItem(STORE, JSON.stringify({ ...JSON.parse(localStorage.getItem(STORE) || "{}"), [db]: items.map(({ id, opacity, on }) => ({ id, opacity, on })) })); } catch { /* the choice lasts for this visit */ }
}

export function sodirLayers(L, map, panel, catalogue, db, status) {
  const known = new Map(catalogue.layers.map((l) => [l.id, l]));
  const item = (id, opacity = 1, on = true) => ({ id, opacity, on, layer: known.get(id), image: null, turn: 0 });
  const saved = recall(db), start = Array.isArray(saved) ? saved : db === "NCS" ? [{ id: 502 }] : [];
  let items = start.filter((s) => known.has(s.id)).slice(0, MOST).map((s) => item(s.id, s.opacity ?? 1, s.on ?? true)), waiting = 0, busy = false;
  const failed = new Set();

  // ---------------------------------------------------------------- drawing
  const pane = map.createPane("sodir");
  pane.style.zIndex = 350;
  pane.style.pointerEvents = "none";
  const scale = () => 591657527.591555 / 2 ** map.getZoom();
  const hidden = (it) => it.layer.min_scale > 0 && scale() > it.layer.min_scale;
  const say = () => { status.textContent = waiting ? "Loading SODIR layers…" : failed.size ? `${[...failed].join(", ")} did not load. Move the map to try again.` : ""; };

  function clear(it) { it.turn++; if (it.image) { it.image.remove(); it.image = null; } failed.delete(it.layer.name); }
  /** One picture per layer for the whole view, so SODIR's labels are not cut or repeated at tile edges. */
  function draw(it) {
    if (!it.on || hidden(it)) { clear(it); return; }
    const turn = ++it.turn, bounds = map.getBounds(), size = map.getSize(), dense = Math.min(window.devicePixelRatio || 1, 2);
    if (!size.x || !size.y) return;
    const a = L.CRS.EPSG3857.project(bounds.getSouthWest()), b = L.CRS.EPSG3857.project(bounds.getNorthEast());
    const query = new URLSearchParams({ bbox: [a.x, a.y, b.x, b.y].join(","), bboxSR: 3857, imageSR: 3857, size: [Math.round(size.x * dense), Math.round(size.y * dense)].join(","), dpi: Math.round(96 * dense), format: "png32", transparent: true, layers: "show:" + it.id, f: "image" });
    const next = L.imageOverlay(`${catalogue.url}/export?${query}`, bounds, { pane: "sodir", className: "sodir", opacity: 0, zIndex: MOST - items.indexOf(it), attribution: "© Sokkeldirektoratet" });
    const done = (ok) => {
      waiting--;
      if (turn !== it.turn) next.remove();
      else if (ok) { it.image?.remove(); it.image = next.setOpacity(it.opacity).setZIndex(MOST - items.indexOf(it)); failed.delete(it.layer.name); }
      else { next.remove(); failed.add(it.layer.name); }
      say();
    };
    waiting++;
    next.on("load", () => done(true)).on("error", () => done(false)).addTo(map);
    say();
  }
  let timer;
  map.on("moveend", () => { clearTimeout(timer); timer = setTimeout(() => { items.forEach(draw); hints(); }, 180); });

  // ---------------------------------------------------------------- panel
  const stack = el("ul", { class: "stack" }), count = el("span", { class: "quiet" }), ticks = new Map(), message = el("p", { class: "quiet", role: "status" });
  const hints = () => stack.querySelectorAll("[data-id]").forEach((row) => { const it = items.find((i) => i.id === Number(row.dataset.id)); if (it) row.querySelector(".hint").hidden = !hidden(it); });

  function legend(id) {
    const box = el("div", { class: "symbols" });
    if (!legends.has(id)) legends.set(id, api("legend", { id }).then((d) => d.legend));
    legends.get(id).then((rows) => {
      const marks = rows.map((r) => el("span", {}, el("img", { src: "data:image/png;base64," + r.image, alt: "" }), r.label));
      if (marks.length > 5) box.append(el("details", {}, el("summary", {}, `${marks.length} symbols`), marks)); else box.append(...marks);
    }).catch(() => { legends.delete(id); box.textContent = "Symbols are not available right now."; });
    return box;
  }

  function changed() {
    remember(db, items);
    items.forEach((it, i) => it.image?.setZIndex(MOST - i));
    for (const [id, tick] of ticks) tick.checked = items.some((i) => i.id === id);
    count.textContent = `${items.length} of ${catalogue.layers.length}`;
    stack.replaceChildren(...(items.length ? items.map(row) : [el("li", { class: "quiet" }, "No SODIR layers on the map. Pick a set, or tick layers below.")]));
    hints();
  }

  function row(it, i) {
    const name = it.layer.name, move = (step) => { items.splice(i, 1); items.splice(i + step, 0, it); changed(); const [same, other] = [step < 0 ? "up" : "down", step < 0 ? "down" : "up"].map((c) => stack.querySelector(`[data-id="${it.id}"] .${c}:enabled`)); (same ?? other)?.focus(); };
    return el("li", { "data-id": String(it.id) },
      el("div", { class: "head" },
        el("label", { class: "check" }, el("input", { type: "checkbox", checked: it.on, onchange: (e) => { it.on = e.target.checked; remember(db, items); draw(it); say(); } }), el("span", {}, name)),
        el("button", { type: "button", class: "mini up", disabled: i === 0, "aria-label": `Move ${name} up`, title: "Move up", onclick: () => move(-1) }, "↑"),
        el("button", { type: "button", class: "mini down", disabled: i === items.length - 1, "aria-label": `Move ${name} down`, title: "Move down", onclick: () => move(1) }, "↓"),
        el("button", { type: "button", class: "mini", "aria-label": `Remove ${name}`, title: "Remove", onclick: () => drop(it.id) }, "×")),
      el("p", { class: "hint quiet", hidden: true }, "SODIR shows this only when you zoom in."),
      el("label", { class: "fade" }, "Opacity", el("input", { type: "range", min: "10", max: "100", step: "5", value: String(Math.round(it.opacity * 100)), "aria-label": `Opacity of ${name}`, oninput: (e) => { it.opacity = e.target.value / 100; it.image?.setOpacity(it.opacity); }, onchange: () => remember(db, items) })),
      legend(it.id));
  }

  function put(id) {
    if (items.length >= MOST) { message.textContent = `Up to ${MOST} layers at a time. Remove one first.`; return false; }
    const it = item(id, filled(known.get(id)) ? .5 : 1), at = items.findIndex((o) => rank(o.layer) >= rank(it.layer));
    items.splice(at < 0 ? items.length : at, 0, it);
    message.textContent = "";
    return it;
  }
  function add(id) { const it = put(id); changed(); if (it) draw(it); }
  function drop(id) { items.filter((i) => i.id === id).forEach(clear); items = items.filter((i) => i.id !== id); message.textContent = ""; changed(); say(); }
  function preset(ids) { map.closePopup(); items.forEach(clear); items = []; ids.filter((id) => known.has(id)).forEach(put); changed(); items.forEach(draw); say(); }

  const groups = Object.entries(Object.groupBy(catalogue.layers, (l) => l.group)).map(([name, layers]) => {
    let sub = null;
    const lines = layers.flatMap((l) => {
      const tick = el("input", { type: "checkbox", onchange: (e) => (e.target.checked ? add(l.id) : drop(l.id)) });
      ticks.set(l.id, tick);
      const line = el("label", { class: "check" }, tick, el("span", {}, l.name));
      line.dataset.find = `${l.name} ${l.group} ${l.subgroup ?? ""}`.toLowerCase();
      const top = l.subgroup !== sub && l.subgroup ? el("p", { class: "quiet subgroup" }, l.subgroup) : null;
      sub = l.subgroup;
      return [top, line].filter(Boolean);
    });
    return el("details", { class: "group" }, el("summary", {}, name, el("span", { class: "quiet" }, ` ${layers.length}`)), lines);
  });
  const none = el("p", { class: "quiet", hidden: true }, "No layer has that name.");
  const search = el("input", { type: "search", placeholder: "Find a layer, for example licence", "aria-label": "Find a SODIR layer", oninput: () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let any = false;
    for (const g of groups) {
      let shown = 0;
      g.querySelectorAll(".check").forEach((c) => { c.hidden = !words.every((w) => c.dataset.find.includes(w)); if (!c.hidden) shown++; });
      g.querySelectorAll(".subgroup").forEach((s) => (s.hidden = words.length > 0));
      g.hidden = !shown; g.open = words.length > 0; any ||= shown > 0;
    }
    none.hidden = any;
  } });

  panel.replaceChildren(
    el("div", { class: "row" }, el("h3", {}, "SODIR layers"), count),
    el("div", { class: "presets", role: "group", "aria-label": "Layer sets" }, PRESETS.filter(([, ids]) => ids.some((i) => known.has(i))).map(([name, ids]) => el("button", { type: "button", onclick: () => preset(ids) }, name)), el("button", { type: "button", onclick: () => preset([]) }, "Clear")),
    stack, message, el("h3", {}, "Add layers"), search, none, ...groups);
  changed();
  items.forEach(draw);

  // ---------------------------------------------------------------- what is here
  for (const [event, on] of [["draw:drawstart", true], ["draw:editstart", true], ["draw:deletestart", true], ["draw:drawstop", false], ["draw:editstop", false], ["draw:deletestop", false]]) map.on(event, () => setTimeout(() => (busy = on), on ? 0 : 50));
  let asked = 0;
  map.on("click", async ({ latlng }) => {
    const live = items.filter((i) => i.on && !hidden(i));
    if (busy || !live.length) return;
    const turn = ++asked, box = map.getBounds(), size = map.getSize(), popup = L.popup({ maxWidth: 320, minWidth: 230, maxHeight: 320 }).setLatLng(latlng).setContent("Asking SODIR what is here…").openOn(map);
    let content;
    try {
      const found = await api("identify", { lon: latlng.lng, lat: latlng.lat, bounds: [box.getWest(), box.getSouth(), box.getEast(), box.getNorth()], size: [size.x, size.y], layers: live.map((i) => i.id) });
      content = found.hits.length ? el("div", { class: "hits" }, found.hits.map((h, i) => el("details", { open: i === 0 }, el("summary", {}, el("strong", {}, h.name), el("span", {}, h.layer)),
        el("dl", {}, h.facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
        el("p", {}, h.field ? el("button", { type: "button", onclick: () => go({ db: "NCS", field: h.name, section: "overview" }) }, "Open this field") : null, /\/discovery\//.test(h.page) ? el("button", { type: "button", onclick: () => go({ space: "tieback", target: h.page.split("/").at(-1) }) }, "Screen a tieback") : null, h.page ? link(h.page, "SODIR fact page") : null))),
        found.more ? el("p", {}, `${fmt(found.more)} more here. Zoom in or remove a layer to narrow it down.`) : null)
        : el("p", {}, "None of the layers on the map has anything here.");
    } catch (error) { content = el("p", {}, error.message); }
    if (turn === asked) popup.setContent(el("div", {}, content, el("p", { class: "hits" }, el("button", { type: "button", class: "quietly", onclick: () => go({ space: "tieback", target: `${latlng.lng.toFixed(4)},${latlng.lat.toFixed(4)}` }) }, "Screen a tieback from this point"))));
  });
}
