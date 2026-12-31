package no.ncs.benchmarking;

import static no.ncs.benchmarking.Investments.BOE;
import static no.ncs.benchmarking.Tables.*;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

/** Field screening scenario with a restatement of the current Norwegian tax regime. Not actual profit or a tax return. */
final class Economics {
    private Economics() {}

    static final List<String> PRODUCTS = List.of("oil", "gas", "condensate", "ngl");
    private static final String HISTORY = "Historical volumes / scenario prices", FORECAST = "Forecast scenario", TAIL = "Tax settlement only";

    record Prices(double oil, double gas, double condensate, double ngl, double fx, double variableOpex, double fixedOpex, double discount, double openingLoss) {
        Prices {
            for (double v : new double[] {oil, gas, condensate, ngl, fx, variableOpex, fixedOpex, discount, openingLoss})
                if (!Double.isFinite(v) || v < 0) throw new IllegalArgumentException("Economic assumptions must be filled in and non-negative.");
            if (fx <= 0 || discount > 1) throw new IllegalArgumentException("NOK per USD must be positive and the discount rate between 0 and 100%.");
        }
    }

    record Fit(List<Row> forecast, List<Row> diagnostics, String phase) {}
    record Result(List<Row> years, Row summary) {}
    private record Root(Double value, String status) {}

    private static double oe(Row r) { return r.num("oil") + r.num("gas") + r.num("condensate") + 1.9 * r.num("ngl"); }

    static List<Row> validate(List<Row> raw) {
        if (raw.isEmpty() || !raw.getFirst().containsKey("year")) throw new IllegalArgumentException("A non-empty annual profile with year is required.");
        if (PRODUCTS.stream().noneMatch(raw.getFirst()::containsKey)) throw new IllegalArgumentException("Economics needs oil, gas, condensate or ngl volumes, not only oil equivalent.");
        var out = new ArrayList<Row>();
        for (var r : raw) {
            double year = r.num("year");
            if (!(year >= 1900 && year <= 2200) || year != Math.rint(year)) throw new IllegalArgumentException("Profile years must be whole calendar years between 1900 and 2200.");
            var row = new Row(r).with("year", (int) year);
            for (var p : PRODUCTS) {
                double v = r.containsKey(p) ? r.num(p) : 0;
                if (!(v >= 0) || Double.isInfinite(v)) throw new IllegalArgumentException(p + " volumes must be finite, non-negative and not blank.");
                row.put(p, v);
            }
            out.add(row.with("oe", oe(row)));
        }
        out.sort(Comparator.comparingDouble(r -> r.num("year")));
        for (int i = 1; i < out.size(); i++) {
            double step = out.get(i).num("year") - out.get(i - 1).num("year");
            if (step == 0) throw new IllegalArgumentException("The profile contains duplicate years.");
            if (step != 1) throw new IllegalArgumentException("Profile years must be consecutive; missing years cannot be assumed zero.");
        }
        return out;
    }

    /** Exponential fit of the main phase over up to five recent years; other products follow fixed window-total ratios. */
    static Fit fit(List<Row> production, int cutoff, int years, String phase) {
        var history = validate(production.stream().filter(r -> r.num("year") <= cutoff).toList());
        if (history.getLast().num("year") != cutoff) throw new IllegalArgumentException("Production must extend through the cutoff for decline fitting.");
        if (years < 1 || years > 100) throw new IllegalArgumentException("The forecast horizon must be 1-100 whole years.");
        if (phase != null && !PRODUCTS.contains(phase)) throw new IllegalArgumentException("Main phase must be oil, gas, condensate or ngl.");
        var window = history.stream().filter(r -> r.num("year") >= cutoff - 4).toList();
        if (phase == null) {
            double best = -1;
            for (var p : PRODUCTS) { double v = sum(window, p) * (p.equals("ngl") ? 1.9 : 1); if (v > best) { best = v; phase = p; } }
        }
        var main = phase;
        if (window.size() < 3 || window.stream().anyMatch(r -> r.num(main) <= 0))
            throw new IllegalArgumentException(main + ": main-phase fitting needs at least three positive consecutive annual observations within the last five years. Choose another main phase or import a prognosis.");
        int n = window.size();
        double mx = 0, my = 0, sxy = 0, sxx = 0, syy = 0, residual = 0;
        for (var r : window) { mx += (r.num("year") - cutoff) / n; my += Math.log(r.num(main)) / n; }
        for (var r : window) {
            double x = r.num("year") - cutoff - mx, y = Math.log(r.num(main)) - my;
            sxy += x * y; sxx += x * x; syy += y * y;
        }
        double slope = sxy / sxx, intercept = my - slope * mx;
        if (slope > 1e-10) throw new IllegalArgumentException(main + ": main-phase history is rising, not declining. Choose another main phase or import a prognosis.");
        slope = Math.min(slope, 0);
        for (var r : window) residual += Math.pow(Math.log(r.num(main)) - intercept - slope * (r.num("year") - cutoff), 2);
        double total = sum(window, main);
        var ratios = new LinkedHashMap<String, Double>();
        for (var p : PRODUCTS) ratios.put(p, sum(window, p) / total);
        var forecast = new ArrayList<Row>();
        for (int k = 1; k <= years; k++) {
            var row = Row.of("year", cutoff + k);
            for (var p : PRODUCTS) row.put(p, Math.exp(intercept + slope * k) * ratios.get(p));
            forecast.add(row);
        }
        var diagnostics = new ArrayList<Row>();
        for (var p : PRODUCTS) diagnostics.add(Row.of("product", p, "main_phase", main, "first_year", window.getFirst().get("year"), "last_year", cutoff,
            "observations", n, "ratio_to_main", ratios.get(p), "ratio_units", (p.equals("gas") ? "GSm3" : "MSm3") + "/" + (main.equals("gas") ? "GSm3" : "MSm3"),
            "effective_decline_pct", ratios.get(p) > 0 ? 100 * (1 - Math.exp(slope)) : null, "r_squared", p.equals(main) && syy > 1e-20 ? 1 - residual / syy : null,
            "fitted_cutoff_volume", Math.exp(intercept) * ratios.get(p), "status", p.equals(main) ? "Fitted main phase" : "Derived: constant window-total ratio"));
        return new Fit(validate(forecast), diagnostics, main);
    }

    /** Mean of reported investment over the five years to the cutoff, with the missing years listed. */
    static Row recentInvestment(List<Row> investments, int cutoff) {
        var window = investments.stream().filter(r -> r.num("year") >= cutoff - 4 && r.num("year") <= cutoff).toList();
        if (window.isEmpty()) throw new IllegalArgumentException("No investment observations in the last five calendar years.");
        var known = window.stream().map(r -> (int) r.num("year")).toList();
        return Row.of("mean_mnok", sum(window, "nominal_mnok") / window.size(), "observations", window,
            "missing", IntStream.rangeClosed(cutoff - 4, cutoff).boxed().filter(y -> !known.contains(y)).toList());
    }

    static List<Row> history(List<Row> production, List<Row> investments, int cutoff) {
        var volumes = validate(production.stream().filter(r -> r.num("year") <= cutoff).toList());
        var costs = investments.stream().filter(r -> r.num("year") <= cutoff).collect(Collectors.toMap(r -> (int) r.num("year"), r -> r.num("nominal_mnok")));
        if (costs.isEmpty()) throw new IllegalArgumentException("No historical investment is available; payback cannot be established.");
        int start = (int) volumes.getFirst().num("year"), first = Math.min(costs.keySet().stream().min(Integer::compare).orElseThrow(), start);
        var missing = IntStream.rangeClosed(first, cutoff).filter(y -> !costs.containsKey(y)).mapToObj(String::valueOf).collect(Collectors.joining(", "));
        if (!missing.isEmpty()) throw new IllegalArgumentException("Investment years are missing: " + missing + ". A complete cost history is needed before calculating payback.");
        if (volumes.getLast().num("year") != cutoff) throw new IllegalArgumentException("Production does not extend through the historical cutoff.");
        var out = new ArrayList<Row>();
        for (int y = first; y <= cutoff; y++) {
            var row = Row.of("year", y);
            for (var p : PRODUCTS) row.put(p, y < start ? 0.0 : volumes.get(y - start).num(p));
            out.add(row.with("oe", oe(row)).with("investment_mnok", costs.get(y)));
        }
        return out;
    }

    static List<Row> prognosis(Upload file) {
        var rows = validate(lowerHeaders(upload(file, false)));
        for (var r : rows) if (r.containsKey("investment_mnok")) {
            double v = r.num("investment_mnok");
            if (!Double.isFinite(v)) throw new IllegalArgumentException("investment_mnok must contain a value for every forecast year.");
            r.put("investment_mnok", v);
        }
        return rows;
    }

    // ------------------------------------------------------------------ evaluation

    private static void revenue(Row r, Prices a) {
        r.put("revenue_mnok", ((r.num("oil") * a.oil + r.num("condensate") * a.condensate + r.num("ngl") * a.ngl) * BOE + r.num("gas") * 1000 * a.gas) * a.fx);
        r.put("opex_mnok", r.num("oe") * BOE * a.variableOpex * a.fx + (r.num("oe") > 0 ? a.fixedOpex : 0));
        r.put("operating_margin_mnok", r.num("revenue_mnok") - r.num("opex_mnok"));
        r.put("free_cash_flow_mnok", r.num("operating_margin_mnok") - r.num("investment_mnok"));
    }

    static List<Row> tax(List<Row> operating, double openingLoss) {
        var data = new ArrayList<Row>(map(operating, Row::new));
        int last = (int) data.getLast().num("year");
        for (int k = 1; k <= 6; k++) {                       // closes the last depreciation cohort and its refund
            var row = Row.of("year", last + k);
            for (var c : List.of("oil", "gas", "condensate", "ngl", "oe", "investment_mnok", "revenue_mnok", "opex_mnok", "operating_margin_mnok", "free_cash_flow_mnok")) row.put(c, 0.0);
            data.add(row.with("basis", TAIL));
        }
        double loss = openingLoss, negative = 0.22 * loss, refund = 0;
        for (int i = 0; i < data.size(); i++) {
            var r = data.get(i);
            double depreciation = 0;
            for (int k = Math.max(0, i - 5); k <= i; k++) depreciation += data.get(k).num("investment_mnok") / 6;
            double margin = r.num("operating_margin_mnok"), base = margin - depreciation, taxable = Math.max(0, base - loss);
            loss = Math.max(0, loss - base);
            double ordinary = 0.22 * taxable, gross = 0.22 * base, calculated = Math.max(0, gross - negative);
            negative = Math.max(0, negative - gross);
            double special = margin - r.num("investment_mnok") - calculated, assessed = 0.718 * special, paid = Math.max(0, assessed);
            double cash = ordinary + paid - refund;
            r.with("ordinary_depreciation_mnok", depreciation).with("ordinary_tax_base_mnok", base).with("ordinary_taxable_after_losses_mnok", taxable)
                .with("ordinary_tax_mnok", ordinary).with("ordinary_loss_closing_mnok", loss).with("calculated_ordinary_tax_mnok", calculated)
                .with("calculated_negative_tax_closing_mnok", negative).with("special_tax_base_mnok", special).with("special_tax_assessed_mnok", assessed)
                .with("special_tax_paid_mnok", paid).with("special_refund_received_mnok", refund).with("tax_cash_mnok", cash)
                .with("after_tax_cash_flow_mnok", r.num("free_cash_flow_mnok") - cash);
            if (!Double.isFinite(r.num("after_tax_cash_flow_mnok"))) throw new IllegalArgumentException("Results exceed the supported numeric range.");
            refund = Math.max(0, -assessed);
        }
        return data;
    }

    private static double npv(List<Row> rows, String column, double rate, double origin) {
        return rows.stream().mapToDouble(r -> r.num(column) / Math.pow(1 + rate, r.num("year") - origin)).sum();
    }

    static Root irr(double[] cash) {
        var signs = java.util.Arrays.stream(cash).filter(v -> v != 0).map(Math::signum).toArray();
        long changes = IntStream.range(1, signs.length).filter(i -> signs[i] != signs[i - 1]).count();
        if (changes == 0) return new Root(null, "No positive/negative cash-flow pair");
        if (changes > 1) return new Root(null, "Non-conventional cash flow: a unique IRR is not assured");
        double lo = -0.9999, hi = 1000, left = irrSign(cash, lo);
        if (left * irrSign(cash, hi) > 0) return new Root(null, "No IRR within -99.99% to 100,000%");
        for (int i = 0; i < 120; i++) { double mid = (lo + hi) / 2; if (irrSign(cash, mid) * left > 0) lo = mid; else hi = mid; }
        return new Root((lo + hi) / 2, "Unique conventional IRR");
    }

    private static double irrSign(double[] cash, double rate) {
        double log = Math.log1p(rate), shift = Math.max(0, -(cash.length - 1) * log), total = 0;
        for (int t = 0; t < cash.length; t++) total += cash[t] * Math.exp(-t * log - shift);
        return total;
    }

    private static List<Row> after(List<Row> rows, Integer cutoff) { return cutoff == null ? rows : rows.stream().filter(r -> r.num("year") > cutoff).toList(); }

    private static Root breakEven(List<Row> operating, Prices a, Integer cutoff) {
        double origin = cutoff == null ? operating.getFirst().num("year") - 1 : cutoff;
        if (!(sum(after(operating, cutoff), "oil") > 0)) return new Root(null, "No oil in this valuation period; oil-price break-even is undefined");
        java.util.function.DoubleUnaryOperator objective = price -> {
            var scenario = map(operating, r -> {
                if (cutoff != null && r.num("year") <= cutoff) return r;
                double change = r.num("oil") * BOE * a.fx * (price - a.oil);
                var row = new Row(r);
                for (var c : List.of("revenue_mnok", "operating_margin_mnok", "free_cash_flow_mnok")) row.put(c, r.num(c) + change);
                return row;
            });
            return npv(after(tax(scenario, a.openingLoss), cutoff), "after_tax_cash_flow_mnok", a.discount, origin);
        };
        if (objective.applyAsDouble(0) >= 0) return new Root(null, "Already non-negative NPV at zero oil price; no positive break-even required");
        if (objective.applyAsDouble(10_000) < 0) return new Root(null, "No break-even found between 0 and 10,000 USD/bbl");
        double lo = 0, hi = 10_000;
        for (int i = 0; i < 60; i++) { double mid = (lo + hi) / 2; if (objective.applyAsDouble(mid) < 0) lo = mid; else hi = mid; }
        return new Root((lo + hi) / 2, "After-tax NPV zero; other product prices fixed");
    }

    private static Integer payback(List<Row> rows, String column) {
        boolean funded = false;
        for (var r : rows) { if (funded && r.num(column) >= 0) return (int) r.num("year"); funded |= r.num(column) < 0; }
        return null;
    }

    static Result evaluate(List<Row> history, List<Row> forecast, Prices a) {
        int cutoff = (int) history.getLast().num("year");
        if (!forecast.isEmpty() && forecast.getFirst().num("year") != cutoff + 1) throw new IllegalArgumentException("The prognosis must start the year immediately after the historical cutoff.");
        var operating = new ArrayList<Row>();
        history.forEach(r -> operating.add(new Row(r).with("basis", HISTORY)));
        forecast.forEach(r -> operating.add(new Row(r).with("basis", FORECAST)));
        for (var r : operating) {
            if (!Double.isFinite(r.num("investment_mnok"))) throw new IllegalArgumentException("Investment is required for every historical and forecast year.");
            revenue(r, a);
            if (!Double.isFinite(r.num("free_cash_flow_mnok"))) throw new IllegalArgumentException("Results exceed the supported numeric range.");
        }
        double first = operating.getFirst().num("year"), c = 0, d = 0, at = 0, dat = 0;
        var data = tax(operating, a.openingLoss);
        for (var r : data) {
            double factor = Math.pow(1 + a.discount, r.num("year") - first + 1), cash = r.num("free_cash_flow_mnok"), net = r.num("after_tax_cash_flow_mnok");
            r.with("cumulative_cash_flow_mnok", c += cash).with("discounted_cash_flow_mnok", cash / factor).with("cumulative_discounted_mnok", d += cash / factor)
                .with("discounted_after_tax_mnok", net / factor).with("cumulative_after_tax_mnok", at += net).with("cumulative_discounted_after_tax_mnok", dat += net / factor);
        }
        var modelled = data.subList(0, operating.size());
        Integer limit = modelled.stream().filter(r -> FORECAST.equals(r.str("basis")) && (r.num("operating_margin_mnok") <= 0 || r.num("oe") == 0)).map(r -> (int) r.num("year")).findFirst().orElse(null);
        var summary = Row.of("first_year", (int) first, "last_year", (int) operating.getLast().num("year"), "cutoff", cutoff,
            "payback_year", payback(modelled, "cumulative_cash_flow_mnok"), "discounted_payback_year", payback(modelled, "cumulative_discounted_mnok"),
            "economic_limit_year", limit, "cessation_year", limit == null ? null : limit - 1, "npv_mnok", d);
        for (var forward : new boolean[] {false, true}) {
            Integer from = forward ? cutoff : null;
            var part = after(data, from);
            double origin = forward ? cutoff : first - 1;
            var irr = irr(column(part, "after_tax_cash_flow_mnok"));
            var be = breakEven(operating, a, from);
            summary.put(forward ? "forward_valuation" : "full_valuation", Row.of("npv_mnok", npv(part, "free_cash_flow_mnok", a.discount, origin),
                "after_tax_npv_mnok", npv(part, "after_tax_cash_flow_mnok", a.discount, origin), "irr", irr.value(), "irr_status", irr.status(),
                "break_even_oil_usd_bbl", be.value(), "break_even_status", be.status()));
        }
        return new Result(data, summary);
    }
}
