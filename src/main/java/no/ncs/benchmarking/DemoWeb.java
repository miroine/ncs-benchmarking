package no.ncs.benchmarking;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/** Invented sample data for trying the interface offline. Field and company names are fictional. */
final class DemoWeb extends Web {
    private final Row uk = Json.object(resource("/demo/nsta.json"));

    @Override byte[] get(String url, int seconds) throws IOException { throw new IOException("Demo mode makes no network requests"); }

    @Override String sodirTable(String table) { return resource("/demo/" + table + ".csv"); }

    @Override String arcgis(String service, Map<String, String> q) throws IOException {
        var where = q.getOrDefault("where", "");
        if (service.equals(Shelf.DISCOVERIES)) return page(rows("ncs_discoveries"));
        if (service.equals(Shelf.VOLUMES)) return page(rows("ncs_volumes"));
        if (service.equals(Shelf.FACILITIES)) return page(rows("ncs_facilities"));
        if (service.equals(Geo.FIELD_LAYER) && where.equals("1=1")) return page(rows("ncs_outlines"));
        if (service.equals(Geo.FIELD_LAYER)) return page(rows("ncs_outlines").stream().filter(f -> where.equals("fldNpdidField=" + ((Row) f.get("attributes")).str("fldNpdidField"))).toList());
        var stats = q.getOrDefault("groupByFieldsForStatistics", "");
        if (stats.endsWith("PERIODMNTH")) return page(rows("duplicates"));
        if (!stats.isEmpty()) return page(rows("yearly"));
        if (service.equals(Nsta.PRODUCTION)) return page(named("monthly", "FIELDNAME", where));
        if (service.equals(Nsta.WELLS)) return page(where.startsWith("TARGETFLD") ? named("wells", "TARGETFLD", where) : List.of());
        if (service.equals(Nsta.REGIONS)) return page(rows("regions"));
        if (service.equals(Nsta.FIELDS)) return page(where.startsWith("FIELDNAME") ? named("fields", "FIELDNAME", where) : rows("fields"));
        return page(rows(service.contains("pipeline") ? "pipelines" : "facilities"));
    }

    @SuppressWarnings("unchecked")
    private List<Row> rows(String key) { return (List<Row>) (List<?>) Json.array(uk.get(key)); }

    private List<Row> named(String key, String column, String where) { return rows(key).stream().filter(f -> where.contains(column + "='" + ((Row) f.get("attributes")).str(column) + "'")).toList(); }

    private static String page(List<Row> features) { return Json.write(Row.of("features", features)); }
}
