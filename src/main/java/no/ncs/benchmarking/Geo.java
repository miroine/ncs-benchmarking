package no.ncs.benchmarking;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.Node;

/** Field outlines, WGS84 areas and the SODIR map-layer catalogue. */
final class Geo {
    static final String WMS = "https://factmaps.sodir.no/api/services/Factmaps/FactMapsWGS84/MapServer/WMSServer";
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

    /** Map layers published by SODIR's WMS that support web-map tiles. */
    Map<String, String> layers() {
        return cache.get("layers", Duration.ofDays(1), null, () -> {
            try {
                var factory = DocumentBuilderFactory.newInstance();
                factory.setNamespaceAware(true);
                factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
                factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
                var root = factory.newDocumentBuilder().parse(new ByteArrayInputStream(web.get(WMS + "?service=WMS&request=GetCapabilities&version=1.3.0", 20))).getDocumentElement();
                var out = new LinkedHashMap<String, String>();
                for (var capability : children(root, "Capability")) for (var layer : children(capability, "Layer")) visit(layer, Set.of(), out);
                if (out.isEmpty()) throw new Unavailable("No compatible SODIR map layers found.");
                return out;
            } catch (Unavailable e) { throw e;
            } catch (Exception e) { throw new Unavailable("SODIR layer catalogue is temporarily unavailable.", e); }
        });
    }

    private static List<Element> children(Element parent, String name) {
        var out = new ArrayList<Element>();
        for (Node n = parent.getFirstChild(); n != null; n = n.getNextSibling()) if (n instanceof Element e && name.equals(e.getLocalName())) out.add(e);
        return out;
    }

    private static void visit(Element layer, Set<String> inherited, Map<String, String> out) {
        var systems = new HashSet<>(inherited);
        for (var tag : List.of("CRS", "SRS")) for (var e : children(layer, tag)) systems.addAll(List.of(e.getTextContent().strip().split("\\s+")));
        var names = children(layer, "Name");
        var titles = children(layer, "Title");
        if (!names.isEmpty() && systems.contains("EPSG:3857")) {
            var name = names.getFirst().getTextContent().strip();
            out.put(name, titles.isEmpty() ? name : titles.getFirst().getTextContent().strip());
        }
        for (var child : children(layer, "Layer")) visit(child, systems, out);
    }
}
