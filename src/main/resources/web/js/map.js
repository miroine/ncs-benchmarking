/** Field map: Leaflet 1.9 with measuring tools when online, and a plain outline drawing when the map library cannot load. */
import { state, el, api, fmt, title, into, note, warnings, select, many, link, save, saveCsv, isNumber } from "./util.js";

const d3 = window.d3;
const KINDS = ["Nearby fields", "Pipelines", "Platforms / facilities", "Wellbores"];
const TINT = { "Nearby fields": "#1f78d1", Pipelines: "#d9417f", "Platforms / facilities": "#008a6e", Wellbores: "#7a5be8" };
const choice = { radius: 50, layers: KINDS.slice(0, 3), wms: null, view: null, drawings: [] };
let library, catalogue;

function script(src, integrity) {
  return new Promise((done, fail) => { const s = el("script", { src, integrity, crossOrigin: "anonymous", onload: done, onerror: () => { s.remove(); fail(new Error("offline")); } }); document.head.append(s); });
}
const style = (href, integrity) => document.head.append(el("link", { rel: "stylesheet", href, integrity, crossOrigin: "anonymous" }));
function leaflet() {
  return (library ||= (async () => {
    style("https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=");
    style("https://unpkg.com/leaflet-draw@1.0.4/dist/leaflet.draw.css");
    await script("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=");
    await script("https://unpkg.com/leaflet-draw@1.0.4/dist/leaflet.draw.js").catch(() => {});
    return window.L;
  })().catch(() => { library = null; return null; }));
}

export function mapSection(body) {
  const uk = state.db === "UKCS", id = state.db + state.field;
  if (choice.id !== id) Object.assign(choice, { id, view: null, drawings: [] });
  const load = () => into(body, async () => {
    const [data, L, layers] = await Promise.all([api("map", { db: state.db, name: state.field, radius: choice.radius, layers: choice.layers }), leaflet(), uk ? null : (catalogue ||= api("layers").catch(() => { catalogue = null; return null; }))]);
    return { data, L, layers };
  }, ({ data, L, layers }) => {
    const map = el("div", { class: "map", role: "region", "aria-label": `Map of ${title(state.field)}` }), status = el("p", { class: "quiet", role: "status" }), area = data.outline.outline_area_km2;
    if (layers && !choice.wms) choice.wms = Object.keys(layers.layers).filter((k) => /field/i.test(layers.layers[k])).slice(0, 3);
    const controls = uk ? [select("Show within", [[25, "25 km"], [50, "50 km"], [100, "100 km"], [150, "150 km"]], choice.radius, (v) => { choice.radius = v; choice.view = null; load(); }), many("Layers", KINDS, choice.layers, (v) => { choice.layers = v; load(); }, "None")]
      : layers ? [many("SODIR layers", Object.entries(layers.layers).map(([k, t]) => [k, `${t} (${k})`]), choice.wms, (v) => { choice.wms = v; load(); }, "None")] : [];
    // Leaflet measures its container, so it is started once the container is on the page.
    requestAnimationFrame(() => (L ? online(L, map, data, layers, status) : offline(map, data)));
    return [warnings(data.warnings), !uk && L && !layers ? note("SODIR's extra map layers are not available right now. The field outline still works.") : null, L ? null : note("The interactive map needs access to unpkg.com, which is blocked or offline here. This is a plain drawing of the same outlines."),
      controls.length ? el("div", { class: "controls" }, controls) : null, map, L ? el("div", { class: "row" }, el("button", { type: "button", class: "act off", onclick: exportDrawings }, "Export drawings"), status) : null,
      isNumber(area) ? el("p", {}, `Mapped field area: ${fmt(area, 2)} km². This is the outline on the map, not the reservoir, drainage or net pay area.`) : note("This field is published as a point or line, so it has no mapped area."),
      el("div", { class: "row" }, isNumber(area) ? el("button", { type: "button", class: "plain", onclick: () => saveCsv(state.field + "_outline_area", [{ field: state.field, country: state.db, outline_area_km2: area, method: "WGS84 ellipsoidal polygon area, holes removed", source: data.source, limitation: "Mapped outline; not reservoir or drainage area" }]) }, "Download area") : null, link(data.source, "Outline source")),
      el("p", { class: "quiet" }, "Not for navigation. Measurements are approximate, and drawings last until you change field.")];
  });
  load();
}

const flip = (p) => [p[1], p[0]];
const nameOf = (a, fallback) => a.FIELDNAME || a.PIPE_NAME || a.NAME || a.WELLREGNO || fallback;

function measure(L, layer, map) {
  if (layer instanceof L.Circle) { const r = layer.getRadius(); return [{ shape: "circle", radius_m: r, area_m2: Math.PI * r * r }, `Radius ${fmt(r / 1000, 2)} km, area ${fmt(Math.PI * r * r / 1e6, 2)} km²`]; }
  if (layer instanceof L.Polygon) { const a = L.GeometryUtil.geodesicArea(layer.getLatLngs()[0]); return [{ shape: layer instanceof L.Rectangle ? "rectangle" : "polygon", area_m2: a }, `Area ${fmt(a / 1e6, 2)} km²`]; }
  if (layer instanceof L.Polyline) { const p = layer.getLatLngs(), m = d3.sum(d3.pairs(p), ([a, b]) => map.distance(a, b)); return [{ shape: "line", distance_m: m }, `Distance ${fmt(m / 1000, 2)} km`]; }
  const p = layer.getLatLng(); return [{ shape: "marker" }, `${fmt(p.lat, 5)}° N, ${fmt(p.lng, 5)}° E`];
}

function online(L, node, data, layers, status) {
  if (!node.isConnected) return;
  const map = L.map(node, { scrollWheelZoom: false }).setView([62, 4], 5), uk = data.db === "UKCS";
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  const esri = "https://server.arcgisonline.com/ArcGIS/rest/services/", osm = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', grey = "Basemap © Esri, HERE, Garmin, OpenStreetMap contributors";
  const tiles = (url, attribution, extra) => L.tileLayer(url, { maxZoom: 18, attribution, ...extra });
  const base = { Dark: tiles(esri + "Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", grey, { maxNativeZoom: 16 }), Light: tiles(esri + "Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", grey, { maxNativeZoom: 16 }), Ocean: tiles(esri + "Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}", "Ocean basemap © Esri, GEBCO, NOAA", { maxNativeZoom: 10 }),
    Street: tiles("https://tile.openstreetmap.org/{z}/{x}/{y}.png", osm), Satellite: tiles(esri + "World_Imagery/MapServer/tile/{z}/{y}/{x}", "Imagery © Esri, Maxar, Earthstar Geographics") };
  base[choice.base ?? (document.documentElement.dataset.theme === "dark" ? "Dark" : "Ocean")].addTo(map);
  const failed = () => (status.textContent = "Some map tiles did not load. Try another basemap in the layer list.");
  Object.values(base).forEach((l) => l.on("tileerror", failed));
  const overlays = {}, safe = (t) => t.replace(/[<>&"']/g, "");
  for (const k of layers ? choice.wms : []) if (layers.layers[k]) { const l = L.tileLayer.wms(layers.wms, { layers: k, version: "1.3.0", format: "image/png", transparent: true, attribution: "© Sokkeldirektoratet", maxZoom: 18 }).addTo(map); l.on("tileerror", failed); overlays[safe(`${layers.layers[k]} (${k})`)] = l; }
  for (const item of data.context || []) {
    const group = L.featureGroup().addTo(map), color = TINT[item.title];
    for (const f of item.features) {
      const g = f.geometry, name = nameOf(f.attributes, item.title), popup = el("div", {}, el("strong", {}, name), Object.entries(f.attributes).filter(([, v]) => v !== null && v !== "").map(([k, v]) => el("div", {}, `${k}: ${v}`)), link(item.source, "NSTA source"));
      const shape = g.rings ? L.polygon(g.rings.map((r) => r.map(flip)), { color, weight: 2, fillOpacity: .16 }) : g.paths ? L.polyline(g.paths.map((r) => r.map(flip)), { color, weight: 2 }) : L.circleMarker([g.y, g.x], { color: "#fff", weight: 1, fillColor: color, fillOpacity: .95, radius: item.title === "Wellbores" ? 3 : 6 });
      shape.bindPopup(popup).bindTooltip(el("span", {}, name), { sticky: true }).addTo(group);
      if (g.rings && f.centroid && name !== data.field) L.marker([f.centroid.y, f.centroid.x], { icon: L.divIcon({ html: el("span", {}, title(name)), className: "near" }), interactive: false }).addTo(group);
    }
    overlays[item.title] = group;
  }
  const mine = L.featureGroup().addTo(map);
  data.outline.lines.forEach((l) => L.polyline(l, { color: "#ffb23e", weight: 4 }).addTo(mine));
  data.outline.points.forEach((p) => L.circleMarker(p, { color: "#ffb23e", radius: 8 }).addTo(mine));
  const bounds = mine.getBounds();
  L.marker(bounds.getCenter(), { icon: L.divIcon({ html: el("span", {}, title(data.field)), className: "pin" }), interactive: false }).addTo(mine);
  overlays["Field in focus"] = mine;
  const drawings = L.featureGroup().addTo(map);
  overlays["Your drawings"] = drawings;
  L.control.layers(base, overlays).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);
  const near = data.bounds && [[data.bounds[1], data.bounds[0]], [data.bounds[3], data.bounds[2]]], toField = () => map.fitBounds(bounds, { padding: [45, 45], maxZoom: 11 });
  const jumps = L.control({ position: "bottomright" });
  jumps.onAdd = () => { const box = el("div", { class: "leaflet-bar" }, [["Field", toField], near ? ["Nearby", () => map.fitBounds(near)] : null, ["Whole shelf", () => map.setView(uk ? [57, 0] : [65, 10], uk ? 5 : 4)]].filter(Boolean).map(([t, f]) => el("button", { type: "button", class: "go", onclick: f }, t))); L.DomEvent.disableClickPropagation(box); return box; };
  jumps.addTo(map);

  const annotate = (layer) => { const text = measure(L, layer, map)[1]; layer.unbindTooltip().bindTooltip(text, { permanent: true }); };
  const keep = () => { choice.drawings = drawings.getLayers().map((l) => { const f = l.toGeoJSON(); f.properties = { ...measure(L, l, map)[0], field: data.field }; return f; }); };
  if (L.Control.Draw && L.GeometryUtil) {
    for (const f of choice.drawings) {
      const c = f.geometry.coordinates, l = f.properties.shape === "circle" ? L.circle(flip(c), { radius: f.properties.radius_m }) : f.properties.shape === "rectangle" ? L.rectangle(L.latLngBounds(c[0].map(flip))) : L.geoJSON(f).getLayers()[0];
      drawings.addLayer(l); annotate(l);
    }
    map.addControl(new L.Control.Draw({ position: "topleft", edit: { featureGroup: drawings }, draw: { polyline: { metric: true, feet: false }, polygon: { allowIntersection: false, showArea: true, metric: true }, rectangle: { showArea: false, metric: true }, circle: { metric: true, feet: false }, marker: {}, circlemarker: false } }));
    map.on(L.Draw.Event.CREATED, (e) => { drawings.addLayer(e.layer); annotate(e.layer); keep(); });
    map.on(L.Draw.Event.EDITED, (e) => { e.layers.eachLayer(annotate); keep(); });
    map.on(L.Draw.Event.DELETED, keep);
  } else status.textContent = "Drawing tools did not load. The map still works.";
  if (choice.view) map.setView(...choice.view); else if (near) map.fitBounds(near); else toField();
  map.on("moveend", () => (choice.view = [map.getCenter(), map.getZoom()]));
  map.on("baselayerchange", (e) => (choice.base = e.name));
}

const exportDrawings = () => save(state.field + "_drawings.geojson", JSON.stringify({ type: "FeatureCollection", features: choice.drawings }, null, 2), "application/geo+json");

function offline(node, data) {
  const w = node.clientWidth, h = node.clientHeight;
  if (!w) return;
  const rings = data.outline.lines.map((l) => l.map(flip)), points = data.outline.points.map(flip), all = [...rings.flat(), ...points];
  let box = data.bounds ? [[data.bounds[0], data.bounds[1]], [data.bounds[2], data.bounds[3]]] : [d3.min(all, (p) => p[0]), d3.min(all, (p) => p[1]), d3.max(all, (p) => p[0]), d3.max(all, (p) => p[1])];
  if (!data.bounds) box = [[box[0] - .1, box[1] - .05], [box[2] + .1, box[3] + .05]];
  const project = d3.geoMercator().fitExtent([[20, 20], [w - 20, h - 20]], { type: "MultiPoint", coordinates: box }), path = d3.line().x((p) => project(p)[0]).y((p) => project(p)[1]);
  const svg = d3.create("svg").attr("viewBox", `0 0 ${w} ${h}`);
  for (const item of data.context || []) for (const f of item.features) {
    const g = f.geometry, c = TINT[item.title];
    (g.rings || g.paths || []).forEach((r) => svg.append("path").attr("d", path(r)).attr("fill", g.rings ? c : "none").attr("fill-opacity", .2).attr("stroke", c).attr("stroke-width", 1.5));
    if ("x" in g) svg.append("circle").attr("cx", project([g.x, g.y])[0]).attr("cy", project([g.x, g.y])[1]).attr("r", 4).attr("fill", c);
  }
  rings.forEach((r) => svg.append("path").attr("d", path(r)).attr("fill", "none").style("stroke", "var(--focus)").attr("stroke-width", 3));
  points.forEach((p) => svg.append("circle").attr("cx", project(p)[0]).attr("cy", project(p)[1]).attr("r", 7).style("fill", "var(--focus)"));
  const km = d3.geoDistance(project.invert([20, h - 24]), project.invert([120, h - 24])) * 6371;
  svg.append("line").attr("x1", 20).attr("x2", 120).attr("y1", h - 24).attr("y2", h - 24).style("stroke", "var(--ink)").attr("stroke-width", 2);
  svg.append("text").attr("x", 20).attr("y", h - 31).style("fill", "var(--ink)").attr("font-size", 12).text(`${fmt(km, 1)} km`);
  node.append(svg.node());
}
