package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Rough cost, after-tax value and breakeven of one tieback. Real money of the base year; tax is worked out in nominal money.
 * One deterministic case, for ranking hosts and discoveries, not for a decision.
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
        ask("inflation", "Inflation, %", 2, 0, 20, "Assumed", "Matters only for tax depreciation, which is fixed in nominal money."));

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
        double drill = wells * deck.num("well_cost"), subsea = Math.ceil(wells / 4.0) * deck.num("template_cost"), pipe = km * deck.num("km_cost"), host = deck.num("host_cost");
        return Row.of("wells", wells, "drilling", drill, "templates", subsea, "flowline", pipe, "host_changes", host, "capex", drill + subsea + pipe + host);
    }

    static List<Row> published(Row deck, int year) {
        return PUBLISHED.stream().map(p -> {
            double now = p.num("published_bn") * Math.pow(1.03, Math.max(0, year - p.num("price_year"))), model = cost((int) p.num("wells"), p.num("km"), deck).num("capex") / 1000;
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
        return new Case(v[0], v[1], deck.num("offtake") / 100, deck.num("decline") / 100, room, (int) Math.round(deck.num("lead")), capex, deck.num("fixed"), deck.num("tariff"), capex * deck.num("abex") / 100, deck.num("co2"),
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
            .with("breakeven_low", breakeven(c.costing(.8))).with("breakeven_high", breakeven(c.costing(1.4))).with("breakeven_oil", be * c.oilPrice).with("breakeven_gas", be * c.gasPrice)
            .with("capex_per_boe", cost.num("capex") / ((c.oil + c.gas) * BBL)).with("first_year", baseYear + c.start).with("last_production", o.last).with("peak", o.peak).with("flags", flags);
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
