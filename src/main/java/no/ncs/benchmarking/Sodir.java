package no.ncs.benchmarking;

import static no.ncs.benchmarking.Tables.*;

import java.io.IOException;
import java.time.Duration;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

/** SODIR FactPages tables: loading, cleaning and the "latest estimate per field" rule. */
final class Sodir {
    static final Map<String, String[]> TABLES = Map.of(
        "overview", new String[] {"field", "fldName"},
        "monthly", new String[] {"field_production_monthly", "prfInformationCarrier"},
        "yearly", new String[] {"field_production_yearly", "prfInformationCarrier"},
        "inplace", new String[] {"field_in_place_volumes", "fldName"},
        "reserves", new String[] {"field_reserves", "fldName"},
        "description", new String[] {"field_description", "fldName"},
        "investments", new String[] {"field_investment_yearly", "prfInformationCarrier"},
        "wells", new String[] {"wellbore_development_all", "wlbField"},
        "tops", new String[] {"wellbore_formation_top", "wlbName"},
        "equity", new String[] {"field_licensee_hst", "fldName"});

    /** SODIR column → short product name. Liquids in million Sm³, gas in billion Sm³. */
    static final Map<String, String> VOLUMES = volumes();
    static final List<String> PRODUCTS = List.copyOf(VOLUMES.values());

    private static Map<String, String> volumes() {
        var map = new LinkedHashMap<String, String>();
        map.put("prfPrdOilNetMillSm3", "oil");
        map.put("prfPrdGasNetBillSm3", "gas");
        map.put("prfPrdNGLNetMillSm3", "ngl");
        map.put("prfPrdCondensateNetMillSm3", "condensate");
        map.put("prfPrdOeNetMillSm3", "oe");
        map.put("prfPrdProducedWaterInFieldMillSm3", "water");
        return map;
    }

    private final Web web;
    private final Cache cache;

    Sodir(Web web, Cache cache) { this.web = web; this.cache = cache; }

    List<Row> load(String name, List<String> warnings) {
        return cache.get("sodir:" + name, Duration.ofHours(1), warnings, () -> {
            var table = TABLES.get(name);
            try {
                var rows = csv(web.sodirTable(table[0]));
                if (rows.isEmpty() || !rows.getFirst().containsKey(table[1])) throw new IllegalArgumentException("Unexpected SODIR table format.");
                return switch (name) {
                    case "monthly" -> monthly(rows);
                    case "yearly" -> yearly(rows);
                    case "wells" -> wells(rows);
                    // The largest table by far: only the columns in use are kept, which matters on small servers.
                    case "tops" -> Tables.map(rows, r -> Row.of("wlbName", r.str("wlbName"), "lsuName", r.str("lsuName") == null ? null : r.str("lsuName").intern(), "lsuTopDepth", r.num("lsuTopDepth"), "lsuBottomDepth", r.num("lsuBottomDepth")));
                    default -> rows;
                };
            } catch (IOException | IllegalArgumentException e) {
                throw new Unavailable("SODIR " + name + " data is temporarily unavailable.", e);
            }
        });
    }

    /** Missing table → warning and an empty list, so the remaining sections stay usable. */
    List<Row> optional(String name, List<String> warnings) {
        try { return load(name, warnings); } catch (Unavailable e) { warnings.add(e.getMessage()); return List.of(); }
    }

    private static double finite(double v) { return Double.isInfinite(v) ? Double.NaN : v; }

    /** field, year, month, oil, gas, … sorted by date. */
    static List<Row> monthly(List<Row> raw) {
        return raw.stream().filter(r -> r.num("prfYear") > 0 && r.num("prfMonth") >= 1 && r.num("prfMonth") <= 12).map(r -> {
            var row = Row.of("fldName", r.str("prfInformationCarrier"), "year", (int) r.num("prfYear"), "month", (int) r.num("prfMonth"));
            VOLUMES.forEach((from, to) -> row.put(to, finite(r.num(from))));
            return row;
        }).sorted(Comparator.<Row>comparingDouble(r -> r.num("year")).thenComparingDouble(r -> r.num("month"))).toList();
    }

    static List<Row> yearly(List<Row> raw) {
        return raw.stream().filter(r -> r.has("prfInformationCarrier") && !Double.isNaN(r.num("prfYear"))).map(r -> {
            var row = Row.of("fldName", r.str("prfInformationCarrier"), "year", (int) r.num("prfYear"));
            VOLUMES.forEach((from, to) -> row.put(to, finite(r.num(from))));
            return row;
        }).sorted(Comparator.<Row, String>comparing(r -> r.str("fldName")).thenComparingDouble(r -> r.num("year"))).toList();
    }

    static List<Row> wells(List<Row> raw) {
        var numbers = List.of("wlbTotalDepth", "wlbFinalVerticalDepth", "wlbWaterDepth", "wlbKellyBushElevation");
        var texts = List.of("wlbPurpose", "wlbStatus", "wlbContent", "wlbField", "wlbSubSea");
        return raw.stream().map(r -> {
            var row = Row.of("wlbWellboreName", r.str("wlbWellboreName"), "wlbMultilateral", r.str("wlbMultilateral"),
                "wlbProductionFacility", r.str("wlbProductionFacility"));
            for (var c : numbers) row.put(c, r.num(c));
            for (var c : List.of("wlbEntryYear", "wlbCompletionYear")) {
                double y = r.num(c);
                row.put(c, y > 0 && y == Math.rint(y) ? y : Double.NaN);   // SODIR zeros are placeholders
            }
            for (var c : texts) { var v = r.str(c); row.put(c, v == null ? null : v.strip().toUpperCase(Locale.ROOT)); }
            row.put("plugged_year", Stream.of("wlbPluggedDate", "wlbPluggedAbandonDate").map(c -> date(r.str(c)))
                .filter(java.util.Objects::nonNull).mapToDouble(LocalDate::getYear).min().orElse(Double.NaN));
            return row;
        }).toList();
    }

    private static final List<DateTimeFormatter> DATES = List.of(DateTimeFormatter.ofPattern("d.M.yyyy"), DateTimeFormatter.ofPattern("d/M/yyyy"), DateTimeFormatter.ofPattern("d-M-yyyy"));

    static LocalDate date(String text) {
        if (text == null || text.isBlank()) return null;
        text = text.strip();
        try {
            if (text.matches("\\d{4}-\\d{2}-\\d{2}.*")) return LocalDate.parse(text.substring(0, 10));
        } catch (DateTimeParseException e) { return null; }
        var day = text.split("[ T]")[0];
        for (var format : DATES) try { return LocalDate.parse(day, format); } catch (DateTimeParseException ignored) { }
        return null;
    }

    private static String dateColumn(List<Row> rows) {
        for (var column : List.of("fldDateOffResEstDisplay", "fldDateOffResEst"))
            if (rows.stream().anyMatch(r -> date(r.str(column)) != null)) return column;
        return null;
    }

    private static Row latestOf(List<Row> rows, String column) {
        Row best = null;
        LocalDate bestDate = null;
        for (var row : rows) {
            var date = column == null ? null : date(row.str(column));
            if (best == null || date == null && bestDate == null || date != null && (bestDate == null || !date.isBefore(bestDate))) { best = row; bestDate = date; }
        }
        return best == null ? new Row() : best;
    }

    /** Most recent resource estimate per field; ties keep the last row. */
    static Map<String, Row> latestPerField(List<Row> rows) {
        var column = dateColumn(rows);
        var out = new LinkedHashMap<String, Row>();
        group(rows, "fldName").forEach((field, part) -> out.put(field, latestOf(part, column)));
        return out;
    }

    static Row latest(List<Row> rows, String field) {
        var part = select(rows, field);
        return latestOf(part, dateColumn(part));
    }

    static List<Row> select(List<Row> rows, String field) { return rows.stream().filter(r -> field.equals(r.str("fldName"))).toList(); }

    /** Monthly volumes → calendar-day rates: Sm³/d for liquids, million Sm³/d for gas. */
    static List<Row> dailyRates(List<Row> monthly) {
        var out = new ArrayList<Row>();
        for (var m : monthly) {
            int year = (int) m.num("year"), month = (int) m.num("month"), days = YearMonth.of(year, month).lengthOfMonth();
            var row = Row.of("date", "%04d-%02d".formatted(year, month));
            for (var p : PRODUCTS) row.put(p, m.num(p) / days * (p.equals("gas") ? 1e3 : 1e6));
            row.put("water_cut", ratio(m.num("water"), m.num("water") + m.num("oil")));
            out.add(row);
        }
        return out;
    }
}
