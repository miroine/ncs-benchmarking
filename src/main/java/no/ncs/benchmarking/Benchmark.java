package no.ncs.benchmarking;

import static no.ncs.benchmarking.Tables.*;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Field benchmarking: master table, normalised profiles, envelopes, ratios and type curves.
 * Liquids are million Sm³, gas billion Sm³, oil equivalent million Sm³ (1 GSm³ gas = 1 MSm³ o.e.).
 */
final class Benchmark {
    private Benchmark() {}

    static final Set<String> NEVER_DRILLED = Set.of("WILL NEVER BE DRILLED", "PREDRILLED");
    private static final Set<String> ACTIVE = Set.of("PRODUCING", "INJECTING", "ONLINE/OPERATIONAL", "PRODUCING/INJECTING");
    private static final List<String> LISTS = List.of("formations", "groups", "ages", "lithology", "mechanisms", "concept");

    static Row production(List<Row> years, int currentYear, double threshold) {
        var producing = years.stream().filter(r -> r.num("oe") > 0 && r.num("year") < currentYear).toList();
        if (producing.isEmpty()) return new Row();
        double peak = max(producing, "oe");
        var start = producing.stream().filter(r -> r.num("oe") >= threshold * peak).mapToDouble(r -> r.num("year")).min().orElse(Double.NaN);
        double last = max(producing, "year"), peakYear = producing.stream().filter(r -> r.num("oe") == peak).findFirst().orElseThrow().num("year");
        var row = Row.of("start_year", start, "first_reported_year", min(producing, "year"), "last_year", last);
        for (var p : List.of("oil", "gas", "ngl", "condensate", "oe", "water")) row.put("cum_" + p, sum(producing, p));
        return row.with("peak_oe", peak).with("peak_year", peakYear).with("years_on_production", last - start + 1).with("years_to_peak", peakYear - start + 1);
    }

    static Row wells(List<Row> field) {
        var data = field.stream().filter(w -> !NEVER_DRILLED.contains(w.str("wlbStatus", ""))).toList();
        if (data.isEmpty()) return new Row();
        long producers = 0, injectors = 0, observers = 0, activeP = 0, activeI = 0, subsea = 0, multi = 0;
        for (var w : data) {
            var purpose = w.str("wlbPurpose", "");
            boolean active = ACTIVE.contains(w.str("wlbStatus", ""));
            if (purpose.equals("PRODUCTION")) { producers++; if (active) activeP++; }
            else if (purpose.startsWith("INJECTION")) { injectors++; if (active) activeI++; }
            else if (purpose.equals("OBSERVATION")) observers++;
            if ("YES".equals(w.str("wlbSubSea"))) subsea++;
            if ("YES".equalsIgnoreCase(w.str("wlbMultilateral"))) multi++;
        }
        double n = data.size();
        return Row.of("wells_drilled", n, "producers_drilled", producers, "injectors_drilled", injectors, "observation_wells", observers,
            "producers_active", activeP, "injectors_active", activeI, "subsea_share", subsea / n, "multilateral_share", multi / n,
            "median_td_m", median(data, "wlbTotalDepth"), "median_tvd_m", median(data, "wlbFinalVerticalDepth"),
            "first_well_year", min(data, "wlbCompletionYear"), "last_well_year", max(data, "wlbCompletionYear"),
            "injector_producer_ratio", ratio(injectors, producers));
    }

    /** field → year → production wells completed and not yet plugged. Unreported abandonments keep a well counted. */
    static Map<String, TreeMap<Integer, Integer>> producersByYear(List<Row> wells, int currentYear) {
        var out = new HashMap<String, TreeMap<Integer, Integer>>();
        for (var w : wells) {
            var status = w.str("wlbStatus", "");
            if (!"PRODUCTION".equals(w.str("wlbPurpose")) || NEVER_DRILLED.contains(status) || status.equals("JUNKED")
                || !w.has("wlbCompletionYear") || w.str("wlbField") == null) continue;
            int end = w.has("plugged_year") ? (int) Math.min(w.num("plugged_year"), currentYear) : currentYear;
            for (int y = (int) w.num("wlbCompletionYear"); y <= end; y++) out.computeIfAbsent(w.str("wlbField"), k -> new TreeMap<>()).merge(y, 1, Integer::sum);
        }
        return out;
    }

    static Map<String, Row> master(List<Row> overview, List<Row> reserves, List<Row> inplace, List<Row> yearly, List<Row> wells,
                                   Map<String, Row> facts, Map<String, Row> pt, int currentYear, double threshold) {
        var latestReserves = Sodir.latestPerField(reserves);
        var latestInplace = Sodir.latestPerField(inplace);
        var years = group(yearly, "fldName");
        var fieldWells = group(wells, "wlbField");
        var out = new LinkedHashMap<String, Row>();
        Sodir.latestPerField(overview).forEach((field, base) -> {
            var m = Row.of("hc_type", upper(base.str("fldHcType"), "Unknown"), "area", upper(base.str("fldMainArea"), "Unknown"),
                "status", base.str("fldCurrentActivitySatus"), "operator", base.str("cmpLongName"), "discovery_well", base.str("wlbName"));
            var res = latestReserves.getOrDefault(field, new Row());
            for (var p : List.of("Oil", "Gas", "NGL", "Condensate", "OE")) for (var kind : List.of("Recoverable", "Remaining"))
                m.put(kind.toLowerCase(Locale.ROOT) + "_" + p.toLowerCase(Locale.ROOT), res.num("fld" + kind + p));
            var vol = latestInplace.getOrDefault(field, new Row());
            double oil = vol.num("fldInplaceOil"), free = vol.num("fldInplaceFreeGas"), ass = vol.num("fldInplaceAssGas"), liquid = vol.num("fldInplaceAssLiquid");
            double gas = sumOf(free, ass);
            m.with("inplace_oil", oil).with("inplace_free_gas", free).with("inplace_ass_gas", ass).with("inplace_ass_liquid", liquid)
                .with("inplace_gas", gas).with("inplace_oe", sumOf(oil, gas, liquid));
            m.putAll(production(years.getOrDefault(field, List.of()), currentYear, threshold));
            m.putAll(wells(fieldWells.getOrDefault(field, List.of())));
            var fact = facts.get(field);
            if (fact != null) m.putAll(fact);
            for (var c : LISTS) { m.putIfAbsent(c, List.of()); m.put(c + "_text", String.join(", ", m.list(c))); }
            var p = pt.get(field);
            if (p != null) m.with("pressure_bar", p.get("pressure_bar")).with("temperature_c", p.get("temperature_c"))
                .with("pt_confidence", p.get("confidence")).with("pt_source", p.get("source"));
            m.put("main_concept", m.list("concept").isEmpty() ? null : m.list("concept").getFirst());
            m.put("hpht_label", m.str("hpht_status", "Not stated"));
            m.put("drainage_strategy", m.str("drainage_strategy", "Not stated"));
            if (facts.isEmpty()) m.put("development_type", "Not stated");
            for (var product : List.of("oil", "gas", "oe")) {
                double raw = ratio(m.num("recoverable_" + product), m.num("inplace_" + product));
                m.with("rf_" + product + "_raw", raw).put("rf_" + product, raw <= 1 ? raw : Double.NaN);
            }
            double rec = m.num("recoverable_oe"), drilled = m.num("producers_drilled");
            m.with("produced_share_oe", ratio(m.num("cum_oe"), rec)).with("peak_offtake_pct", 100 * ratio(m.num("peak_oe"), rec))
                .with("reserves_per_producer", ratio(rec, drilled)).with("inplace_per_producer", ratio(m.num("inplace_oe"), drilled))
                .with("cum_water_cut", ratio(m.num("cum_water"), m.num("cum_water") + m.num("cum_oil")));
            out.put(field, m);
        });
        return out;
    }

    private static String upper(String text, String fallback) { return text == null ? fallback : text.toUpperCase(Locale.ROOT); }

    // ------------------------------------------------------------------ filters

    private static boolean in(Row filter, String key, String value) { var wanted = filter.list(key); return wanted.isEmpty() || value != null && wanted.contains(value); }

    private static boolean anyIn(Row filter, String key, Row m) {
        var wanted = filter.list(key);
        return wanted.isEmpty() || m.list(key).stream().anyMatch(v -> wanted.stream().anyMatch(v::equalsIgnoreCase));
    }

    private static boolean range(Row filter, String key, double value, boolean keepMissing) {
        var r = Json.array(filter.get(key));
        if (r.size() != 2) return true;
        if (Double.isNaN(value)) return keepMissing;
        return value >= Row.toNumber(r.get(0)) && value <= Row.toNumber(r.get(1));
    }

    static boolean matches(Row m, Row f) {
        boolean keep = !Boolean.FALSE.equals(f.get("include_missing"));
        double minYears = f.num("min_years"), on = m.num("years_on_production");
        return in(f, "countries", m.str("country")) && in(f, "hc_type", m.str("hc_type")) && in(f, "area", m.str("area")) && in(f, "drainage_strategy", m.str("drainage_strategy"))
            && in(f, "status", m.str("status")) && in(f, "development_type", m.str("development_type")) && in(f, "build", m.str("build")) && in(f, "sub_area", m.str("sub_area"))
            && anyIn(f, "formations", m) && anyIn(f, "groups", m) && anyIn(f, "lithology", m)
            && range(f, "inplace", m.num("inplace_oe"), keep) && range(f, "recoverable", m.num("recoverable_oe"), keep) && range(f, "start", m.num("start_year"), false)
            && (!(minYears > 0) || on >= minYears) && (f.str("hpht") == null || f.str("hpht").equals(m.str("hpht_label")));
    }

    // ------------------------------------------------------------------ profiles

    private static List<Row> producing(List<Row> yearly, Map<String, Row> master, Collection<String> fields, int currentYear) {
        var out = new ArrayList<Row>();
        for (var r : yearly) {
            var field = r.str("fldName");
            if (!fields.contains(field) || !(r.num("oe") > 0) || r.num("year") >= currentYear) continue;
            var m = master.get(field);
            double on = m == null ? Double.NaN : r.num("year") - m.num("start_year") + 1;
            if (on >= 1) out.add(new Row(r).with("years_on", on));
        }
        return out;
    }

    static List<Row> profiles(List<Row> yearly, Map<String, Row> master, String product, String basis, List<Row> wells, int currentYear, Collection<String> fields) {
        var counts = basis.equals("per_well") ? producersByYear(wells, currentYear) : Map.<String, TreeMap<Integer, Integer>>of();
        var out = new ArrayList<Row>();
        for (var r : producing(yearly, master, fields, currentYear)) {
            var field = r.str("fldName");
            double raw = r.num(product);
            double value = switch (basis) {
                case "absolute" -> raw;
                case "per_well" -> ratio(raw, counts.getOrDefault(field, new TreeMap<>()).getOrDefault((int) r.num("year"), 0));
                case "pct_recoverable" -> 100 * ratio(raw, master.get(field).num("recoverable_" + product));
                case "pct_inplace" -> 100 * ratio(raw, master.get(field).num("inplace_" + product));
                default -> throw new IllegalArgumentException("Unknown normalisation.");
            };
            if (!Double.isNaN(value)) out.add(Row.of("fldName", field, "year", r.get("year"), "years_on", r.get("years_on"), "raw", raw, "value", value));
        }
        return out;
    }

    /** P10 / P50 / P90 / mean by year on production where at least three fields report (P90 = low case, exceeded by nine fields in ten; P10 = high case). */
    static List<Row> envelope(List<Row> profiles) {
        var byYear = new TreeMap<Double, List<Double>>();
        for (var p : profiles) byYear.computeIfAbsent(p.num("years_on"), k -> new ArrayList<>()).add(p.num("value"));
        var out = new ArrayList<Row>();
        byYear.forEach((on, list) -> {
            if (list.size() < 3) return;
            var v = list.stream().mapToDouble(Double::doubleValue).toArray();
            out.add(Row.of("years_on", on, "p90", quantile(v, .1), "p50", quantile(v, .5), "p10", quantile(v, .9), "mean", java.util.Arrays.stream(v).average().orElseThrow(), "n", v.length));
        });
        return out;
    }

    /**
     * Yearly estimates of recoverable oil equivalent per field. `since_approval` marks fields that entered the accounts after they began,
     * or were approved the year before, so that their first estimate is close to the one in the plan.
     */
    static List<Row> revisions(List<Row> reserves, java.util.function.ToDoubleFunction<String> approved) {
        double begin = reserves.stream().mapToDouble(r -> r.num("fldVersion")).filter(y -> y > 1900).min().orElse(Double.NaN);
        var out = new ArrayList<Row>();
        group(reserves, "fldName").forEach((field, rows) -> {
            var years = new TreeMap<Integer, Double>();
            for (var r : rows) if (r.num("fldVersion") > 1900 && r.num("fldRecoverableOE") > 0) years.put((int) r.num("fldVersion"), r.num("fldRecoverableOE"));
            if (years.isEmpty()) return;
            double plan = approved.applyAsDouble(field), first = years.firstKey();
            out.add(Row.of("name", field, "pdo_year", plan, "since_approval", first > begin || plan >= begin - 1, "years", List.copyOf(years.keySet()), "oe", List.copyOf(years.values()), "change", years.lastEntry().getValue() / years.firstEntry().getValue() - 1));
        });
        return out;
    }

    static List<Row> ratios(List<Row> yearly, Map<String, Row> master, int currentYear, Collection<String> fields) {
        return map(producing(yearly, master, fields, currentYear), r -> Row.of("fldName", r.str("fldName"), "year", r.get("year"), "years_on", r.get("years_on"),
            "gor", 1000 * ratio(r.num("gas"), r.num("oil")), "water_cut", ratio(r.num("water"), r.num("water") + r.num("oil")),
            "gas_share", ratio(r.num("gas"), r.num("oe")), "cgr", ratio(r.num("condensate"), r.num("gas"))));
    }

    // ------------------------------------------------------------------ imported profile and type curve

    private static final Map<String, List<String>> ALIASES = Map.of(
        "year", List.of("year", "yr", "prfyear", "date", "calendar year"),
        "oil", List.of("oil", "oil_mill_sm3", "oil mill sm3", "oil (million sm3)", "oil_msm3", "prfprdoilnetmillsm3", "oil_mmsm3"),
        "gas", List.of("gas", "gas_bill_sm3", "gas (billion sm3)", "gas_gsm3", "prfprdgasnetbillsm3", "gas_bsm3"),
        "ngl", List.of("ngl", "prfprdnglnetmillsm3"),
        "condensate", List.of("condensate", "cond", "prfprdcondensatenetmillsm3"),
        "water", List.of("water", "produced water", "water_mill_sm3", "prfprdproducedwaterinfieldmillsm3"),
        "oe", List.of("oe", "o.e.", "oil equivalent", "boe", "prfprdoenetmillsm3", "oil_equivalent"),
        "wells", List.of("wells", "producers", "producing wells", "active producers", "n_wells"));

    static List<Row> parseProfile(Upload file) {
        var raw = lowerHeaders(upload(file, false));
        if (raw.isEmpty() || ALIASES.get("year").stream().noneMatch(raw.getFirst()::containsKey)) throw new IllegalArgumentException("The profile needs a 'year' column.");
        var out = new ArrayList<Row>();
        for (var r : raw) {
            var row = new Row();
            ALIASES.forEach((target, names) -> row.put(target, names.stream().filter(r::containsKey).findFirst().map(r::num).orElse(Double.NaN)));
            if (row.has("year")) out.add(row.with("year", (int) row.num("year")));
        }
        if (out.stream().noneMatch(r -> r.has("oe"))) out.forEach(r -> r.put("oe", sumOf(r.num("oil"), r.num("gas"), r.num("ngl"), r.num("condensate"))));
        if (out.stream().noneMatch(r -> r.has("oe") || r.has("oil") || r.has("gas"))) throw new IllegalArgumentException("The profile needs at least one of the oil, gas or oil-equivalent columns.");
        out.sort(java.util.Comparator.comparingDouble(r -> r.num("year")));
        return out;
    }

    static List<Row> normaliseProfile(List<Row> profile, String product, String basis, double recoverable, double inplace) {
        var data = profile.stream().filter(r -> r.num("oe") > 0).toList();
        double first = min(data, "year");
        return data.stream().map(r -> {
            double raw = r.num(product);
            return Row.of("year", r.get("year"), "years_on", r.num("year") - first + 1, "value", switch (basis) {
                case "per_well" -> ratio(raw, r.num("wells"));
                case "pct_recoverable" -> 100 * ratio(raw, recoverable);
                case "pct_inplace" -> 100 * ratio(raw, inplace);
                default -> raw;
            });
        }).filter(r -> r.has("value")).toList();
    }

    /** Average profile scaled to a volume; rescaling makes the cumulative equal that volume. */
    static List<Row> typeCurve(List<Row> envelope, double volume, int startYear, String statistic, boolean rescale) {
        if (envelope.isEmpty() || !(volume > 0)) return List.of();
        if (!Set.of("p10", "p50", "p90", "mean").contains(statistic)) throw new IllegalArgumentException("Unknown statistic.");
        double total = sum(envelope, statistic), factor = rescale && total > 0 ? 100 / total : 1, cumulative = 0;
        var out = new ArrayList<Row>();
        for (var e : envelope) {
            double pct = e.num(statistic) * factor, value = pct / 100 * volume;
            cumulative += value;
            out.add(Row.of("year", startYear + e.num("years_on") - 1, "years_on", e.get("years_on"), "pct", pct, "value", value, "cumulative", cumulative));
        }
        return out;
    }

    static List<Row> coverage(Map<String, Row> master, List<String> columns) {
        return columns.stream().map(c -> {
            long n = master.values().stream().filter(m -> m.get(c) instanceof List<?> l ? !l.isEmpty() : m.has(c)).count();
            return Row.of("attribute", c, "fields_with_value", n, "share", master.isEmpty() ? 0.0 : (double) n / master.size());
        }).toList();
    }

    static String insight(Collection<Row> peers, List<Row> envelope, String basis, String unit) {
        if (peers.isEmpty()) return "No fields match these filters.";
        var parts = new ArrayList<String>();
        parts.add(peers.size() + " peer fields");
        Row peak = null;
        for (var e : envelope) if (peak == null || e.num("p50") > peak.num("p50")) peak = e;
        if (peak != null) parts.add(String.format(Locale.UK, "median peak of %,.2f %s per year in year %d (P90 %,.2f to P10 %,.2f)", peak.num("p50"),
            switch (basis) { case "pct_recoverable" -> "% of recoverable"; case "pct_inplace" -> "% of in place"; case "per_well" -> unit + " per well"; default -> unit; },
            (int) peak.num("years_on"), peak.num("p90"), peak.num("p10")));
        var rows = List.copyOf(peers);
        if (rows.stream().filter(r -> r.has("rf_oil")).count() >= 3) parts.add(String.format(Locale.UK, "median oil recovery factor %.0f%%", 100 * median(rows, "rf_oil")));
        if (rows.stream().filter(r -> r.has("injector_producer_ratio")).count() >= 3) parts.add(String.format(Locale.UK, "median %.2f injectors per producer", median(rows, "injector_producer_ratio")));
        return String.join("; ", parts) + ".";
    }
}
