package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.Map;
import java.util.TreeSet;

/** Ranks Norwegian fields by how closely they resemble one field or discovery, trait by trait. */
final class Analogues {
    private Analogues() {}

    /** Traits and their normal weights. A weight of zero leaves a trait out. */
    static final Map<String, Integer> WEIGHTS = weights();

    private static Map<String, Integer> weights() {
        var w = new LinkedHashMap<String, Integer>();
        for (var pair : List.of("size=3", "fluid=3", "geology=3", "depth=2", "drainage=2", "water=1", "development=1", "distance=1")) w.put(pair.split("=")[0], Integer.parseInt(pair.split("=")[1]));
        return w;
    }

    private static double middle(Row m, String low, String high) { return m.has(low) && m.has(high) ? (m.num(low) + m.num(high)) / 2 : m.has(low) ? m.num(low) : m.num(high); }

    private static double near(double a, double b, double span) { return Double.isNaN(a) || Double.isNaN(b) ? Double.NaN : Math.max(0, 1 - Math.abs(a - b) / span); }

    private static double shared(Collection<String> a, Collection<String> b) {
        var both = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        both.addAll(a);
        both.addAll(b);
        int union = both.size();
        return union == 0 ? Double.NaN : (a.size() + b.size() - union) / (double) union;
    }

    private static boolean overlap(List<String> a, List<String> b) { return a.stream().anyMatch(x -> b.stream().anyMatch(x::equalsIgnoreCase)); }

    private static List<String> fluids(Row m) {
        var type = m.str("hc_type");
        return type == null || type.equalsIgnoreCase("Unknown") || type.isBlank() ? List.of() : Arrays.asList(type.toUpperCase().split("/"));
    }

    static double geology(Row a, Row b) {
        var known = List.of("formations", "groups", "ages", "lithology");
        if (known.stream().allMatch(k -> a.list(k).isEmpty()) || known.stream().allMatch(k -> b.list(k).isEmpty())) return Double.NaN;
        if (overlap(a.list("formations"), b.list("formations"))) return 1;
        if (overlap(a.list("groups"), b.list("groups"))) return .7;
        boolean age = overlap(a.list("ages"), b.list("ages")), rock = overlap(a.list("lithology"), b.list("lithology"));
        return age && rock ? .4 : age || rock ? .15 : 0;
    }

    /** One trait from 0 (nothing alike) to 1 (the same). NaN when either side has no value. */
    static double score(String trait, Row a, Row b) {
        return switch (trait) {
            case "size" -> a.num("recoverable_oe") > 0 && b.num("recoverable_oe") > 0 ? Math.max(0, 1 - Math.abs(Math.log10(a.num("recoverable_oe") / b.num("recoverable_oe")))) : Double.NaN;
            case "fluid" -> fluids(a).isEmpty() || fluids(b).isEmpty() ? Double.NaN : shared(new HashSet<>(fluids(a)), new HashSet<>(fluids(b)));
            case "geology" -> geology(a, b);
            case "depth" -> near(a.num("depth_mid_m"), b.num("depth_mid_m"), 1500);
            case "drainage" -> stated(a) && stated(b) ? shared(drives(a), drives(b)) : Double.NaN;
            case "water" -> near(middle(a, "water_depth_min_m", "water_depth_max_m"), middle(b, "water_depth_min_m", "water_depth_max_m"), 250);
            case "development" -> concepts(a).isEmpty() || concepts(b).isEmpty() ? Double.NaN : shared(concepts(a), concepts(b));
            case "distance" -> near(0, Shelf.km(a, b), 200);
            default -> throw new IllegalArgumentException("Unknown trait.");
        };
    }

    /** How a field is built. Its power source and staffing are not part of the comparison. */
    private static Set<String> concepts(Row m) {
        var out = new java.util.LinkedHashSet<String>(m.list("concept"));
        out.removeAll(List.of("Unmanned", "Power from shore", "Onshore processing"));
        return out;
    }

    /** What pushes the oil or gas out, so that WAG counts as close to water and gas injection. */
    private static Set<String> drives(Row m) {
        var s = m.str("drainage_strategy");
        return switch (s) {
            case "WAG" -> Set.of("water", "gas", "alternating");
            case "Water & gas injection" -> Set.of("water", "gas");
            case "Water injection" -> Set.of("water");
            case "Gas injection" -> Set.of("gas");
            default -> Set.of(s);
        };
    }

    private static boolean stated(Row m) { return m.str("drainage_strategy") != null && !m.str("drainage_strategy").equals("Not stated"); }

    static Map<String, Integer> chosen(Object given) {
        var out = new LinkedHashMap<>(WEIGHTS);
        if (given instanceof Row row) for (var trait : WEIGHTS.keySet()) if (row.has(trait)) {
            double w = row.num(trait);
            if (!(w >= 0 && w <= 5)) throw new IllegalArgumentException("Weights run from 0 to 5.");
            out.put(trait, (int) w);
        }
        if (out.values().stream().mapToInt(i -> i).sum() == 0) throw new IllegalArgumentException("Give at least one trait some weight.");
        return out;
    }

    /**
     * match = Σ weight × score ÷ Σ weight, over the traits known for the target. A trait the other field lacks counts as no match,
     * so thinly described fields cannot rise to the top. Fields with less than half of the weight compared are left out.
     */
    static List<Row> rank(Row target, Map<String, Row> fields, Map<String, Integer> weights) {
        // A trait is usable when the target has a value for it; comparing the target with itself shows that.
        var usable = weights.entrySet().stream().filter(e -> e.getValue() > 0 && !Double.isNaN(score(e.getKey(), target, target))).toList();
        double total = usable.stream().mapToInt(Map.Entry::getValue).sum();
        var out = new ArrayList<Row>();
        if (total == 0) return out;
        fields.forEach((name, m) -> {
            double sum = 0, known = 0;
            var scores = new Row();
            for (var e : usable) {
                double s = score(e.getKey(), target, m);
                scores.put(e.getKey(), s);
                if (!Double.isNaN(s)) { sum += e.getValue() * s; known += e.getValue(); }
            }
            if (known / total < .5) return;
            out.add(traits(m).with("name", name).with("match", sum / total).with("compared", known / total).with("km", Shelf.km(target, m)).with("scores", scores));
        });
        out.sort(Comparator.<Row>comparingDouble(r -> -r.num("match")).thenComparing(r -> r.str("name")));
        return out;
    }

    /** What the page shows about a field beside the match itself. */
    static Row traits(Row m) {
        var out = new Row();
        for (var c : List.of("hc_type", "status", "operator", "area", "recoverable_oe", "depth_mid_m", "formations_text", "groups_text", "main_concept", "drainage_strategy", "start_year", "peak_year", "rf_oil", "rf_gas", "rf_oe", "peak_offtake_pct",
            "years_to_peak", "producers_drilled", "reserves_per_producer", "injector_producer_ratio", "cum_water_cut", "produced_share_oe", "lon", "lat")) out.put(c, m.get(c));
        return out.with("concept_text", String.join(", ", concepts(m).stream().toList())).with("water_depth_m", middle(m, "water_depth_min_m", "water_depth_max_m"));
    }
}
