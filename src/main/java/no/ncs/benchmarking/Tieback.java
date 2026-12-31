package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** First-pass screening of where a discovery could tie back. Room is read from public production, never from real host capacity. */
final class Tieback {
    private Tieback() {}

    /** SODIR's own words for discoveries whose development is still open. */
    static final Set<String> OPEN = Set.of("Production in clarification phase", "Production likely but unclarified", "Production not evaluated");
    static final String UNLIKELY = "Production is unlikely";

    static boolean open(Row discovery, boolean unlikely) {
        // Resources counted in another discovery are left to that one, so volumes are not counted twice.
        return discovery.str("part_of") == null && (OPEN.contains(discovery.str("status")) || unlikely && UNLIKELY.equals(discovery.str("status")));
    }

    /** Latest complete year against the best year, for gas, for liquids with water, and for oil equivalent. */
    static Row trend(List<Row> years, double remaining, int currentYear) {
        var whole = years.stream().filter(r -> r.num("year") < currentYear && r.num("oe") > 0).sorted(Comparator.comparingDouble(r -> r.num("year"))).toList();
        if (whole.isEmpty()) return new Row();
        var last = whole.getLast();
        var out = Row.of("last_year", last.num("year"), "last_oe", last.num("oe"));
        for (var kind : List.of("gas", "liquids", "oe")) {
            double best = 0, bestYear = Double.NaN;
            for (var r : whole) if (volume(r, kind) > best) { best = volume(r, kind); bestYear = r.num("year"); }
            // Below a tenth of a million Sm³ a year there is no system worth measuring.
            out.with(kind + "_share", best >= .1 ? volume(last, kind) / best : Double.NaN).with(kind + "_best_year", best >= .1 ? bestYear : Double.NaN).with(kind + "_gap", best >= .1 ? best - volume(last, kind) : Double.NaN).with(kind + "_best", best >= .1 ? best : Double.NaN);
        }
        // A field that stopped before the latest complete year is not carrying its host any more.
        if (last.num("year") < currentYear - 1) return Row.of("last_year", last.num("year"));
        return out.with("remaining_oe", remaining).with("years_left", remaining >= 0 ? remaining / last.num("oe") : Double.NaN);
    }

    private static double volume(Row r, String kind) {
        return switch (kind) { case "gas" -> zero(r.num("gas")); case "liquids" -> zero(r.num("oil")) + zero(r.num("condensate")) + zero(r.num("water")); default -> zero(r.num("oe")); };
    }

    private static double zero(double v) { return Double.isNaN(v) ? 0 : v; }

    static String system(String hcType) { return hcType == null ? "oe" : hcType.toUpperCase().startsWith("GAS") ? "gas" : "liquids"; }

    /** One row per host field, or per facility without a Norwegian field: its nearest processing facility, and how full and how long-lived it looks. */
    static List<Row> hosts(Row target, List<Row> facilities, Map<String, Row> trends, double radius) {
        var system = system(target.str("hc_type"));
        var nearest = new LinkedHashMap<String, Row>();
        var others = new LinkedHashMap<String, List<String>>();
        for (var f : facilities) {
            double km = Shelf.km(target, f);
            if (!(km <= radius)) continue;
            var key = f.str("field", "·" + f.str("facility"));
            others.computeIfAbsent(key, k -> new ArrayList<>()).add(f.str("facility"));
            var best = nearest.get(key);
            if (best == null || km < best.num("km")) nearest.put(key, new Row(f).with("km", km));
        }
        var out = new ArrayList<Row>();
        nearest.forEach((key, row) -> {
            var t = trends.getOrDefault(key, new Row());
            double room = 1 - t.num(system + "_share"), life = t.num("years_left");
            row.putAll(t);
            // Room and lifetime that are not public count as nothing, and the page says so.
            double score = .4 * (1 - row.num("km") / radius) + .35 * zero(room) + .25 * Math.min(1, zero(life) / 10);
            row.with("room", room).with("score", score).with("same_operator", target.str("operator") != null && target.str("operator").equals(row.str("operator")))
                .with("facilities", others.get(key).stream().filter(n -> !n.equals(row.str("facility"))).toList());
            out.add(row);
        });
        out.sort(Comparator.comparingDouble(r -> -r.num("score")));
        return out;
    }

    static Row closest(Row from, List<Row> facilities) {
        return facilities.stream().min(Comparator.comparingDouble(f -> Shelf.km(from, f))).map(f -> Row.of("host", f.str("field", f.str("facility")), "facility", f.str("facility"), "host_km", Shelf.km(from, f))).orElse(new Row());
    }
}
