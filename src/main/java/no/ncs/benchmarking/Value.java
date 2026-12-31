package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Rough cost, after-tax value and breakeven of one tieback. Real money of the base year; tax is worked out in nominal money.
 * One simple case with a sampled range around it, for ranking hosts and discoveries, not for a decision.
 */
final class Value {
    private Value() {}

    static final double BBL = 6.2898;
    private static final int YEARS = 45;
    private static final double[] PHASING = {.1, .35, .4, .15};

    /** Everything a reader may change: key, label, default, lowest, highest, how it is known, and why. */
    static final List<Row> DECK = List.of(
        ask("oil", "Oil price, USD per bbl", 70, 1, 500, "Assumed", "Constant in real money. Also used for condensate and NGL, which flatters NGL."),
        ask("gas", "Gas price, NOK per Sm³", 3, 0, 50, "Assumed", "Constant in real money."),
        ask("fx", "NOK per USD", 10, 1, 50, "Assumed", "Constant."),
        ask("discount", "Real discount rate, %", 8, 0, 50, "Assumed", "Everything is valued in the current year."),
        ask("well_cost", "Cost per well, million NOK", 1000, 0, 20000, "Fitted", "Chosen with the three below so that the model lands near published projects."),
        ask("template_cost", "Template and manifold, million NOK per four wells", 900, 0, 20000, "Fitted", "One template for every four wells or part of four."),
        ask("host_cost", "Changes on the host, million NOK", 1400, 0, 50000, "Fitted", "Aker Solutions put the Berling work on Åsgard B at 500 to 1,500 million NOK. The real number depends on the host."),
        ask("km_cost", "Flowline and umbilical, million NOK per km", 120, 0, 5000, "Fitted", "Straight-line distance. Routes are longer, and heated pipe costs more."),
        ask("per_well_oil", "Recoverable per well, oil, million Sm³ o.e.", 2, .05, 50, "Fitted", "Bestla, Verdande, Fram Sør and Isflak average 1.9, water injectors included."),
        ask("per_well_gas", "Recoverable per well, gas, million Sm³ o.e.", 3.5, .05, 100, "Fitted", "Irpa, Berling and Eirin average 3.9, but Irpa alone gives 6.6 and the other two 2.3."),
        ask("offtake", "Plateau, % of recoverable a year", 22, 1, 60, "Assumed", "Eirin's plan gives about 22% of its gas at peak and Bestla's about 38%."),
        ask("decline", "Decline after plateau, % a year", 25, 1, 90, "Assumed", "Continuous rate on what remains."),
        ask("lead", "Years to first production", 4, 3, 15, "Assumed", "Spending falls in the start year and the three years before."),
        ask("fixed", "Fixed operating cost, million NOK a year", 150, 0, 10000, "Assumed", "Subsea operation and the share of the host that does not follow volume."),
        ask("tariff", "Processing and transport, NOK per boe", 45, 0, 1000, "Assumed", "Set by agreement with the host. Not public."),
        ask("co2", "Emissions, kg CO₂ per boe", 5, 0, 100, "Assumed", "Eirin is planned at 3 and Fram Sør at 0.5, both on hosts with power from shore."),
        ask("abex", "Removal, % of investment", 15, 0, 100, "Assumed", "Paid the year after production stops."),
        ask("inflation", "Inflation, %", 2, 0, 20, "Assumed", "Matters only for tax depreciation, which is fixed in nominal money."),
        ask("volume_low", "Low volume (P90), % of the estimate", 40, 5, 100, "Fitted", "One time in ten the volume is smaller. Five years after approval, one Norwegian field in ten stood at 36% or less of its first estimate (Benchmark, Estimate history)."),
        ask("volume_high", "High volume (P10), % of the estimate", 150, 100, 500, "Assumed", "One time in ten the volume is larger. The wells stay the same."),
        ask("capex_low", "Low investment, % of the estimate", 80, 20, 100, "Assumed", "One time in ten it costs less."),
        ask("capex_high", "High investment, % of the estimate", 140, 100, 500, "Assumed", "One time in ten it costs more. The published projects differ from the cost rule by up to about this much."),
        ask("price_low", "Low prices, % of the assumed", 70, 5, 100, "Assumed", "One time in ten prices are lower through the whole life. Oil and gas move together."),
        ask("price_high", "High prices, % of the assumed", 140, 100, 500, "Assumed", "One time in ten prices are higher through the whole life."),
        ask("cost_growth", "Cost growth, % a year", 3, -10, 30, "Assumed", "Brings the published projects from their price year to today, to compare them with the cost rule. It does not change the value."),
        ask("volume_scale", "Resources, % of SODIR's estimate", 100, 10, 300, "Scale", "Scales every discovery's volume up or down. The number of wells follows.").with("scale", true),
        ask("capex_scale", "Investment, % of the cost rule", 100, 10, 300, "Scale", "Scales wells, templates, lines and host changes alike.").with("scale", true),
        ask("opex_scale", "Operating cost, %", 100, 10, 300, "Scale", "Scales the fixed operating cost and the tariff.").with("scale", true));

    /** A discovery with its volumes scaled as the reader wants. SODIR's own figure stays in `oe_source`. */
    static Row scaled(Row discovery, Row deck) {
        double m = deck.num("volume_scale") / 100;
        if (m == 1 || !(discovery.num("oe") > 0)) return discovery;
        var out = new Row(discovery).with("oe_source", discovery.num("oe"));
        for (var k : List.of("oe", "oil", "gas", "ngl", "condensate")) if (discovery.has(k)) out.put(k, discovery.num(k) * m);
        return out;
    }

    /** Published plans, to show how near the cost rule comes: wells, km, billion NOK, price year, million boe. */
    static final List<Row> PUBLISHED = List.of(
        plan("Bestla", "Brage", 2, 13, 6.3, 2024, 24, "liquids", "https://www.offshore-energy.biz/?p=717967"),
        plan("Eirin", "Gina Krog", 2, 10, 4.5, 2026, 27.6, "gas", "https://www.equinor.com/news/20260505-eirin-field-production"),
        plan("Verdande", "Norne", 3, 10, 6, 2025, 36, "liquids", "https://www.equinor.com/news/20251204-rapid-development-extends-lifetime-norne"),
        plan("Berling", "Åsgard B", 3, 24, 9.1, 2022, 45, "gas", "https://ogj.com/exploration-development/article/14287496/omv-submits-subsea-tieback-plan-for-berling"),
        plan("Irpa", "Aasta Hansteen", 3, 80, 14.8, 2022, 124, "gas", "https://equinor.com/news/20221122-irpa-more-gas-to-europe-extended-life-aasta-hansteen"),
        plan("Fram Sør", "Troll C", 12, 20, 21, 2025, 116, "liquids", "https://www.ogj.com/exploration-development/article/55299641/equinor-submits-pdo-for-fram-sr-project-offshore-norway"),
        plan("Halten Øst", "Åsgard B", 10, 35, 9, 2022, 100, "gas", "https://jpt.spe.org/equinors-halten-east-project-delivers-first-gas"));

    private static Row ask(String key, String label, double value, double min, double max, String basis, String why) {
        return Row.of("key", key, "label", label, "value", value, "min", min, "max", max, "basis", basis, "why", why);
    }

    private static Row plan(String name, String host, int wells, double km, double bn, int year, double mboe, String system, String source) {
        return Row.of("name", name, "host", host, "wells", wells, "km", km, "published_bn", bn, "price_year", year, "mboe", mboe, "system", system, "source", source);
    }

    private static String plain(double v) { return v == Math.rint(v) ? String.valueOf((long) v) : String.valueOf(v); }

    /** The defaults with the reader's changes on top. */
    static Row deck(Object changes) {
        var out = new Row();
        for (var a : DECK) out.put(a.str("key"), a.get("value"));
        out.put("standalone", false);
        if (changes instanceof Map<?, ?> given) {
            var g = new Row();
            given.forEach((k, v) -> g.put(String.valueOf(k), v));
            for (var a : DECK) if (g.has(a.str("key"))) {
                double v = g.num(a.str("key"));
                if (!(v >= a.num("min") && v <= a.num("max"))) throw new IllegalArgumentException(a.str("label") + " must be between " + plain(a.num("min")) + " and " + plain(a.num("max")) + ".");
                out.put(a.str("key"), v);
            }
            out.put("standalone", Boolean.TRUE.equals(g.get("standalone")));
        }
        return out;
    }

    // ------------------------------------------------------------------ cost

    static Row cost(int wells, double km, Row deck) {
        double m = deck.num("capex_scale") / 100, drill = m * wells * deck.num("well_cost"), subsea = m * Math.ceil(wells / 4.0) * deck.num("template_cost"), pipe = m * km * deck.num("km_cost"), host = m * deck.num("host_cost");
        return Row.of("wells", wells, "drilling", drill, "templates", subsea, "flowline", pipe, "host_changes", host, "capex", drill + subsea + pipe + host);
    }

    static List<Row> published(Row deck, int year) {
        var rule = new Row(deck).with("capex_scale", 100.0);
        return PUBLISHED.stream().map(p -> {
            double now = p.num("published_bn") * Math.pow(1 + deck.num("cost_growth") / 100, Math.max(0, year - p.num("price_year"))), model = cost((int) p.num("wells"), p.num("km"), rule).num("capex") / 1000;
            return new Row(p).with("today_bn", now).with("model_bn", model).with("difference", model / now - 1);
        }).toList();
    }

    // ------------------------------------------------------------------ value

    /** Room on the host in million Sm³ o.e. a year: what is free today, plus what the host's own decline frees each year. */
    record Room(double today, double busy, double life, double waited) {
        static Room fixed(double v) { return new Room(v, 0, 1, 0); }
        double at(int t) { return busy > 0 && life > 0 ? today + busy * (1 - Math.exp(-(waited + t) / life)) : today; }
    }

    /** One case in plain numbers. Oil in million Sm³, gas in thousand million Sm³, money in million NOK. */
    record Case(double oil, double gas, double offtake, double decline, Room room, int start, double capex, double fixed, double tariff, double abex, double co2,
                double oilPrice, double gasPrice, double fx, double discount, double inflation, boolean standalone, int baseYear, int years) {
        Case priced(double m) { return new Case(oil, gas, offtake, decline, room, start, capex, fixed, tariff, abex, co2, oilPrice * m, gasPrice * m, fx, discount, inflation, standalone, baseYear, years); }
        Case costing(double m) { return new Case(oil, gas, offtake, decline, room, start, capex * m, fixed, tariff, abex * m, co2, oilPrice, gasPrice, fx, discount, inflation, standalone, baseYear, years); }
        Case sized(double m) { return new Case(oil * m, gas * m, offtake, decline, room, start, capex, fixed, tariff, abex, co2, oilPrice, gasPrice, fx, discount, inflation, standalone, baseYear, years); }
        Case later(int y) { return new Case(oil, gas, offtake, decline, room, start + y, capex, fixed, tariff, abex, co2, oilPrice, gasPrice, fx, discount, inflation, standalone, baseYear, years); }
        Case running(double m) { return new Case(oil, gas, offtake, decline, room, start, capex, fixed * m, tariff * m, abex, co2, oilPrice, gasPrice, fx, discount, inflation, standalone, baseYear, years); }
    }

    record Outcome(double npv, double before, double pvCapex, double produced, double peak, int last, double[] profile) {}

    /** CO2 tax and EU allowances together, NOK per tonne: the government's announced path, straight lines between. */
    static double carbon(int year) {
        if (year <= 2027) return 1900;
        if (year >= 2035) return 3400;
        return year <= 2030 ? 1900 + (year - 2027) * 500 / 3.0 : 2400 + (year - 2030) * 200.0;
    }

    static Outcome run(Case c) {
        int n = c.years;
        double total = c.oil + c.gas, share = c.oil / total, left = total;
        double[] q = new double[n], revenue = new double[n], cost = new double[n], capex = new double[n], abex = new double[n];
        for (int t = c.start; t < n; t++) {
            q[t] = Math.min((t == c.start ? .5 : 1) * Math.min(c.offtake * total, c.room.at(t)), (1 - Math.exp(-c.decline)) * left);
            left -= q[t];
            revenue[t] = q[t] * share * BBL * c.oilPrice * c.fx + q[t] * (1 - share) * 1000 * c.gasPrice;
            cost[t] = c.fixed + q[t] * BBL * c.tariff + q[t] * BBL * c.co2 * carbon(c.baseYear + t) / 1000;
        }
        // Production stops where the running total of operating cash is highest.
        double running = 0, best = Double.NEGATIVE_INFINITY;
        int last = c.start;
        for (int t = c.start; t < n; t++) { running += revenue[t] - cost[t]; if (running > best) { best = running; last = t; } }
        last = Math.min(last, n - 2);
        for (int t = last + 1; t < n; t++) q[t] = revenue[t] = cost[t] = 0;
        for (int k = 0; k < PHASING.length; k++) capex[c.start - 3 + k] = c.capex * PHASING[k];
        abex[last + 1] = c.abex;
        double[] tax = tax(revenue, cost, capex, abex, c.inflation, c.standalone);
        double npv = 0, before = 0, spent = 0;
        for (int t = 0; t < n; t++) {
            double d = Math.pow(1 + c.discount, -t), pre = revenue[t] - cost[t] - capex[t] - abex[t];
            before += pre * d;
            npv += (pre - tax[t]) * d;
            spent += capex[t] * d;
        }
        return new Outcome(npv, before, spent, Arrays.stream(q).sum(), Arrays.stream(q).max().orElse(0), c.baseYear + last, q);
    }

    /** 22% company tax with six-year depreciation, 71.8% special tax with investment deducted at once. Paid in nominal money, returned in real. */
    private static double[] tax(double[] revenue, double[] cost, double[] capex, double[] abex, double inflation, boolean standalone) {
        int n = revenue.length;
        double[] index = new double[n], depreciation = new double[n], out = new double[n];
        for (int t = 0; t < n; t++) index[t] = Math.pow(1 + inflation, t);
        for (int t = 0; t < n; t++) for (int k = 0; k < 6; k++) depreciation[Math.min(n - 1, t + k)] += capex[t] * index[t] / 6;
        double loss = 0, refund = 0;
        for (int t = 0; t < n; t++) {
            double margin = (revenue[t] - cost[t] - abex[t]) * index[t], base = margin - depreciation[t], company;
            if (standalone) { company = .22 * Math.max(0, base - loss); loss = Math.max(0, loss - base); } else company = .22 * base;
            double special = .718 * (margin - capex[t] * index[t] - company);
            if (standalone) {
                double paid = company + Math.max(0, special) - refund;
                refund = Math.max(0, -special);
                out[t] = (paid - (t == n - 1 ? refund : 0)) / index[t];
            } else out[t] = (company + special) / index[t];
        }
        return out;
    }

    /** The share of the assumed oil and gas prices at which after-tax value is zero; NaN when ten times the price is not enough. */
    static double breakeven(Case c) {
        if (run(c.priced(10)).npv <= 0) return Double.NaN;
        double lo = 0, hi = 10;
        for (int i = 0; i < 40; i++) { double mid = (lo + hi) / 2; if (run(c.priced(mid)).npv > 0) hi = mid; else lo = mid; }
        return hi;
    }

    // ------------------------------------------------------------------ low, middle and high

    private static final int SAMPLES = 500;
    /** Evenly spread points in three dimensions as normal deviates, so the same inputs always give the same range. */
    private static final double[][] SPREAD = spread();

    private static double[][] spread() {
        double g = 1.2207440846057596;   // the generalised golden ratio for three dimensions
        var out = new double[SAMPLES][3];
        for (int i = 0; i < SAMPLES; i++) for (int k = 0; k < 3; k++) out[i][k] = deviate((.5 + (i + 1) * Math.pow(g, -(k + 1))) % 1);
        return out;
    }

    /** Standard normal deviate for a probability, by bisection on the error function's series. */
    static double deviate(double p) {
        double lo = -8, hi = 8;
        for (int i = 0; i < 60; i++) { double mid = (lo + hi) / 2; if (cumulative(mid) < p) lo = mid; else hi = mid; }
        return (lo + hi) / 2;
    }

    private static double cumulative(double x) {
        double term = x, sum = x;
        for (int k = 1; k < 200 && Math.abs(term) > 1e-17; k++) { term *= x * x / (2 * k + 1); sum += term; }
        return .5 + sum * Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
    }

    /** A factor whose middle is 1, whose one-in-ten low is `low` and whose one-in-ten high is `high`; log-normal on each side. */
    static double factor(double z, double low, double high) { return Math.exp(z / 1.2815515655446004 * (z < 0 ? -Math.log(low) : Math.log(high))); }

    /** Breakeven near a first guess: the same answer as breakeven(), in fewer runs. Infinite when no price is high enough. */
    private static double near(Case c, double guess) {
        double lo = guess / 1.5, hi = guess * 1.5, a = run(c.priced(lo)).npv, b = run(c.priced(hi)).npv;
        while (a > 0 && lo > 1e-3) { hi = lo; b = a; lo /= 2; a = run(c.priced(lo)).npv; }
        while (b <= 0) { if (hi >= 10) return Double.POSITIVE_INFINITY; lo = hi; a = b; hi = Math.min(10, hi * 2); b = run(c.priced(hi)).npv; }
        // Regula falsi with the Illinois step, which keeps the root between the two ends.
        for (int i = 0, side = 0; i < 40 && hi - lo > 1e-3 * hi; i++) {
            double x = (lo * b - hi * a) / (b - a), y = run(c.priced(x)).npv;
            if (Math.abs(y) < .5) return x;
            if (y > 0) { hi = x; b = y; if (side == 1) a /= 2; side = 1; } else { lo = x; a = y; if (side == -1) b /= 2; side = -1; }
        }
        return (lo + hi) / 2;
    }

    /** Volume, investment and price each vary on their own. Low and high are passed one time in ten; the chance is the share of cases with a positive value. */
    static Row range(Case c, double breakeven, Row deck) {
        double[] be = new double[SAMPLES], npv = new double[SAMPLES];
        int pays = 0;
        for (int i = 0; i < SAMPLES; i++) {
            var z = SPREAD[i];
            var s = c.sized(factor(z[0], deck.num("volume_low") / 100, deck.num("volume_high") / 100)).costing(factor(z[1], deck.num("capex_low") / 100, deck.num("capex_high") / 100));
            be[i] = near(s, breakeven > 0 ? breakeven : 5);
            npv[i] = run(s.priced(factor(z[2], deck.num("price_low") / 100, deck.num("price_high") / 100))).npv;
            if (npv[i] > 0) pays++;
        }
        Arrays.sort(be);
        Arrays.sort(npv);
        return Row.of("breakeven_low", at(be, .1), "breakeven_mid", at(be, .5), "breakeven_high", at(be, .9), "npv_p90", at(npv, .1), "npv_p50", at(npv, .5), "npv_p10", at(npv, .9), "chance", pays / (double) SAMPLES);
    }

    private static double at(double[] sorted, double share) {
        double place = share * (sorted.length - 1);
        int i = (int) place;
        double a = sorted[i], b = sorted[Math.min(i + 1, sorted.length - 1)];
        return Double.isInfinite(b) ? Double.NaN : a + (b - a) * (place - i);
    }

    // ------------------------------------------------------------------ a discovery and a host

    /** Liquids and gas in the discovery. SODIR's split is used where there is one; a bare map point gets a typical split for its phase. */
    static double[] split(Row target) {
        double oe = target.num("oe"), gas = target.num("gas");
        if (!(oe > 0)) return null;
        if (gas >= 0 && target.has("oil")) return new double[] {Math.max(0, oe - gas), Math.min(oe, gas)};
        double liquid = switch (String.valueOf(target.str("hc_type")).toUpperCase()) { case "OIL" -> 1; case "OIL/GAS" -> .6; case "GAS/CONDENSATE" -> .15; case "GAS" -> 0; default -> .5; };
        return new double[] {oe * liquid, oe * (1 - liquid)};
    }

    static Case plan(Row target, Row host, String system, Row deck, int baseYear, double capex) {
        var v = split(target);
        double gap = host.num(system + "_gap"), stream = system.equals("gas") ? v[1] : system.equals("liquids") ? v[0] : v[0] + v[1];
        double scale = stream > 0 ? (v[0] + v[1]) / stream : Double.NaN, best = host.num(system + "_best"), life = host.num("years_left");
        var room = gap >= 0 && scale > 0 ? new Room(gap * scale, life > 0 ? (best - gap) * scale : 0, life, baseYear - host.num("last_year")) : Room.fixed(Double.POSITIVE_INFINITY);
        return new Case(v[0], v[1], deck.num("offtake") / 100, deck.num("decline") / 100, room, (int) Math.round(deck.num("lead")), capex, deck.num("fixed") * deck.num("opex_scale") / 100, deck.num("tariff") * deck.num("opex_scale") / 100, capex * deck.num("abex") / 100, deck.num("co2"),
            deck.num("oil"), deck.num("gas"), deck.num("fx"), deck.num("discount") / 100, deck.num("inflation") / 100, Boolean.TRUE.equals(deck.get("standalone")), baseYear, YEARS);
    }

    static int wells(Row target, String system, Row deck) {
        return Math.max(1, (int) Math.ceil(target.num("oe") / deck.num(system.equals("gas") ? "per_well_gas" : "per_well_oil") - 1e-9));
    }

    /** Cost and value on one host, or an empty row when SODIR gives the discovery no volume. */
    static Row of(Row target, Row host, Row deck, int baseYear) {
        if (split(target) == null || !host.has("km")) return new Row();
        var system = Tieback.system(target.str("hc_type"));
        var cost = cost(wells(target, system, deck), host.num("km"), deck);
        var flags = new ArrayList<String>();
        double gap = host.num(system + "_gap"), first = Math.round(deck.num("lead"));
        boolean known = gap >= 0;
        if (!known) flags.add(system.equals("gas") && host.has("oe_share") ? "The host field sells no gas, so there may be no gas export here." : "Room on the host is not public. The value assumes there is enough.");
        if (host.num("km") > (system.equals("gas") ? 80 : 25)) flags.add("Farther than the " + (system.equals("gas") ? "gas" : "oil") + " tiebacks the cost is fitted to.");
        if (host.num("years_left") < first) flags.add("The host's own reserves last " + plain(Math.round(host.num("years_left") * 10) / 10.0) + " years at today's rate, less than the " + (int) first + " years to first production.");
        var c = plan(target, host, system, deck, baseYear, cost.num("capex"));
        var o = run(c);
        double be = breakeven(c);
        double wanted = c.offtake * (c.oil + c.gas), given = c.room.at(c.start + 1);
        if (given < wanted - 1e-9) flags.add("Room holds the first full year at " + Math.round(100 * given / wanted) + "% of what the wells could give.");
        if (o.produced < .85 * (c.oil + c.gas)) flags.add("Only " + Math.round(100 * o.produced / (c.oil + c.gas)) + "% of the volume is produced before operating costs exceed income.");
        return cost.with("room_known", known).with("npv", o.npv).with("npv_before_tax", o.before).with("value_per_capex", o.before / o.pvCapex).with("breakeven", be)
            .with("breakeven_oil", be * c.oilPrice).with("breakeven_gas", be * c.gasPrice)
            .with("capex_per_boe", cost.num("capex") / ((c.oil + c.gas) * BBL)).with("first_year", baseYear + c.start).with("last_production", o.last).with("peak", o.peak).with("flags", flags);
    }


    /** The sampled range for one discovery on one host that already has its cost. */
    static Row range(Row target, Row value, Row host, Row deck, int baseYear) {
        return value.has("capex") ? range(plan(target, host, Tieback.system(target.str("hc_type")), deck, baseYear, value.num("capex")), value.num("breakeven"), deck) : new Row();
    }

    // ------------------------------------------------------------------ several discoveries on one host

    /** The shortest straight-line network that joins the host and every discovery. */
    static List<Row> network(List<Row> members, Row host) {
        var out = new ArrayList<Row>();
        var joined = new ArrayList<Row>(List.of(host));
        var left = new ArrayList<>(members);
        while (!left.isEmpty()) {
            Row from = null, to = null;
            double best = Double.POSITIVE_INFINITY;
            for (var a : joined) for (var b : left) { double km = Shelf.km(a, b); if (km < best) { best = km; from = a; to = b; } }
            if (to == null) return List.of();
            out.add(Row.of("from", List.of(from.num("lon"), from.num("lat")), "to", List.of(to.num("lon"), to.num("lat")), "km", best));
            joined.add(to);
            left.remove(to);
        }
        return out;
    }

    private record Joint(Case plan, Row cost, List<Row> legs, String system) {}

    /** One project: own wells and templates for each discovery, one shared line network, one set of changes on the host and one fixed operating cost. */
    private static Joint together(List<Row> members, Row host, Row deck, int baseYear) {
        double oil = 0, gas = 0, drilling = 0, templates = 0, wells = 0;
        var systems = new java.util.TreeSet<String>();
        for (var m : members) {
            var v = split(m);
            var system = Tieback.system(m.str("hc_type"));
            var own = cost(wells(m, system, deck), 0, deck);
            systems.add(system);
            oil += v[0]; gas += v[1]; wells += own.num("wells"); drilling += own.num("drilling"); templates += own.num("templates");
        }
        var legs = network(members, host);
        double km = legs.stream().mapToDouble(l -> l.num("km")).sum(), scale = deck.num("capex_scale") / 100, pipe = scale * km * deck.num("km_cost"), changes = scale * deck.num("host_cost"), capex = drilling + templates + pipe + changes;
        var system = systems.size() == 1 ? systems.first() : "oe";
        return new Joint(plan(Row.of("oe", oil + gas, "oil", oil, "gas", gas), host, system, deck, baseYear, capex), Row.of("wells", wells, "km", km, "drilling", drilling, "templates", templates, "flowline", pipe, "host_changes", changes, "capex", capex), legs, system);
    }

    static double worth(List<Row> members, Row host, Row deck, int baseYear) { return run(together(members, host, deck, baseYear).plan).npv; }

    /**
     * Adds neighbours one at a time while each adds more to the project than it is worth alone (nothing, if it does not pay alone).
     * `alone` holds the value of each discovery by itself on its best host, by number. The first member always stays.
     */
    static List<Row> grow(Row first, List<Row> near, Map<Integer, Double> alone, Row host, Row deck, int baseYear) {
        var set = new ArrayList<Row>(List.of(first));
        var left = new ArrayList<>(near);
        double now = worth(set, host, deck, baseYear);
        while (!left.isEmpty()) {
            Row best = null;
            double most = 1, then = now;
            for (var n : left) {
                set.add(n);
                double all = worth(set, host, deck, baseYear), gain = all - now - Math.max(0, alone.getOrDefault((int) n.num("id"), 0.0));
                set.removeLast();
                if (gain > most) { most = gain; best = n; then = all; }
            }
            if (best == null) break;
            set.add(best);
            left.remove(best);
            now = then;
        }
        return set;
    }

    /** Cost and value of a joint project, against each discovery by itself. */
    static Row joint(List<Row> members, Map<Integer, Double> alone, Row host, Row deck, int baseYear, boolean range) {
        var j = together(members, host, deck, baseYear);
        var o = run(j.plan);
        double be = breakeven(j.plan), apart = 0;
        var parts = new ArrayList<Row>();
        for (var m : members) {
            int id = m.has("id") ? (int) m.num("id") : -1;
            double own = alone.getOrDefault(id, Double.NaN);
            apart += own > 0 ? own : 0;
            var rest = new ArrayList<>(members);
            rest.remove(m);
            parts.add(Row.of("id", id, "name", m.str("name"), "oe", m.num("oe"), "hc_type", m.str("hc_type"), "npv_alone", own, "adds", rest.isEmpty() ? o.npv : o.npv - worth(rest, host, deck, baseYear)));
        }
        var flags = new ArrayList<String>();
        if (parts.stream().map(p -> Tieback.system(p.str("hc_type"))).distinct().count() > 1) flags.add("Oil and gas are mixed here. They may need separate lines, which would cost more.");
        double wanted = j.plan.offtake * (j.plan.oil + j.plan.gas), given = j.plan.room.at(j.plan.start + 1);
        if (given < wanted - 1e-9) flags.add("Room holds the first full year at " + Math.round(100 * given / wanted) + "% of what the wells could give. Starting them one after another would need less.");
        if (!(host.num(j.system + "_gap") >= 0)) flags.add("Room on the host is not public. The value assumes there is enough.");
        var out = j.cost.with("facility", host.str("facility")).with("members", parts).with("legs", j.legs).with("oe", j.plan.oil + j.plan.gas).with("npv", o.npv).with("npv_apart", apart).with("gain", o.npv - apart)
            .with("breakeven", be).with("breakeven_oil", be * j.plan.oilPrice).with("breakeven_gas", be * j.plan.gasPrice).with("capex_per_boe", j.cost.num("capex") / ((j.plan.oil + j.plan.gas) * BBL)).with("flags", flags);
        if (range) out.putAll(range(j.plan, be, deck));
        return out;
    }

    /** The joint project that gains most among those found from every discovery, then the next one that shares no discovery with it, and so on. */
    static List<Row> apartFrom(List<Row> projects) {
        var used = new HashMap<Integer, Boolean>();
        var out = new ArrayList<Row>();
        projects.stream().sorted(java.util.Comparator.comparingDouble(p -> -p.num("gain"))).forEach(p -> {
            var ids = ((List<?>) p.get("members")).stream().map(m -> (int) ((Row) m).num("id")).toList();
            if (ids.stream().anyMatch(used::containsKey)) return;
            ids.forEach(i -> used.put(i, true));
            out.add(p);
        });
        return out;
    }

    /** The production the value rests on, year by year. A model result, never reported data. */
    static List<Row> profile(Row target, Row host, Row deck, int baseYear, double capex) {
        var c = plan(target, host, Tieback.system(target.str("hc_type")), deck, baseYear, capex);
        double[] q = run(c).profile;
        var out = new ArrayList<Row>();
        for (int t = c.start; t < q.length && q[t] > 0; t++) out.add(Row.of("year", baseYear + t, "oe", q[t], "oil", q[t] * c.oil / (c.oil + c.gas), "gas", q[t] * c.gas / (c.oil + c.gas)));
        return out;
    }

    /** What moves the value most on one host: each input alone, low and high. */
    static List<Row> swings(Row target, Row host, Row deck, int baseYear) {
        if (!host.has("npv")) return List.of();
        var c = plan(target, host, Tieback.system(target.str("hc_type")), deck, baseYear, host.num("capex"));
        var out = new ArrayList<Row>();
        out.add(swing("Prices, 30% down or up", c.priced(.7), c.priced(1.3)));
        out.add(swing("Volume, 40% down or up, same wells", c.sized(.6), c.sized(1.4)));
        out.add(swing("Investment, 40% up or 20% down", c.costing(1.4), c.costing(.8)));
        out.add(swing("Operating cost, 40% up or 30% down", c.running(1.4), c.running(.7)));
        out.add(swing("Start-up, two years later", c.later(2), c));
        out.sort(java.util.Comparator.comparingDouble(r -> -Math.abs(r.num("high") - r.num("low"))));
        return out;
    }

    private static Row swing(String name, Case low, Case high) { return Row.of("name", name, "low", run(low).npv, "high", run(high).npv); }
}
