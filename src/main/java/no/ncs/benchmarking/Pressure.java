package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Reservoir pressure and temperature: user table → curated table → description text → depth-based estimate, always labelled. */
final class Pressure {
    private Pressure() {}

    private static final Map<String, List<String>> ALIASES = Map.of(
        "field", List.of("field", "fldname", "field name", "name"),
        "formation", List.of("formation", "reservoir", "fm"),
        "datum_depth_m", List.of("datum_depth_m", "depth", "depth_m", "datum", "datum depth"),
        "pressure_bar", List.of("pressure_bar", "pressure", "p_bar", "pi", "initial pressure", "pressure (bar)"),
        "temperature_c", List.of("temperature_c", "temperature", "t_c", "temp", "reservoir temperature", "temperature (c)"),
        "regime", List.of("regime", "pressure regime", "comment"),
        "confidence", List.of("confidence", "quality"),
        "source", List.of("source", "reference"));

    static List<Row> normalise(List<Row> raw) {
        var out = new ArrayList<Row>();
        for (var r : Tables.lowerHeaders(raw)) {
            var row = new Row();
            for (var column : List.of("field", "formation", "datum_depth_m", "pressure_bar", "temperature_c", "regime", "confidence", "source")) {
                var name = ALIASES.get(column).stream().filter(r::containsKey).findFirst().orElse("");
                row.put(column, column.endsWith("_m") || column.endsWith("_bar") || column.endsWith("_c") ? (Object) r.num(name) : r.str(name));
            }
            if (row.str("field") == null || !row.has("pressure_bar") && !row.has("temperature_c")) continue;
            row.put("field", row.str("field").strip().toUpperCase(Locale.ROOT));
            out.add(row);
        }
        return out;
    }

    static List<Row> curated() {
        var rows = normalise(Tables.csv(Web.resource("/data/reservoir_pt.csv")));
        for (var row : rows) if (!row.str("source", "").contains("https://"))
            row.with("confidence", "unverified").with("source", "Unverified legacy seed; not individually source-checked: " + row.str("source", ""));
        return rows;
    }

    /** {bar, °C} from 0.101 bar/m and 4 °C + 35 °C per km of sediment. */
    static double[] estimate(double depth, double waterDepth) {
        if (!(depth > 0)) return new double[] {Double.NaN, Double.NaN};
        double sediment = depth - (Double.isNaN(waterDepth) ? 0 : waterDepth);
        return new double[] {Math.rint(0.101 * depth), Math.rint(4 + 0.035 * Math.max(sediment, 0))};
    }

    static Map<String, Row> forFields(Map<String, Row> facts, List<Row> user) {
        var curated = curated();
        var out = new LinkedHashMap<String, Row>();
        facts.forEach((field, fact) -> {
            var row = Row.of("datum_depth_m", fact.num("depth_mid_m"));
            var name = field.toUpperCase(Locale.ROOT);
            var label = "User table";
            var hit = user.stream().filter(r -> name.equals(r.str("field"))).findFirst().orElse(null);
            if (hit == null) { label = "Curated table"; hit = curated.stream().filter(r -> name.equals(r.str("field"))).findFirst().orElse(null); }
            if (hit != null) {
                for (var c : List.of("formation", "pressure_bar", "temperature_c", "regime")) row.put(c, hit.get(c));
                row.with("confidence", hit.str("confidence", "stated")).with("source", hit.has("source") ? label + ": " + hit.str("source") : label);
                if (hit.has("datum_depth_m")) row.put("datum_depth_m", hit.get("datum_depth_m"));
            } else {
                if (fact.has("pressure_bar_text")) row.with("pressure_bar", fact.num("pressure_bar_text")).with("confidence", "stated").with("source", "SODIR description text");
                if (fact.has("temperature_c_text")) row.with("temperature_c", fact.num("temperature_c_text")).with("confidence", "stated").with("source", "SODIR description text");
                var estimate = estimate(fact.num("depth_mid_m"), fact.num("water_depth_min_m"));
                boolean hpht = Boolean.TRUE.equals(fact.get("hpht"));
                if (!row.has("pressure_bar") && !hpht) row.put("pressure_bar", estimate[0]);
                if (!row.has("temperature_c")) row.put("temperature_c", estimate[1]);
                if (!row.has("source") && !Double.isNaN(estimate[0])) row.with("confidence", "estimate")
                    .with("source", "Hydrostatic / geothermal estimate from text depth")
                    .with("regime", hpht ? "HPHT (text) - pressure estimate not applicable" : "Assumed normally pressured");
            }
            out.put(field, row);
        });
        return out;
    }
}
