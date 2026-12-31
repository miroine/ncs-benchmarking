package no.ncs.benchmarking;

import static no.ncs.benchmarking.Tables.*;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Public NSTA (UK) services. Source blanks stay missing, and UK records never receive Norwegian tax or reserves. */
final class Nsta {
    static final String ROOT = "https://services-eu1.arcgis.com/OZMfUznmLTnWccBc/arcgis/rest/services/";
    static final String FIELDS = ROOT + "Offshore_hydrocarbon_fields_(WGS84)/FeatureServer/0";
    static final String PRODUCTION = ROOT + "UKCS_hydrocarbon_field_production_reports_PPRS_polygons_WGS84/FeatureServer/6";
    static final String WELLS = ROOT + "UKCS%20offshore%20petroleum%20wells%20bottom%20holes%20WGS84/FeatureServer/0";
    static final String REGIONS = ROOT + "PDF_map_regions_(WGS84)/FeatureServer/0";
    static final String BASIS = "NSTA pipeline gas; oil+condensate+gas OE proxy; NGL unavailable";
    private static final String WHERE = "LOCATION='OFFSHORE' AND UNITTYPCOD IN ('P','G','OTL')";
    private static final Map<String, String> VOLUMES = Map.of("OILPRODM3", "oil", "GASPIPVOL", "gas", "GCONDVOL", "condensate", "WATPRODVOL", "water");
    private static final Duration HOUR = Duration.ofHours(1), DAY = Duration.ofDays(1);

    record Layer(String service, String columns) {}

    static final Map<String, Layer> MAP = mapSources();

    private static Map<String, Layer> mapSources() {
        var map = new LinkedHashMap<String, Layer>();
        map.put("Nearby fields", new Layer(FIELDS, "FIELDNAME,FIELDTYPE,STATUS,CURR_OPER"));
        map.put("Pipelines", new Layer(ROOT + "UKCS_offshore_infrastructure_pipeline_linear_(WGS84)/FeatureServer/1", "PIPE_NAME,FLUID,STATUS,DESCRIPTIO"));
        map.put("Platforms / facilities", new Layer(ROOT + "UKCS%20offshore%20infrastructure%20surface%20points%20WGS84/FeatureServer/1", "NAME,INF_TYPE,STATUS,DESCRIPTIO"));
        map.put("Wellbores", new Layer(WELLS, "WELLREGNO,TARGETFLD,DEVTYPE,WELLOPSTAT"));
        return map;
    }

    private final Web web;
    private final Cache cache;

    Nsta(Web web, Cache cache) { this.web = web; this.cache = cache; }

    /** Ordered, complete pagination; a partial result is an error, not an answer. */
    List<Row> query(String service, String... parameters) {
        var records = new ArrayList<Row>();
        while (records.size() < 250_000) {
            var q = new LinkedHashMap<String, String>();
            for (var pair : List.of("f=json", "where=1=1", "outFields=*", "returnGeometry=false", "orderByFields=OBJECTID", "resultRecordCount=2000"))
                q.put(pair.substring(0, pair.indexOf('=')), pair.substring(pair.indexOf('=') + 1));
            q.put("resultOffset", Integer.toString(records.size()));
            for (int i = 0; i < parameters.length; i += 2) q.put(parameters[i], parameters[i + 1]);
            Row payload;
            try { payload = Json.object(web.arcgis(service, q)); }
            catch (IOException | IllegalArgumentException e) { throw new Unavailable("The NSTA public data service could not be read. Try again, or use NCS.", e); }
            if (payload.get("error") != null || !(payload.get("features") instanceof List<?> page))
                throw new Unavailable("NSTA returned an invalid response; no partial data was used.");
            for (var item : page) if (item instanceof Row row) records.add(row); else throw new Unavailable("NSTA returned an invalid record.");
            if (!Boolean.TRUE.equals(payload.get("exceededTransferLimit"))) return records;
            if (page.isEmpty()) throw new Unavailable("NSTA stopped before all records were returned.");
        }
        throw new Unavailable("The NSTA query exceeded the safe size limit.");
    }

    private static List<Row> attributes(List<Row> features) {
        return features.stream().map(f -> {
            if (f.get("attributes") instanceof Row row) return row;
            throw new Unavailable("NSTA records have an invalid attribute schema.");
        }).toList();
    }

    static String key(String name) { return "UKCS::" + name.strip().toUpperCase(Locale.ROOT); }

    private static String sql(String name) { return name.replace("'", "''"); }

    List<Row> fields(List<String> warnings) {
        return cache.get("uk:fields", HOUR, warnings, () -> {
            var raw = attributes(query(FIELDS, "outFields", "OBJECTID,FIELDNAME,FIELDTYPE,STATUS,CURR_OPER,DEPTH_M,PROD_DATE,DISC_DATE,DISC_WELL"));
            var names = new HashSet<String>();
            var out = new ArrayList<Row>();
            for (var r : raw) {
                if (r.str("FIELDNAME") == null) throw new Unavailable("The NSTA field catalogue is invalid.");
                var name = r.str("FIELDNAME").strip().toUpperCase(Locale.ROOT);
                if (!names.add(name)) throw new Unavailable("NSTA field names are not unique; field identity needs review.");
                out.add(Row.of("fldName", key(name), "field_name", name, "fldHcType", r.str("FIELDTYPE"), "fldCurrentActivitySatus", r.str("STATUS"),
                    "fldMainArea", "UKCS", "cmpLongName", r.str("CURR_OPER"), "wlbName", null, "DEPTH_M", r.str("DEPTH_M"), "DISC_WELL", r.str("DISC_WELL")));
            }
            if (out.isEmpty()) throw new Unavailable("The NSTA field catalogue is empty.");
            return out;
        });
    }

    private static Row volumes(Row raw, Row target) {
        VOLUMES.forEach((from, to) -> {
            double v = raw.num(from);
            if (v < 0 || Double.isInfinite(v)) throw new Unavailable("NSTA " + from + " has invalid volumes.");
            target.put(to, v / 1e6);              // kSm³ gas → GSm³; m³ liquid → MSm³
        });
        return target.with("ngl", Double.NaN).with("oe", target.num("oil") + target.num("gas") + target.num("condensate"));
    }

    List<Row> yearly(List<String> warnings) {
        return cache.get("uk:yearly", HOUR, warnings, () -> {
            var stats = new ArrayList<Row>();
            for (var name : List.of("OILPRODM3", "GASPIPVOL", "GCONDVOL", "WATPRODVOL")) { stats.add(stat("sum", name, name)); stats.add(stat("count", name, "n_" + name)); }
            stats.add(stat("count", "OBJECTID", "months"));
            stats.add(stat("min", "PERIODMNTH", "first_month"));
            stats.add(stat("max", "PERIODMNTH", "last_month"));
            var raw = attributes(query(PRODUCTION, "where", WHERE, "outFields", "", "groupByFieldsForStatistics", "FIELDNAME,PERIODYR",
                "outStatistics", Json.write(stats), "orderByFields", "FIELDNAME,PERIODYR"));
            var duplicates = attributes(query(PRODUCTION, "where", WHERE, "outFields", "", "groupByFieldsForStatistics", "FIELDNAME,PERIODYR,PERIODMNTH",
                "outStatistics", Json.write(List.of(stat("count", "OBJECTID", "records"))), "having", "COUNT(OBJECTID)>1", "orderByFields", "FIELDNAME,PERIODYR,PERIODMNTH"));
            var known = fields(null).stream().map(f -> f.str("field_name")).collect(Collectors.toSet());
            return annual(raw.stream().filter(r -> known.contains(r.str("FIELDNAME"))).toList(), duplicates);
        });
    }

    private static Row stat(String type, String field, String name) { return Row.of("statisticType", type, "onStatisticField", field, "outStatisticFieldName", name); }

    /** Keeps contiguous first/last reporting years; blanks interior gaps and duplicated field-months. */
    static List<Row> annual(List<Row> raw, List<Row> duplicates) {
        var duplicated = duplicates.stream().map(r -> r.str("FIELDNAME") + "|" + (int) r.num("PERIODYR")).collect(Collectors.toSet());
        var seen = new HashSet<String>();
        var out = new ArrayList<Row>();
        group(raw, "FIELDNAME").forEach((field, rows) -> {
            double firstYear = min(rows, "PERIODYR"), lastYear = max(rows, "PERIODYR");
            for (var r : rows) {
                int year = (int) r.num("PERIODYR");
                if (!seen.add(field + "|" + year)) throw new Unavailable("NSTA returned duplicate field-years.");
                double months = r.num("months"), first = r.num("first_month"), last = r.num("last_month");
                boolean complete = months == last - first + 1 && first >= 1 && last <= 12 && (year == firstYear || first == 1)
                    && (year == lastYear || last == 12) && !duplicated.contains(field + "|" + year);
                var clean = new Row(r);
                for (var name : VOLUMES.keySet()) if (r.num("n_" + name) != months) clean.put(name, null);
                var row = volumes(clean, Row.of("fldName", key(field), "year", year));
                if (!complete) for (var p : Sodir.PRODUCTS) row.put(p, Double.NaN);
                out.add(row.with("reporting_months", months).with("complete_reporting", complete).with("partial_boundary_year", complete && months < 12));
            }
        });
        out.sort(java.util.Comparator.<Row, String>comparing(r -> r.str("fldName")).thenComparingDouble(r -> r.num("year")));
        return out;
    }

    List<Row> monthly(String name, List<String> warnings) {
        return cache.get("uk:monthly:" + name, HOUR, warnings, () -> {
            var raw = attributes(query(PRODUCTION, "where", WHERE + " AND FIELDNAME='" + sql(name) + "'",
                "outFields", "FIELDNAME,PERIODYR,PERIODMNTH,OILPRODM3,GASPIPVOL,GCONDVOL,WATPRODVOL"));
            var seen = new HashSet<Integer>();
            var out = new ArrayList<Row>();
            for (var r : raw) {
                int year = (int) r.num("PERIODYR"), month = (int) r.num("PERIODMNTH");
                if (month < 1 || month > 12) throw new Unavailable("NSTA returned an invalid reporting month.");
                if (!seen.add(year * 100 + month)) throw new Unavailable("NSTA lists several reporting units for the same field-month; they are not added together.");
                out.add(volumes(r, Row.of("fldName", key(name), "year", year, "month", month)));
            }
            out.sort(java.util.Comparator.<Row>comparingDouble(r -> r.num("year")).thenComparingDouble(r -> r.num("month")));
            return out;
        });
    }

    List<Row> wells(String name, List<String> warnings) {
        return cache.get("uk:wells:" + name, DAY, warnings, () -> attributes(query(WELLS, "where", "TARGETFLD='" + sql(name) + "'",
            "outFields", "WELLREGNO,TARGETFLD,ORIGINTENT,CURRWELLIN,DEVTYPE,COMPLESTAT,WELLOPSTAT,COMPLEDATE,SPUDDATE,TDMDDEPM,TDTVDSSM")).stream().map(r -> {
                var row = new Row(r);
                for (var c : List.of("COMPLEDATE", "SPUDDATE")) if (r.has(c)) row.put(c, java.time.Instant.ofEpochMilli((long) r.num(c)).toString().substring(0, 10));
                return row;
            }).toList());
    }

    Row outline(String name) {
        return cache.get("uk:outline:" + name, DAY, null, () -> {
            try { return Geo.outline(query(FIELDS, "where", "FIELDNAME='" + sql(name) + "'", "outFields", "OBJECTID", "returnGeometry", "true", "outSR", "4326")); }
            catch (IllegalArgumentException e) { throw new Unavailable("The NSTA field outline could not be read: " + e.getMessage(), e); }
        });
    }

    static double[] bounds(Row outline, double km) {
        if (!(km >= 10 && km <= 150)) throw new IllegalArgumentException("Choose a map distance from 10 to 150 km.");
        double s = 90, n = -90, w = 180, e = -180;
        var points = new ArrayList<Object>(Json.array(outline.get("points")));
        for (var line : Json.array(outline.get("lines"))) points.addAll(Json.array(line));
        for (var item : points) {
            var p = Json.array(item);
            double lat = Row.toNumber(p.get(0)), lon = Row.toNumber(p.get(1));
            s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon);
        }
        double lat = (s + n) / 2, lon = (w + e) / 2, m = km * 1000;
        return new double[] {Geo.travel(lon, lat, 270, m)[0], Geo.travel(lon, lat, 180, m)[1], Geo.travel(lon, lat, 90, m)[0], Geo.travel(lon, lat, 0, m)[1]};
    }

    Row context(String kind, double[] bounds) {
        var layer = MAP.get(kind);
        if (layer == null) throw new IllegalArgumentException("Unknown map layer.");
        var box = java.util.Arrays.stream(bounds).mapToObj(Double::toString).collect(Collectors.joining(","));
        return cache.get("uk:context:" + kind + box, HOUR, null, () -> {
            var features = query(layer.service(), "outFields", layer.columns(), "returnGeometry", "true", "outSR", "4326", "geometry", box,
                "geometryType", "esriGeometryEnvelope", "inSR", "4326", "spatialRel", "esriSpatialRelIntersects", "maxAllowableOffset", "0.0001",
                "returnCentroid", Boolean.toString(kind.equals("Nearby fields")));
            for (var f : features) if (!(f.get("geometry") instanceof Row g) || Set.of("rings", "paths", "x").stream().noneMatch(g::containsKey))
                throw new Unavailable("NSTA " + kind + " returned a record without usable geometry.");
            return Row.of("title", kind, "source", layer.service(), "features", features);
        });
    }

    List<Row> ownership() {
        var columns = new StringBuilder("FIELDNAME");
        for (int i = 1; i <= 20; i++) { var s = i == 1 ? "" : Integer.toString(i); columns.append(",CURRLIC").append(s).append(",EQUITY").append(s); }
        return cache.get("uk:ownership", HOUR, null, () -> query(FIELDS, "outFields", columns.toString(), "returnCentroid", "true", "outSR", "4326"));
    }

    List<Row> regions() { return cache.get("uk:regions", DAY, null, () -> query(REGIONS, "returnGeometry", "true", "outFields", "LINKTOPROD", "outSR", "4326")); }
}
