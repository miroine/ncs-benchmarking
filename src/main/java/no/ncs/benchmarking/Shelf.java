package no.ncs.benchmarking;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** Positions on the Norwegian shelf from SODIR's data service: field and discovery outlines, resource estimates and facilities. */
final class Shelf {
    static final String ROOT = "https://factmaps.sodir.no/api/rest/services/DataService/Data/MapServer/";
    static final String DISCOVERIES = ROOT + "7000", VOLUMES = ROOT + "7008", FACILITIES = ROOT + "6000", FIELDS = Geo.FIELD_LAYER;
    private static final Duration DAY = Duration.ofDays(1);

    private final Web web;
    private final Cache cache;

    Shelf(Web web, Cache cache) { this.web = web; this.cache = cache; }

    /** All records of one layer. A partial answer is an error. */
    private List<Row> all(String what, String layer, String columns, boolean shapes) {
        var out = new ArrayList<Row>();
        try {
            for (int page = 0; page < 20; page++) {
                var q = new LinkedHashMap<String, String>();
                q.put("where", "1=1");
                q.put("outFields", columns);
                q.put("returnGeometry", String.valueOf(shapes));
                q.put("outSR", "4326");
                if (shapes) { q.put("maxAllowableOffset", "0.002"); q.put("geometryPrecision", "4"); }
                q.put("orderByFields", "OBJECTID");
                q.put("resultOffset", String.valueOf(out.size()));
                q.put("resultRecordCount", "1000");
                q.put("f", "json");
                var payload = Json.object(web.arcgis(layer, q));
                if (payload.get("error") != null || !(payload.get("features") instanceof List<?> list)) throw new IllegalArgumentException("Unexpected answer.");
                for (var item : list) if (item instanceof Row r) out.add(r);
                if (list.isEmpty() || !Boolean.TRUE.equals(payload.get("exceededTransferLimit"))) return List.copyOf(out);
            }
            throw new IllegalArgumentException("Too many pages.");
        } catch (IOException | IllegalArgumentException e) { throw new Unavailable("SODIR's " + what + " are temporarily unavailable.", e); }
    }

    /** Rings and the centre of the largest one. Points keep their own position. */
    static Row place(Row geometry) {
        if (geometry == null) return new Row();
        if (geometry.has("x") && geometry.has("y")) return Row.of("lon", geometry.num("x"), "lat", geometry.num("y"));
        double most = 0;
        double[] centre = null;
        var rings = Json.array(geometry.get("rings"));
        for (var item : rings) {
            var ring = Json.array(item);
            double area = 0, x = 0, y = 0;
            if (ring.size() < 4) continue;
            // Measured from the first corner, which keeps small shapes accurate.
            double ox = at(ring.getFirst(), 0), oy = at(ring.getFirst(), 1);
            for (int i = 1; i < ring.size(); i++) {
                double ax = at(ring.get(i - 1), 0) - ox, ay = at(ring.get(i - 1), 1) - oy, bx = at(ring.get(i), 0) - ox, by = at(ring.get(i), 1) - oy, cross = ax * by - bx * ay;
                area += cross; x += (ax + bx) * cross; y += (ay + by) * cross;
            }
            if (Math.abs(area) > most) { most = Math.abs(area); centre = new double[] {ox + x / (3 * area), oy + y / (3 * area)}; }
        }
        return centre == null ? new Row() : Row.of("lon", centre[0], "lat", centre[1], "rings", rings);
    }

    private static double at(Object point, int i) { return Row.toNumber(Json.array(point).get(i)); }

    /** Great-circle distance in km; NaN when a position is missing. */
    static double km(Row a, Row b) {
        double la = Math.toRadians(a.num("lat")), lb = Math.toRadians(b.num("lat")), dl = Math.toRadians(b.num("lon") - a.num("lon"));
        double h = Math.pow(Math.sin((lb - la) / 2), 2) + Math.cos(la) * Math.cos(lb) * Math.pow(Math.sin(dl / 2), 2);
        return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
    }

    /** SODIR field number → position and outline. */
    Map<Integer, Row> fields() {
        return cache.get("shelf:fields", DAY, null, () -> {
            var out = new LinkedHashMap<Integer, Row>();
            for (var f : all("field outlines", FIELDS, "fldNpdidField", true)) {
                var where = place(f.get("geometry") instanceof Row g ? g : null);
                if (where.has("lon")) out.put((int) ((Row) f.get("attributes")).num("fldNpdidField"), where);
            }
            return out;
        });
    }

    private static final Map<String, String> VOLUME = Map.of("dscRecoverableOil", "oil", "dscRecoverableGas", "gas", "dscRecoverableNGL", "ngl", "dscRecoverableCondensate", "condensate", "dscRecoverableOe", "oe");

    /** Every discovery with its latest official resource estimate. */
    List<Row> discoveries() {
        return cache.get("shelf:discoveries", DAY, null, () -> {
            var newest = new LinkedHashMap<Integer, List<Row>>();
            for (var v : all("discovery resources", VOLUMES, "dscNpdidDiscovery,dscDateOffResEstDisplay,dscReservesRC," + String.join(",", VOLUME.keySet()), false)) {
                var a = (Row) v.get("attributes");
                var kept = newest.computeIfAbsent((int) a.num("dscNpdidDiscovery"), k -> new ArrayList<>());
                double mine = or(a.num("dscDateOffResEstDisplay")), best = kept.isEmpty() ? mine : or(kept.getFirst().num("dscDateOffResEstDisplay"));
                if (mine > best) kept.clear();
                if (mine >= best) kept.add(a);
            }
            var out = new ArrayList<Row>();
            for (var d : all("discoveries", DISCOVERIES, "dscNpdidDiscovery,dscName,dscCurrentActivityStatus,dscDiscoveryYear,fldName,dscHcType,nmaName,cmpLongName,dscFactPageUrl,dscResInclInDiscoveryName", true)) {
                var a = (Row) d.get("attributes");
                var row = Row.of("id", (int) a.num("dscNpdidDiscovery"), "name", a.str("dscName"), "status", a.str("dscCurrentActivityStatus", "Not stated"), "year", a.num("dscDiscoveryYear"), "field", a.str("fldName"),
                    "hc_type", a.str("dscHcType") == null || a.str("dscHcType").isBlank() ? null : a.str("dscHcType"), "area", a.str("nmaName"), "operator", a.str("cmpLongName"), "page", a.str("dscFactPageUrl"), "part_of", a.str("dscResInclInDiscoveryName"));
                row.putAll(place(d.get("geometry") instanceof Row g ? g : null));
                var volumes = newest.getOrDefault((int) a.num("dscNpdidDiscovery"), List.of());
                VOLUME.forEach((from, to) -> row.put(to, volumes.isEmpty() ? Double.NaN : Tables.sum(volumes, from)));
                row.put("resource_class", volumes.isEmpty() ? null : volumes.getFirst().str("dscReservesRC"));
                if (row.has("lon")) out.add(row);
            }
            return List.copyOf(out);
        });
    }

    private static double or(double v) { return Double.isNaN(v) ? -1 : v; }

    /** Fields that have, or once had, a platform or floating unit of their own. */
    java.util.Set<String> withSurface() {
        return facilities().stream().map(f -> (Row) f.get("attributes")).filter(a -> "Y".equals(a.str("fclSurface")) && "FIELD".equals(a.str("fclBelongsToKind")) && a.str("fclBelongsToName") != null)
            .map(a -> a.str("fclBelongsToName")).collect(java.util.stream.Collectors.toSet());
    }

    private List<Row> facilities() {
        return cache.get("shelf:facilities", DAY, null, () -> all("facilities", FACILITIES, "fclName,fclKind,fclPhase,fclFunctions,fclSurface,fclWaterDepth,fclStartupDate,fclDesignLifetime,fclBelongsToName,fclBelongsToKind,fclCurrentOperatorName,fclNationCode2,fclFactPageUrl", true));
    }

    /** Surface facilities in service that SODIR lists with processing. */
    List<Row> hosts() {
        return cache.get("shelf:hosts", DAY, null, () -> facilities().stream().filter(f -> isHost((Row) f.get("attributes"))).map(f -> {
                var a = (Row) f.get("attributes");
                boolean norwegian = "NO".equals(a.str("fclNationCode2", "NO"));
                return Row.of("facility", a.str("fclName"), "kind", a.str("fclKind"), "field", norwegian ? a.str("fclBelongsToName") : null, "nation", a.str("fclNationCode2"), "operator", a.str("fclCurrentOperatorName"),
                    "water_depth_m", a.num("fclWaterDepth") > 0 ? a.num("fclWaterDepth") : Double.NaN, "startup", year(a.num("fclStartupDate")), "design_life", a.num("fclDesignLifetime") > 0 ? a.num("fclDesignLifetime") : Double.NaN,
                    "page", a.str("fclFactPageUrl")).with("lon", place((Row) f.get("geometry")).get("lon")).with("lat", place((Row) f.get("geometry")).get("lat"));
            }).filter(r -> r.has("lon")).toList());
    }

    static boolean isHost(Row a) {
        return "Y".equals(a.str("fclSurface")) && "IN SERVICE".equals(a.str("fclPhase")) && "FIELD".equals(a.str("fclBelongsToKind")) && a.str("fclFunctions", "").contains("PROCESSING");
    }

    private static double year(double epoch) { return Double.isNaN(epoch) ? Double.NaN : java.time.Instant.ofEpochMilli((long) epoch).atZone(java.time.ZoneOffset.UTC).getYear(); }
}
