package no.ncs.benchmarking;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Field outlines, WGS84 areas and the SODIR map-layer catalogue. */
final class Geo {
    static final String MAPS = "https://factmaps.sodir.no/api/rest/services/Factmaps/FactMapsWGS84/MapServer";
    static final String FIELD_LAYER = "https://factmaps.sodir.no/api/rest/services/DataService/Data/MapServer/7100";
    private static final double A = 6378137.0, F = 1 / 298.257223563, E2 = F * (2 - F), E = Math.sqrt(E2);
    private static final double QP = q(1), AUTHALIC = A * Math.sqrt(QP / 2);

    private final Web web;
    private final Cache cache;

    Geo(Web web, Cache cache) { this.web = web; this.cache = cache; }

    private static double q(double sin) {
        return (1 - E2) * (sin / (1 - E2 * sin * sin) - Math.log((1 - E * sin) / (1 + E * sin)) / (2 * E));
    }

    /** Signed ellipsoidal ring area in m²: equal-area (authalic) sphere with great-circle edges. */
    static double ringArea(List<double[]> ring) {
        double excess = 0;
        for (int i = 1; i < ring.size(); i++) {
            double[] a = ring.get(i - 1), b = ring.get(i);
            double dl = Math.toRadians(b[0] - a[0]);
            if (dl > Math.PI) dl -= 2 * Math.PI; else if (dl < -Math.PI) dl += 2 * Math.PI;
            double t1 = Math.tan(authalic(a[1]) / 2), t2 = Math.tan(authalic(b[1]) / 2);
            excess += 2 * Math.atan2(Math.tan(dl / 2) * (t1 + t2), 1 + t1 * t2);
        }
        return -excess * AUTHALIC * AUTHALIC;
    }

    private static double authalic(double latitude) { return Math.asin(Math.clamp(q(Math.sin(Math.toRadians(latitude))) / QP, -1, 1)); }

    /** Vincenty direct solution: {longitude, latitude} after travelling a distance along an azimuth. */
    static double[] travel(double lon, double lat, double azimuth, double metres) {
        double b = A * (1 - F), az = Math.toRadians(azimuth);
        double u1 = Math.atan((1 - F) * Math.tan(Math.toRadians(lat))), sinA = Math.cos(u1) * Math.sin(az), cos2 = 1 - sinA * sinA;
        double s1 = Math.atan2(Math.tan(u1), Math.cos(az)), u2 = cos2 * (A * A - b * b) / (b * b);
        double k = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))), h = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
        double sigma = metres / (b * k), c2 = 0;
        for (int i = 0; i < 50; i++) {
            c2 = Math.cos(2 * s1 + sigma);
            double ss = Math.sin(sigma), cs = Math.cos(sigma);
            double delta = h * ss * (c2 + h / 4 * (cs * (-1 + 2 * c2 * c2) - h / 6 * c2 * (-3 + 4 * ss * ss) * (-3 + 4 * c2 * c2)));
            double next = metres / (b * k) + delta;
            if (Math.abs(next - sigma) < 1e-13) break;
            sigma = next;
        }
        c2 = Math.cos(2 * s1 + sigma);
        double ss = Math.sin(sigma), cs = Math.cos(sigma), su = Math.sin(u1), cu = Math.cos(u1);
        double x = su * ss - cu * cs * Math.cos(az);
        double lat2 = Math.atan2(su * cs + cu * ss * Math.cos(az), (1 - F) * Math.hypot(sinA, x));
        double lambda = Math.atan2(ss * Math.sin(az), cu * cs - su * ss * Math.cos(az));
        double c = F / 16 * cos2 * (4 + F * (4 - 3 * cos2));
        double l = lambda - (1 - c) * F * sinA * (sigma + c * ss * (c2 + c * cs * (-1 + 2 * c2 * c2)));
        return new double[] {lon + Math.toDegrees(l), Math.toDegrees(lat2)};
    }

    private static double[] point(Object value) {
        var xy = Json.array(value);
        if (xy.size() < 2 || !(xy.get(0) instanceof Double x) || !(xy.get(1) instanceof Double y)) return null;
        return Double.isFinite(x) && Double.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90 ? new double[] {x, y} : null;
    }

    /** Boundary lines as [lat, lon], points, and net polygon area with holes removed. */
    static Row outline(List<Row> features) {
        var lines = new ArrayList<Object>();
        var points = new ArrayList<Object>();
        double total = 0;
        boolean polygon = false;
        for (var feature : features) {
            if (!(feature.get("geometry") instanceof Row geometry)) continue;
            boolean rings = geometry.containsKey("rings");
            var paths = Json.array(rings ? geometry.get("rings") : geometry.get("paths"));
            if (rings && paths.isEmpty()) throw new IllegalArgumentException("Field polygon rings are missing or invalid.");
            double net = 0;
            for (var path : paths) {
                var ring = new ArrayList<double[]>();
                for (var p : Json.array(path)) ring.add(point(p));
                if (ring.size() < 2 || ring.contains(null)) {
                    if (rings) throw new IllegalArgumentException("Invalid coordinates in field polygon.");
                    continue;
                }
                lines.add(ring.stream().map(p -> List.of(p[1], p[0])).toList());
                if (rings) {
                    if (ring.size() < 4 || !java.util.Arrays.equals(ring.getFirst(), ring.getLast()))
                        throw new IllegalArgumentException("Field polygon rings must be closed with at least four coordinates.");
                    net += ringArea(ring);
                }
            }
            if (rings) {
                if (!(Math.abs(net) > 0)) throw new IllegalArgumentException("Field polygon has no positive measurable area.");
                total += Math.abs(net);
                polygon = true;
            }
            var xy = new ArrayList<Object>();
            xy.add(geometry.get("x"));
            xy.add(geometry.get("y"));
            var p = point(xy);
            if (p != null) points.add(List.of(p[1], p[0]));
        }
        if (lines.isEmpty() && points.isEmpty()) throw new IllegalArgumentException("No valid boundary or location is available for this field.");
        return Row.of("lines", lines, "points", points, "outline_area_km2", polygon ? total / 1e6 : Double.NaN);
    }

    Row ncsOutline(int fieldId) {
        return cache.get("outline:" + fieldId, Duration.ofDays(1), null, () -> {
            var query = new LinkedHashMap<String, String>();
            query.put("where", "fldNpdidField=" + fieldId);
            query.put("outFields", "fldNpdidField");
            query.put("returnGeometry", "true");
            query.put("outSR", "4326");
            query.put("f", "json");
            try {
                var payload = Json.object(web.arcgis(FIELD_LAYER, query));
                if (payload.containsKey("error") || !(payload.get("features") instanceof List<?> list) || Boolean.TRUE.equals(payload.get("exceededTransferLimit")))
                    throw new IllegalArgumentException("Invalid or incomplete SODIR geometry response.");
                return outline(list.stream().filter(Row.class::isInstance).map(Row.class::cast)
                    .filter(f -> f.get("attributes") instanceof Row a && a.num("fldNpdidField") == fieldId).toList());
            } catch (IOException | IllegalArgumentException e) { throw new Unavailable("Selected-field geometry is temporarily unavailable.", e); }
        });
    }

    /** One drawable layer of SODIR's FactMaps, with the main group and subgroup it belongs to. A zero minScale means it shows at every zoom. */
    record Layer(int id, String name, String group, String subgroup, String kind, double minScale) {}

    private static final Map<String, String> TIDY = Map.of("sedimentboundaries", "Sediment boundaries", "Occurence", "Occurrence", "Licencing", "Licensing",
        "Hydrocarbon", "Fields and discoveries", "Areastatus", "Area status", "Sea bed minerals", "Seabed minerals", "SBM surveys", "Seabed mineral surveys");

    private static String tidy(String name) {
        name = name.strip();
        return TIDY.getOrDefault(name, name).replaceAll("\\bhst\\b", "history").replace("(SBM)", "(seabed minerals)").replaceFirst("^(BAA|AFEX) - ", "");
    }

    /** Everything SODIR lets the public draw, in SODIR's own order. Read live, so new SODIR layers appear without a code change. */
    List<Layer> layers() {
        return cache.get("layers", Duration.ofDays(1), null, () -> {
            try { return catalogue(Json.object(text(MAPS + "?f=json", 30)));
            } catch (IOException | IllegalArgumentException e) { throw new Unavailable("SODIR layer catalogue is temporarily unavailable.", e); }
        });
    }

    static List<Layer> catalogue(Row service) {
        var all = new LinkedHashMap<Integer, Row>();
        for (var item : Json.array(service.get("layers"))) if (item instanceof Row r && r.has("id")) all.put((int) r.num("id"), r);
        var out = new ArrayList<Layer>();
        for (var r : all.values()) {
            if ("Group Layer".equals(r.str("type"))) continue;
            var path = new ArrayList<String>();
            for (var up = all.get((int) r.num("parentLayerId")); up != null && path.size() < 10; up = all.get((int) up.num("parentLayerId"))) path.addFirst(tidy(up.str("name", "")));
            var kind = switch (r.str("geometryType", "")) { case "esriGeometryPoint", "esriGeometryMultipoint" -> "point"; case "esriGeometryPolyline" -> "line"; default -> "area"; };
            out.add(new Layer((int) r.num("id"), tidy(r.str("name", "Layer " + r.str("id"))), path.isEmpty() ? "Other" : path.getFirst(), path.size() < 2 ? null : path.getLast(), kind, r.has("minScale") ? r.num("minScale") : 0));
        }
        if (out.isEmpty()) throw new IllegalArgumentException("No SODIR map layers found.");
        return out;
    }

    /** Symbols of one layer: label and PNG data. */
    List<Row> legend(int id) {
        Map<Integer, List<Row>> all = cache.get("legend", Duration.ofDays(1), null, () -> {
            try {
                var out = new LinkedHashMap<Integer, List<Row>>();
                for (var item : Json.array(Json.object(text(MAPS + "/legend?f=json", 30)).get("layers"))) if (item instanceof Row layer)
                    out.put((int) layer.num("layerId"), Json.array(layer.get("legend")).stream().filter(Row.class::isInstance).map(Row.class::cast).filter(e -> e.has("imageData"))
                        .map(e -> Row.of("label", e.str("label", "").replace("<all other values>", "Other"), "image", e.str("imageData"))).toList());
                return out;
            } catch (IOException | IllegalArgumentException e) { throw new Unavailable("SODIR's map legend is temporarily unavailable.", e); }
        });
        return all.getOrDefault(id, List.of());
    }

    private static final int MOST_HITS = 30;

    /** What the chosen layers hold at one point of the map. Bounds are west, south, east, north; size is the map in pixels. */
    Row identify(double lon, double lat, List<Double> bounds, List<Double> size, List<Integer> ids) {
        if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) || bounds.size() != 4 || size.size() != 2 || bounds.stream().anyMatch(b -> !(Math.abs(b) <= 720)) || size.stream().anyMatch(n -> !(n >= 1 && n <= 10_000)))
            throw new IllegalArgumentException("Choose a point on the map.");
        var known = layers().stream().collect(java.util.stream.Collectors.toMap(Layer::id, l -> l));
        var chosen = ids.stream().filter(known::containsKey).distinct().limit(20).toList();
        if (chosen.isEmpty()) return Row.of("hits", List.of(), "more", 0);
        var query = new LinkedHashMap<String, String>();
        query.put("geometry", lon + "," + lat);
        query.put("geometryType", "esriGeometryPoint");
        query.put("sr", "4326");
        query.put("layers", "all:" + chosen.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")));
        query.put("tolerance", "7");
        query.put("mapExtent", bounds.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")));
        query.put("imageDisplay", size.get(0).intValue() + "," + size.get(1).intValue() + ",96");
        query.put("returnGeometry", "false");
        query.put("f", "json");
        try {
            var payload = Json.object(text(MAPS + "/identify?" + Web.query(query), 30));
            if (!(payload.get("results") instanceof List<?> results)) throw new IllegalArgumentException("Unexpected identify response.");
            var hits = new ArrayList<Row>();
            // Results keep the order of the panel, so the layer on top is listed first.
            for (int id : chosen) for (var item : results) if (item instanceof Row r && r.num("layerId") == id) hits.add(hit(r, known.get(id).name()));
            return Row.of("hits", hits.stream().limit(MOST_HITS).toList(), "more", Math.max(0, hits.size() - MOST_HITS));
        } catch (IOException | IllegalArgumentException e) { throw new Unavailable("SODIR could not answer what is at this point. Try again.", e); }
    }

    static Row hit(Row result, String layer) {
        var facts = new ArrayList<List<String>>();
        String page = null;
        boolean field = false;
        for (var e : ((Row) result.get("attributes")).entrySet()) {
            var key = e.getKey().strip().replaceAll("[.:]+$", "");
            var value = e.getValue() == null ? "" : e.getValue().toString().strip();
            if (key.equalsIgnoreCase("Fact page") && value.startsWith("https://factpages.sodir.no/")) { page = value; field = value.contains("/field/"); }
            var low = key.toLowerCase(java.util.Locale.ROOT);
            if (value.isEmpty() || value.equalsIgnoreCase("null") || value.startsWith("http") || low.startsWith("objectid") || low.startsWith("shape") || low.contains("npdid") || low.contains("guid") || low.contains("updated")) continue;
            var date = java.util.regex.Pattern.compile("(\\d{1,2})/(\\d{1,2})/(\\d{4})(?: .*)?").matcher(value);
            if (date.matches()) value = "%s-%02d-%02d".formatted(date.group(3), Integer.parseInt(date.group(1)), Integer.parseInt(date.group(2)));
            if (!value.equals(result.str("value"))) facts.add(List.of(key, value));
        }
        return Row.of("layer", layer, "name", result.str("value", layer), "facts", facts.stream().limit(14).toList(), "page", page, "field", field);
    }

    private String text(String url, int seconds) throws IOException { return new String(web.get(url, seconds), java.nio.charset.StandardCharsets.UTF_8); }
}
