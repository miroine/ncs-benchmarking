package no.ncs.benchmarking;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.zip.GZIPInputStream;

/** Compares every calculation with reference results produced by the original Python application on the same data. */
public final class SelfTest {
    private static final int YEAR = 2026;
    private static final LocalDate DAY = LocalDate.of(2026, 12, 31);
    private static final Map<String, Integer> checked = new TreeMap<>();
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) throws IOException {
        Row golden;
        try (var in = new GZIPInputStream(Files.newInputStream(Path.of(args.length > 0 ? args[0] : "src/test/resources/golden.json.gz")))) {
            golden = Json.object(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        }
        check("video", "first part", java.util.Arrays.equals(App.part("bytes=0-1", 100), new long[] {0, 1}));
        check("video", "open end", java.util.Arrays.equals(App.part("bytes=90-", 100), new long[] {90, 99}));
        check("video", "last part", java.util.Arrays.equals(App.part("bytes=-10", 100), new long[] {90, 99}));
        check("video", "no part", App.part(null, 100) == null && App.part("bytes=-", 100) == null && App.part("bytes=5-2", 100) == null);
        var cache = new Cache();
        var web = new DemoWeb();
        var sodir = new Sodir(web, cache);
        var nsta = new Nsta(web, cache);
        List<Row> overview = sodir.load("overview", null), yearly = sodir.load("yearly", null), wells = sodir.load("wells", null), description = sodir.load("description", null);
        var facts = Extract.table(description);
        var pt = Pressure.forFields(facts, List.of());

        for (var item : rows(golden.get("corpus"))) {
            var sections = Extract.SECTIONS.stream().collect(Collectors.toMap(s -> s, s -> item.str("text"), (a, b) -> a, LinkedHashMap::new));
            compare("text extraction", (Row) item.get("facts"), Extract.facts(sections), "text_length");
        }
        Map<String, Row> ncs = Map.of();
        for (var threshold : List.of("0", "0.05")) {
            ncs = Benchmark.master(overview, sodir.load("reserves", null), sodir.load("inplace", null), yearly, wells, facts, pt, YEAR, Double.parseDouble(threshold));
            table("master table", golden.get("master_" + threshold), ncs);
        }
        var master = new LinkedHashMap<String, Row>();
        ncs.forEach((k, v) -> master.put("NCS::" + k, v));
        var ncsMaster = new LinkedHashMap<>(master);
        master.putAll(Benchmark.master(nsta.fields(null), List.of(), List.of(), nsta.yearly(null), List.of(), Map.of(), Map.of(), YEAR, 0.05));
        var ncsYearly = prefix(yearly, "fldName");
        var ncsWells = prefix(wells, "wlbField");
        var both = new ArrayList<>(ncsYearly);
        both.addAll(nsta.yearly(null));
        for (var product : List.of("oe", "oil", "gas")) for (var basis : List.of("absolute", "per_well", "pct_recoverable", "pct_inplace")) {
            var profiles = Benchmark.profiles(both, master, product, basis, ncsWells, YEAR, master.keySet());
            var envelope = Benchmark.envelope(profiles);
            list("profiles", golden.get("profiles_" + product + "_" + basis), profiles, "fldName", "year");
            // The original application called the high case P90. This one follows petroleum practice, where P90 is the low case.
            var reference = rows(golden.get("env_" + product + "_" + basis)).stream().map(r -> new Row(r).with("p90", r.get("p10")).with("p10", r.get("p90"))).toList();
            list("envelopes", reference, envelope, "years_on");
            check("envelopes", "P90 is the low case", envelope.stream().allMatch(r -> r.num("p90") <= r.num("p50") && r.num("p50") <= r.num("p10")));
            if (product.equals("oe") && basis.equals("pct_recoverable")) list("type curve", golden.get("curve"), Benchmark.typeCurve(envelope, 80, 2030, "mean", true), "year");
        }
        list("GOR and water cut", golden.get("ratios"), Benchmark.ratios(both, master, YEAR, master.keySet()), "fldName", "year");

        var costs = Investments.prepare(sodir.load("investments", null), YEAR);
        var ncsCosts = prefix(costs, "fldName");
        var investment = Investments.benchmark(Investments.adjust(ncsCosts, 10.5, null, 0), ncsMaster, ncsYearly, ncsWells, 2025);
        table("investment", golden.get("inv_summary"), investment.summary());
        list("investment", golden.get("inv_annual"), investment.annual(), "fldName", "year");

        ((Row) golden.get("economics")).forEach((key, value) -> {
            var part = key.split("\\|");
            int cutoff = Integer.parseInt(part[2]);
            var expected = (Row) value;
            var production = Sodir.select(yearly, part[0]).stream().filter(r -> r.num("year") < YEAR).toList();
            var spend = Sodir.select(costs, part[0]);
            try {
                List<Row> forecast = List.of();
                if (part[1].equals("fit")) {
                    var fit = Economics.fit(production, cutoff, 30, null);
                    list("economics", expected.get("diagnostics"), fit.diagnostics(), "product");
                    forecast = fit.forecast();
                    double capex = Economics.recentInvestment(spend, cutoff).num("mean_mnok");
                    forecast.forEach(r -> r.put("investment_mnok", capex));
                }
                var result = Economics.evaluate(Economics.history(production, spend, cutoff), forecast, new Economics.Prices(70, .3, 70, 40, 10, 12, 1000, .08, 250));
                // The Python rows also carried the field name and water through; neither takes part in the economics.
                var years = rows(expected.get("results"));
                years.forEach(r -> { r.remove("fldName"); r.remove("water"); });
                list("economics", years, result.years(), "year");
                var summary = (Row) expected.get("summary");
                compare("economics", summary, result.summary(), "full_valuation", "forward_valuation");
                for (var v : List.of("full_valuation", "forward_valuation")) compare("economics", (Row) summary.get(v), (Row) result.summary().get(v));
            } catch (IllegalArgumentException e) { check("economics", key + " " + e.getMessage(), expected.get("error") != null); }
        });

        var fields = new LinkedHashMap<String, Row>();
        for (var r : overview) fields.put("NCS::" + r.str("fldName"), Row.of("field_name", r.str("fldName"), "region", r.str("fldMainArea"), "country", "NCS"));
        var regions = Portfolio.ukRegions(nsta.ownership(), nsta.regions());
        for (var r : nsta.fields(null)) fields.put(r.str("fldName"), Row.of("field_name", r.str("field_name"), "region", regions.get(r.str("fldName")), "country", "UKCS"));
        var equity = new ArrayList<>(Portfolio.ncsEquity(sodir.load("equity", null), DAY));
        equity.addAll(Portfolio.ukEquity(nsta.ownership(), DAY));
        var owned = Portfolio.validate(equity, fields.keySet());
        table("portfolio", golden.get("pf_qa"), merge(fields, owned.diagnostics()), "production_basis", "production_source");
        var history = Portfolio.history(both, ncsCosts, fields, YEAR);
        var annual = Portfolio.annual(Portfolio.allocate(history.stream().filter(r -> r.num("year") >= 2016 && r.num("year") <= 2025).toList(), owned.valid()), owned.valid());
        list("portfolio", golden.get("pf_annual"), annual, "company", "year");
        list("portfolio", golden.get("pf_summary"), Portfolio.summary(annual), "company");
        var forecast = Portfolio.forecast(history, fields, 2025, 10, List.of(), null);
        table("portfolio", golden.get("pf_fit"), forecast.diagnostics());
        list("portfolio", golden.get("pf_future"), Portfolio.companies(Portfolio.allocate(forecast.rows(), owned.valid()), history, owned.valid(), 2025), "company", "year");

        ((Row) golden.get("reservoir")).forEach((field, expected) -> {
            var actual = Reservoir.combine(field, overview, facts.get(field), List.of(), List.of(), wells, sodir.load("tops", null), null, Extract.sections(description, field).get("Reservoir"));
            var want = rows(expected);
            check("reservoir", field + " rows " + want.size() + " vs " + actual.size(), want.size() == actual.size());
            for (int i = 0; i < Math.min(want.size(), actual.size()); i++) for (var c : List.of("parameter", "value_min", "value_max", "unit", "reservoir", "quality", "dataset", "well", "source_url")) value("reservoir", field + " " + c, want.get(i).get(c), actual.get(i).get(c));
        });
        geodesy();
        screening();
        value();
        saved();
        imports();

        checked.forEach((name, n) -> System.out.printf("%-20s %,8d values compared%n", name, n));
        failures.stream().limit(40).forEach(f -> System.out.println("FAIL " + f));
        System.out.println(failures.isEmpty() ? "All checks passed." : failures.size() + " checks failed.");
        if (!failures.isEmpty()) System.exit(1);
    }

    /** Closed-form area of a latitude/longitude cell on WGS84 against the outline calculation with dense parallels. */
    private static void geodesy() {
        var ring = new ArrayList<Object>();
        for (int i = 0; i <= 1000; i++) ring.add(List.of(2 + i / 1000.0, 60.0));
        for (int i = 0; i <= 1000; i++) ring.add(List.of(3 - i / 1000.0, 61.0));
        ring.add(ring.getFirst());
        double e2 = 0.0066943799901413165, e = Math.sqrt(e2), b2 = 6378137.0 * 6378137.0 * (1 - e2);
        java.util.function.DoubleUnaryOperator zone = lat -> { double s = Math.sin(Math.toRadians(lat)); return s / (2 * (1 - e2 * s * s)) + Math.log((1 + e * s) / (1 - e * s)) / (4 * e); };
        double exact = b2 * Math.toRadians(1) * (zone.applyAsDouble(61) - zone.applyAsDouble(60)) / 1e6;
        double area = Geo.outline(List.of(Row.of("geometry", Row.of("rings", List.of(ring))))).num("outline_area_km2");
        check("maps", "cell area " + area + " vs " + exact, Math.abs(area / exact - 1) < 1e-6);
        var north = Geo.travel(0, 0, 0, 110574.38855779878);
        check("maps", "one degree of latitude: " + north[1], Math.abs(north[1] - 1) < 1e-9);
        var east = Geo.travel(0, 0, 90, 111319.49079327358);
        check("maps", "one degree of longitude: " + east[0], Math.abs(east[0] - 1) < 1e-9);
        var catalogue = Geo.catalogue(Json.object("""
            {"layers":[{"id":600,"name":"Licencing","parentLayerId":-1,"type":"Group Layer"},{"id":602,"name":"Predefined areas","parentLayerId":600,"type":"Group Layer"},
            {"id":619,"name":"APA gross hst","parentLayerId":602,"type":"Feature Layer","geometryType":"esriGeometryPolygon","minScale":0},
            {"id":802,"name":"Blocks","parentLayerId":-1,"type":"Feature Layer","geometryType":"esriGeometryPolygon","minScale":2500000}]}"""));
        check("maps", "layer catalogue " + catalogue, catalogue.equals(List.of(new Geo.Layer(619, "APA gross history", "Licensing", "Predefined areas", "area", 0), new Geo.Layer(802, "Blocks", "Other", null, "area", 2500000))));
        var hit = Geo.hit(Json.object("""
            {"value":"OSEBERG","attributes":{"OBJECTID":"26","Field name":"OSEBERG","Discovery year.":"1979","Date granted":"4/6/1979","NPDID field":"43625","Owner":"Null",
            "Fact page":"https://factpages.sodir.no/field/pageview/all/43625","SHAPE.STArea()":"0.02"}}"""), "Field by status");
        check("maps", "identify " + hit, hit.get("facts").equals(List.of(List.of("Discovery year", "1979"), List.of("Date granted", "1979-04-06"))) && hit.get("field").equals(true) && hit.str("page").endsWith("43625"));
    }

    private static boolean close(double a, double b) { return Math.abs(a - b) < 1e-9; }

    /** Hand-worked cases for the analogue ranking and the tieback screening, which the original application did not have. */
    private static void screening() {
        check("screening", "one degree of latitude", Math.abs(Shelf.km(Row.of("lon", 2.0, "lat", 60.0), Row.of("lon", 2.0, "lat", 61.0)) - 111.195) < .01);
        var square = Shelf.place(Row.of("rings", List.of(List.of(List.of(2.0, 60.0), List.of(2.0, 61.0), List.of(4.0, 61.0), List.of(4.0, 60.0), List.of(2.0, 60.0)))));
        check("screening", "centre " + square, close(square.num("lon"), 3) && close(square.num("lat"), 60.5));
        Row a = Row.of("recoverable_oe", 100.0, "hc_type", "OIL/GAS", "depth_mid_m", 2500.0, "formations", List.of("Ness"), "groups", List.of("Brent"), "lon", 2.0, "lat", 60.0),
            b = Row.of("recoverable_oe", 10.0, "hc_type", "OIL", "depth_mid_m", 3250.0, "formations", List.of("Etive"), "groups", List.of("Brent"), "lon", 2.0, "lat", 60.0);
        check("screening", "size", close(Analogues.score("size", a, b), 0) && close(Analogues.score("size", a, a), 1));
        check("screening", "fluid", close(Analogues.score("fluid", a, b), .5));
        check("screening", "depth", close(Analogues.score("depth", a, b), .5));
        check("screening", "geology", close(Analogues.score("geology", a, b), .7));
        check("screening", "unknown trait", Double.isNaN(Analogues.score("water", a, b)) && Double.isNaN(Analogues.score("drainage", a, b)));
        var ranked = Analogues.rank(a, Map.of("B", b, "EMPTY", Row.of("hc_type", "OIL/GAS")), Map.of("size", 1, "fluid", 1, "depth", 1, "geology", 1));
        check("screening", "match " + ranked, ranked.size() == 1 && close(ranked.getFirst().num("match"), 1.7 / 4));
        var years = List.of(Row.of("year", 2023, "oe", 10.0, "oil", 8.0, "gas", 2.0, "water", 1.0), Row.of("year", 2024, "oe", 6.0, "oil", 3.0, "gas", 3.0, "water", 9.0), Row.of("year", 2025, "oe", 5.0, "oil", 2.0, "gas", 1.5, "water", 4.0), Row.of("year", 2026, "oe", 99.0));
        var trend = Tieback.trend(years, 20, 2026);
        check("screening", "trend " + trend, close(trend.num("gas_share"), .5) && close(trend.num("liquids_share"), .5) && close(trend.num("oe_share"), .5) && close(trend.num("years_left"), 4));
        check("screening", "stopped field", !Tieback.trend(years.subList(0, 1), 20, 2026).has("oe_share"));
        var near = Row.of("facility", "A", "field", "F", "operator", "X", "lon", 2.0, "lat", 60.1);
        var hosts = Tieback.hosts(new Row(a).with("operator", "X"), List.of(near, new Row(near).with("facility", "B").with("lat", 60.05), new Row(near).with("facility", "FAR").with("lat", 65.0)), Map.of("F", trend), 50);
        check("screening", "hosts " + hosts, hosts.size() == 1 && hosts.getFirst().str("facility").equals("B") && hosts.getFirst().list("facilities").equals(List.of("A")) && Boolean.TRUE.equals(hosts.getFirst().get("same_operator"))
            && close(hosts.getFirst().num("score"), .4 * (1 - hosts.getFirst().num("km") / 50) + .35 * .5 + .25 * .4));
        check("screening", "open discoveries", Tieback.open(Row.of("status", "Production not evaluated"), false) && !Tieback.open(Row.of("status", "Production not evaluated", "part_of", "Other"), false) && !Tieback.open(Row.of("status", "Production is unlikely"), false) && Tieback.open(Row.of("status", "Production is unlikely"), true));
    }

    /** Tieback value against an independent Python screening script (constant prices, tax nominal, base year undiscounted), run with the same inputs. */
    private static void value() {
        double[][] cases = { // oil, gas, cap, capex, start, standalone: after tax, before tax, produced, breakeven, last year, value per capex
            {8.89, 7.95, 1e9, 15600, 4, 0, 3655.9829719173194, 17357.956467553275, 16.673502803483437, 0.5308575682738592, 2049, 1.356196572827314},
            {5, 1, .6, 8000, 3, 0, 688.5186107567126, 3538.289652375364, 5.82739477474189, 0.76535701834473, 2046, 0.49914679392361805},
            {1, .2, 1e9, 6000, 6, 0, -734.0663684117467, -3094.3055546658297, 1.0554619175032978, 2.414361619303236, 2041, -0.733175769370856},
            {8.89, 7.95, 1e9, 15600, 4, 1, 2846.6278669590647, 17357.956467553275, 16.673502803483437, 0.6369353731952287, 2049, 1.356196572827314},
            {5, 1, .6, 8000, 3, 1, 208.95098264351645, 3538.289652375364, 5.82739477474189, 0.9310131497659313, 2046, 0.49914679392361805},
            {1, .2, 1e9, 6000, 6, 1, -1156.2347978527075, -3094.3055546658297, 1.0554619175032978, 2.9456242365085927, 2041, -0.733175769370856}};
        for (var k : cases) {
            var c = new Value.Case(k[0], k[1], .22, .25, Value.Room.fixed(k[2]), (int) k[4], k[3], 150, 45, k[3] * .15, 5, 70, 3, 10, .08, .02, k[5] == 1, 2027, 45);
            var o = Value.run(c);
            double[] got = {o.npv(), o.before(), o.produced(), Value.breakeven(c), o.last(), o.before() / o.pvCapex()};
            for (int i = 0; i < got.length; i++) check("value", "case " + k[0] + "/" + k[5] + " result " + i + ": " + got[i] + " vs " + k[6 + i], Math.abs(got[i] - k[6 + i]) <= 1e-6 * Math.max(1, Math.abs(k[6 + i])));
        }
        var deck = Value.deck(null);
        var cost = Value.cost(5, 20, deck);
        check("value", "cost " + cost, close(cost.num("capex"), 5000 + 1800 + 2400 + 1400));
        Row oil = Row.of("oe", 7.0, "oil", 5.0, "gas", 1.0, "hc_type", "OIL"), host = Row.of("km", 10.0, "liquids_gap", 5.0, "liquids_best", 6.0, "last_year", 2025, "years_left", 12.0);
        var near = Value.of(oil, host, deck, 2026);
        check("value", "wells and flags " + near, near.num("wells") == 4 && near.list("flags").isEmpty());
        check("value", "liquids include NGL", Value.split(oil)[0] == 6 && Value.split(oil)[1] == 1);
        check("value", "farther costs more", Value.of(oil, new Row(host).with("km", 60.0), deck, 2026).num("breakeven") > near.num("breakeven"));
        check("value", "less room is worth less", Value.of(oil, new Row(host).with("liquids_gap", .4).with("liquids_best", .6), deck, 2026).num("npv") < near.num("npv"));
        check("value", "room grows as the host declines", close(new Value.Room(1, 3, 5, 1).at(4), 1 + 3 * (1 - Math.exp(-1))));
        var full = Value.of(oil, new Row(host).with("liquids_gap", 0.0).with("liquids_best", 2.0), deck, 2026);
        check("value", "a full host frees room by first production " + full, full.has("npv") && full.num("npv") < near.num("npv"));
        var bare = Value.of(oil, Row.of("km", 10.0), deck, 2026);
        check("value", "unknown room is flagged " + bare, Boolean.FALSE.equals(bare.get("room_known")) && bare.list("flags").size() == 1);
        check("value", "no volume, no value", Value.of(Row.of("hc_type", "OIL"), host, deck, 2026).isEmpty());
        check("value", "last year is open until March", Api.openYear(java.time.LocalDate.of(2027, 1, 1)) == 2026 && Api.openYear(java.time.LocalDate.of(2027, 2, 28)) == 2026 && Api.openYear(java.time.LocalDate.of(2027, 3, 1)) == 2027);
        ranges(oil, host, deck);
        boolean rejected = false;
        try { Value.deck(java.util.Map.of("discount", 900)); } catch (IllegalArgumentException e) { rejected = true; }
        check("value", "out-of-range assumption must be rejected", rejected);
    }

    /** The sampled range against plain random draws, and joint projects against hand-worked cost. */
    private static void ranges(Row oil, Row host, Row deck) {
        for (double p : new double[] {.1, .5, .9, .975}) check("ranges", "normal deviate " + p, Math.abs(Value.deviate(p) - Map.of(.1, -1.2815515655, .5, 0.0, .9, 1.2815515655, .975, 1.9599639845).get(p)) < 1e-8);
        check("ranges", "one in ten", close(Value.factor(-1.2815515655446004, .6, 1.5), .6) && close(Value.factor(1.2815515655446004, .6, 1.5), 1.5) && close(Value.factor(0, .6, 1.5), 1));
        var c = Value.plan(oil, host, "liquids", deck, 2026, 7400);
        var r = Value.range(c, Value.breakeven(c), deck);
        var random = new java.util.Random(7);
        int n = 6000, pays = 0;
        double[] be = new double[n], npv = new double[n];
        for (int i = 0; i < n; i++) {
            var s = c.sized(Value.factor(random.nextGaussian(), .4, 1.5)).costing(Value.factor(random.nextGaussian(), .8, 1.4));
            be[i] = Value.breakeven(s);
            npv[i] = Value.run(s.priced(Value.factor(random.nextGaussian(), .7, 1.4))).npv();
            if (npv[i] > 0) pays++;
        }
        java.util.Arrays.sort(be);
        java.util.Arrays.sort(npv);
        for (var k : List.of("low", "mid", "high")) { double want = be[(int) (n * Map.of("low", .1, "mid", .5, "high", .9).get(k))]; check("ranges", "breakeven " + k + " " + r.num("breakeven_" + k) + " vs " + want, Math.abs(r.num("breakeven_" + k) / want - 1) < .03); }
        double width = npv[n * 9 / 10] - npv[n / 10];
        for (var k : List.of("p90", "p50", "p10")) { double want = npv[(int) (n * Map.of("p90", .1, "p50", .5, "p10", .9).get(k))]; check("ranges", "value " + k + " " + r.num("npv_" + k) + " vs " + want, Math.abs(r.num("npv_" + k) - want) < .05 * width); }
        check("ranges", "chance " + r.num("chance") + " vs " + pays / (double) n, Math.abs(r.num("chance") - pays / (double) n) < .03);

        // Three points on one meridian, 0.1 degree of latitude (11.12 km) apart; the line runs host, first, second.
        Row base = new Row(host).with("lon", 2.0).with("lat", 60.0).with("facility", "A"), one = new Row(oil).with("id", 1).with("lon", 2.0).with("lat", 60.1), two = new Row(oil).with("id", 2).with("lon", 2.0).with("lat", 60.2);
        double step = Shelf.km(base, one);
        var legs = Value.network(List.of(two, one), base);
        check("ranges", "network " + legs, legs.size() == 2 && Math.abs(legs.get(0).num("km") - step) < 1e-6 && Math.abs(legs.get(1).num("km") - step) < 1e-6);
        var single = Value.of(one, new Row(base).with("km", step), deck, 2026);
        var alone = Map.of(1, single.num("npv"), 2, Value.of(two, new Row(base).with("km", 2 * step), deck, 2026).num("npv"));
        var solo = Value.joint(List.of(one), alone, base, deck, 2026, false);
        check("ranges", "one member equals the single case", Math.abs(solo.num("npv") - single.num("npv")) < 1e-6 && close(solo.num("breakeven"), single.num("breakeven")));
        var both = Value.joint(Value.grow(one, List.of(two), alone, base, deck, 2026), alone, base, deck, 2026, false);
        check("ranges", "joint cost " + both, Math.abs(both.num("capex") - (8 * 1000 + 2 * 900 + 2 * step * 120 + 1400)) < 1e-6 && both.num("wells") == 8);
        check("ranges", "joint gain " + both, Math.abs(both.num("gain") - (both.num("npv") - Math.max(0, alone.get(1)) - Math.max(0, alone.get(2)))) < 1e-6 && both.num("gain") > 0);
        check("ranges", "projects share no discovery", Value.apartFrom(List.of(both, new Row(both).with("gain", 1.0))).size() == 1);

        var half = Value.deck(Map.of("volume_scale", 50, "capex_scale", 80, "opex_scale", 60));
        var small = Value.scaled(oil, half);
        check("ranges", "scaled volume " + small, close(small.num("oe"), 3.5) && close(small.num("gas"), .5) && close(small.num("oe_source"), 7) && Value.scaled(oil, deck) == oil);
        var cut = Value.of(small, host, half, 2026);
        check("ranges", "scaled cost " + cut, cut.num("wells") == 2 && Math.abs(cut.num("capex") - .8 * (2000 + 900 + 1200 + 1400)) < 1e-6 && close(Value.plan(small, host, "liquids", half, 2026, 1).tariff(), 27));
        check("ranges", "published projects ignore the scale", Value.published(half, 2027).equals(Value.published(deck, 2027)));
        check("ranges", "scaled joint cost", Math.abs(Value.joint(List.of(one, two), alone, base, Value.deck(Map.of("capex_scale", 50)), 2026, false).num("capex") - both.num("capex") / 2) < 1e-6);
        var cpi = Investments.prices("cpi", 3, 0);
        check("ranges", "consumer prices", close(cpi.get(2025) / cpi.get(2015), 100 / 72.6) && close(cpi.get(2027) / cpi.get(2025), 1.0609) && close(Investments.prices("cpi", 3, 2).get(2025) / Investments.prices("cpi", 3, 2).get(2015), 100 / 72.6 * Math.pow(1.02, 10)) && close(Investments.prices("rate", 4, 0).get(2020) * Math.pow(1.04, 7), Investments.prices("rate", 4, 0).get(2027)));
        Row tied = Row.of("concept", List.of("Subsea tie-back", "Semi-submersible"), "development_type", "Platform / floating facility + subsea");
        check("ranges", "tiebacks", Api.build(tied, java.util.Set.of(), "X").equals("Subsea tieback") && Api.build(tied, java.util.Set.of("X"), "X").equals("Own platform or floater") && Api.build(new Row(), java.util.Set.of(), "X").equals("Not stated")
            && Api.build(Row.of("concept", List.of("FPSO", "Subsea template"), "development_type", "Platform / floating facility + subsea"), java.util.Set.of("ALVHEIM"), "TYRVING").equals("Subsea tieback")
            && Api.build(Row.of("concept", List.of("FPSO"), "development_type", "Floating development", "subsea_share", 1.0), java.util.Set.of("ALVHEIM"), "TYRVING").equals("Subsea tieback"));

        var history = Benchmark.revisions(List.of(Row.of("fldName", "A", "fldVersion", 2004, "fldRecoverableOE", 100.0), Row.of("fldName", "A", "fldVersion", 2005, "fldRecoverableOE", 150.0), Row.of("fldName", "B", "fldVersion", 2010, "fldRecoverableOE", 10.0),
            Row.of("fldName", "B", "fldVersion", 2009, "fldRecoverableOE", 20.0), Row.of("fldName", "C", "fldVersion", 2004, "fldRecoverableOE", 5.0)), f -> f.equals("C") ? 2003 : 1990);
        check("ranges", "revisions " + history, history.size() == 3 && close(history.get(0).num("change"), .5) && history.get(0).get("since_approval").equals(false) && close(history.get(1).num("change"), -.5) && history.get(1).get("since_approval").equals(true) && history.get(2).get("since_approval").equals(true));
    }

    /** A saved copy answers first and is replaced in the background; a failed renewal keeps it; answers follow the data. */
    private static void saved() throws IOException {
        var folder = Files.createTempDirectory("saved");
        Files.writeString(folder.resolve("time"), "2026-01-02T03:04:05Z");
        Files.write(folder.resolve(Web.file("a")), Answers.zip("old"));
        var fetches = new java.util.concurrent.atomic.AtomicInteger();
        var broken = new java.util.concurrent.atomic.AtomicBoolean(true);
        var web = new Web() { @Override byte[] fetch(String url, int seconds) throws IOException { fetches.incrementAndGet(); if (broken.get()) throw new java.net.http.HttpTimeoutException("down"); return "new".getBytes(StandardCharsets.UTF_8); } };
        web.useSaved(folder);
        var cache = new Cache(web);
        cache.savedWait = 100;
        java.util.function.Supplier<String> load = () -> { try { return new String(web.get("a", 1), StandardCharsets.UTF_8); } catch (IOException e) { throw new Unavailable("Down.", e); } };
        java.util.function.Supplier<String> read = () -> cache.get("a", java.time.Duration.ofHours(1), null, load);
        check("saved data", "saved copy first", read.get().equals("old") && fetches.get() == 0 && cache.anySaved() && cache.fetched("a").equals(web.savedAt()));
        pause(400);
        check("saved data", "a failed renewal keeps the copy", read.get().equals("old") && fetches.get() == 1 && cache.anySaved() && cache.version() == 0);
        broken.set(false);
        cache.refresh();
        check("saved data", "the reader's own refresh waits for new data", read.get().equals("new") && !cache.anySaved() && cache.version() > 0);
        var again = new Web() { @Override byte[] fetch(String url, int seconds) { return "new".getBytes(StandardCharsets.UTF_8); } };
        again.useSaved(folder);
        var second = new Cache(again);
        second.savedWait = 100;
        var told = new java.util.concurrent.atomic.AtomicInteger();
        second.onRenewed(told::incrementAndGet);
        java.util.function.Supplier<String> live = () -> second.get("a", java.time.Duration.ofHours(1), null, () -> { try { return new String(again.get("a", 1), StandardCharsets.UTF_8); } catch (IOException e) { throw new Unavailable("Down.", e); } });
        check("saved data", "saved copy", live.get().equals("old"));
        pause(400);
        check("saved data", "renewed in the background", live.get().equals("new") && !second.anySaved() && second.version() == 1 && told.get() == 1);
        check("saved data", "same question", Answers.key("x", Json.object("{\"b\":1,\"a\":{\"d\":null,\"c\":0.05}}")).equals(Answers.key("x", Json.object("{\"a\":{\"c\":0.05},\"b\":1.0}"))));
        var api = new Api(new DemoWeb(), true, DAY);
        for (var q : Answers.OPENING.entrySet()) {
            var body = Json.object(q.getValue());
            var path = Answers.path(q.getKey());
            var one = api.answers.of(path, body, q.getValue());
            check("saved data", "kept answer " + q.getKey(), one == api.answers.of(path, body, q.getValue()) && new String(Answers.unzip(one.zip()), StandardCharsets.UTF_8).equals(Json.write(api.handle(path, body))));
        }
        check("saved data", "uploads are never kept", api.answers.of("benchmark", new Row(), "x".repeat(3000)) == null && api.answers.of("economics", new Row(), "{}") == null);
    }

    private static void pause(int ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }

    private static void imports() {
        var file = new Tables.Upload("profile.csv", "\uFEFFYear;Oil;Gas (billion Sm3);Producers\r\n2030;0.8;0.3;3\r\n2031;2.4;0.9;6\r\n".getBytes(StandardCharsets.UTF_8));
        var profile = Benchmark.parseProfile(file);
        check("imports", "flexible CSV headers", profile.size() == 2 && Math.abs(profile.get(1).num("oe") - 3.3) < 1e-12 && profile.get(0).num("wells") == 3);
        for (var bad : List.of("year,oil\n2030,1\n2032,1\n", "year,oil\n2030,-1\n", "year,oil\n2030,\n", "oil\n1\n")) {
            boolean rejected = false;
            try { Economics.prognosis(new Tables.Upload("p.csv", bad.getBytes(StandardCharsets.UTF_8))); } catch (IllegalArgumentException e) { rejected = true; }
            check("imports", "invalid prognosis must be rejected: " + bad, rejected);
        }
    }

    // ------------------------------------------------------------------ comparison

    @SuppressWarnings("unchecked")
    private static List<Row> rows(Object value) { return (List<Row>) (List<?>) Json.array(value); }

    private static List<Row> prefix(List<Row> rows, String column) { return Tables.map(rows, r -> new Row(r).with(column, r.str(column) == null ? null : "NCS::" + r.str(column))); }

    private static Map<String, Row> merge(Map<String, Row> a, Map<String, Row> b) { var out = new LinkedHashMap<String, Row>(); a.forEach((k, v) -> { var r = new Row(v); r.putAll(b.get(k)); out.put(k, r); }); return out; }

    private static void table(String group, Object expected, Map<String, Row> actual, String... skip) {
        var want = rows(expected);
        check(group, "row count " + want.size() + " vs " + actual.size(), want.size() == actual.size());
        for (var w : want) {
            var a = actual.get(w.str("fldName"));
            if (a == null) check(group, "missing " + w.str("fldName"), false); else compare(group, w, new Row(a).with("fldName", w.str("fldName")), skip);
        }
    }

    private static void list(String group, Object expected, List<Row> actual, String... keys) {
        java.util.function.Function<Row, String> id = r -> java.util.Arrays.stream(keys).map(r::str).collect(Collectors.joining("|"));
        var index = actual.stream().collect(Collectors.toMap(id, r -> r, (a, b) -> a));
        var want = rows(expected);
        check(group, "row count " + want.size() + " vs " + actual.size(), want.size() == actual.size());
        for (var w : want) { var a = index.get(id.apply(w)); if (a == null) check(group, "missing row " + id.apply(w), false); else compare(group, w, a); }
    }

    private static void compare(String group, Row expected, Row actual, String... skip) {
        expected.forEach((column, want) -> { if (!List.of(skip).contains(column)) value(group, expected.str("fldName", "") + " " + column, want, actual.get(column)); });
    }

    private static void value(String group, String what, Object want, Object have) {
        if (want instanceof Collection<?>) { check(group, what + ": " + want + " vs " + have, want.equals(have == null ? List.of() : have)); return; }
        if (want instanceof Double w && !(have instanceof String)) {
            double h = have instanceof Boolean b ? (b ? 1 : 0) : Row.toNumber(have);
            check(group, what + ": " + w + " vs " + h, Math.abs(w - h) <= 1e-7 * Math.max(1, Math.abs(w)));
            return;
        }
        boolean missing = Row.missing(have);
        check(group, what + ": " + want + " vs " + have, want == null ? missing : !missing && (want.equals(have) || want.toString().equals(Row.of("v", have).str("v"))));
    }

    private static void check(String group, String what, boolean ok) {
        checked.merge(group, 1, Integer::sum);
        if (!ok) failures.add(group + ": " + what);
    }
}
