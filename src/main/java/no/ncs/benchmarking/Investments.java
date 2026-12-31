package no.ncs.benchmarking;

import static no.ncs.benchmarking.Tables.*;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

/** Field investment intensity (nominal SODIR million NOK). Not OPEX and not individual well cost. */
final class Investments {
    private Investments() {}

    static final double BOE = 6.28981;

    static List<Row> prepare(List<Row> raw, int currentYear) {
        var seen = new HashSet<String>();
        var out = new ArrayList<Row>();
        for (var r : raw) {
            var field = r.str("prfInformationCarrier");
            double year = r.num("prfYear"), amount = r.num("prfInvestmentsMillNOK");
            if (field == null || !(year > 0) || year != Math.rint(year) || !Double.isFinite(amount))
                throw new IllegalArgumentException("The investment table contains missing or invalid fields, years or amounts.");
            if (!seen.add(field + "|" + (int) year)) throw new IllegalArgumentException("The investment table contains duplicate field-year rows.");
            if (year < currentYear) out.add(Row.of("fldName", field, "year", (int) year, "nominal_mnok", amount));
        }
        out.sort(java.util.Comparator.<Row, String>comparing(r -> r.str("fldName")).thenComparingDouble(r -> r.num("year")));
        return out;
    }

    static TreeMap<Integer, Double> priceIndex(Upload file) {
        var out = new TreeMap<Integer, Double>();
        for (var r : lowerHeaders(upload(file, false))) {
            double year = r.num("year"), index = r.num("index");
            if (!(year > 0) || year != Math.rint(year) || !(index > 0) || !Double.isFinite(index) || out.put((int) year, index) != null)
                throw new IllegalArgumentException("The inflation file needs year,index columns with finite, positive, unique values for whole years.");
        }
        if (out.isEmpty()) throw new IllegalArgumentException("The inflation file is empty.");
        return out;
    }

    static final int CPI_LAST = 2025;
    private static final TreeMap<Integer, Double> CPI = priceIndex(new Upload("consumer_prices.csv", Web.resource("/data/consumer_prices.csv").getBytes(java.nio.charset.StandardCharsets.UTF_8)));

    /**
     * Price levels for every year from 1960 to 2100. "cpi" follows Statistics Norway's consumer prices and grows at `later` % after its last full year;
     * "rate" grows at `later` % throughout. `extra` % a year comes on top, for costs that rise faster or slower than that.
     */
    static TreeMap<Integer, Double> prices(String mode, double later, double extra) {
        if (!(later >= -20 && later <= 50) || !(extra >= -20 && extra <= 50)) throw new IllegalArgumentException("Yearly price growth must be between -20% and 50%.");
        var out = new TreeMap<Integer, Double>();
        for (int y = 1960; y <= 2100; y++) {
            double base = switch (mode) {
                case "cpi" -> y <= CPI_LAST ? CPI.get(y) : CPI.get(CPI_LAST) * Math.pow(1 + later / 100, y - CPI_LAST);
                case "rate" -> Math.pow(1 + later / 100, y - CPI_LAST);
                default -> throw new IllegalArgumentException("Unknown price adjustment.");
            };
            out.put(y, base * Math.pow(1 + extra / 100, y - CPI_LAST));
        }
        return out;
    }

    static List<Row> adjust(List<Row> data, double nokPerUnit, Map<Integer, Double> index, int baseYear) {
        if (!(nokPerUnit > 0) || !Double.isFinite(nokPerUnit)) throw new IllegalArgumentException("The FX rate must be a positive number of NOK per currency unit.");
        if (index != null) {
            if (!index.containsKey(baseYear)) throw new IllegalArgumentException("The inflation index is missing the reference year " + baseYear + ".");
            var missing = data.stream().map(r -> (int) r.num("year")).filter(y -> !index.containsKey(y)).distinct().sorted().map(String::valueOf).collect(Collectors.joining(", "));
            if (!missing.isEmpty()) throw new IllegalArgumentException("The inflation index is missing investment years: " + missing + ".");
        }
        return map(data, r -> {
            double factor = index == null ? 1 : index.get(baseYear) / index.get((int) r.num("year"));
            return new Row(r).with("inflation_factor", factor).with("nok_per_currency_unit", nokPerUnit).with("investment_million", r.num("nominal_mnok") * factor / nokPerUnit);
        });
    }

    record Result(Map<String, Row> summary, List<Row> annual) {}

    static Result benchmark(List<Row> adjusted, Map<String, Row> master, List<Row> yearly, List<Row> wells, int cutoff) {
        var costs = group(adjusted.stream().filter(r -> r.num("year") <= cutoff).toList(), "fldName");
        var production = group(yearly.stream().filter(r -> r.num("year") <= cutoff).toList(), "fldName");
        var completed = group(wells.stream().filter(w -> !Benchmark.NEVER_DRILLED.contains(w.str("wlbStatus", "")) && w.num("wlbCompletionYear") <= cutoff).toList(), "wlbField");
        var annual = new ArrayList<Row>();
        var summary = new LinkedHashMap<String, Row>();
        master.forEach((field, m) -> {
            var rows = costs.getOrDefault(field, List.of());
            var volumes = production.getOrDefault(field, List.of());
            double running = 0;
            for (var r : rows) {
                running += r.num("investment_million");
                double oe = volumes.stream().filter(v -> v.num("year") == r.num("year")).mapToDouble(v -> v.num("oe")).findFirst().orElse(Double.NaN);
                annual.add(new Row(r).with("cumulative_million", running).with("oe", oe).with("per_annual_boe", ratio(r.num("investment_million"), oe * BOE)));
            }
            double total = sum(rows, "investment_million"), first = min(rows, "year"), last = max(rows, "year"), n = rows.isEmpty() ? Double.NaN : rows.size();
            var drilled = completed.get(field);
            double all = drilled == null ? Double.NaN : drilled.size();
            long p = drilled == null ? 0 : drilled.stream().filter(w -> "PRODUCTION".equals(w.str("wlbPurpose"))).count();
            double produced = sum(volumes, "oe");
            summary.put(field, Row.of("investment_million", total, "investment_first_year", first, "investment_last_year", last, "investment_years", n,
                "missing_investment_years", last - first + 1 - n, "produced_oe_through_cutoff", produced, "recoverable_oe_latest", m.num("recoverable_oe"),
                "development_wells_through_cutoff", all, "producers_through_cutoff", p == 0 ? Double.NaN : (double) p,
                "per_recoverable_boe", ratio(total, m.num("recoverable_oe") * BOE), "per_produced_boe", ratio(total, produced * BOE),
                "per_development_well_million", ratio(total, all), "per_producer_million", ratio(total, p), "cutoff_year", cutoff));
        });
        return new Result(summary, annual);
    }
}
