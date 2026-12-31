package no.ncs.benchmarking;

import static no.ncs.benchmarking.Tables.*;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Turns one JSON request into one JSON answer. Holds no user state: uploads travel with each request. */
final class Api {
    private final Cache cache;
    final Answers answers;
    private final Sodir sodir;
    private final Nsta nsta;
    private final Geo geo;
    private final Shelf shelf;
    private final boolean demo;
    private final LocalDate fixedToday;
    private final java.util.concurrent.atomic.AtomicLong refreshed = new java.util.concurrent.atomic.AtomicLong();

    private record Facts(List<Row> source, Map<String, Row> table) {}
    private volatile Facts facts = new Facts(null, Map.of());

    Api(Web web, boolean demo, LocalDate fixedToday) {
        cache = new Cache(web);
        answers = new Answers(this, cache);
        cache.onRenewed(answers::prepare);
        sodir = new Sodir(web, cache);
        nsta = new Nsta(web, cache);
        geo = new Geo(web, cache);
        shelf = new Shelf(web, cache);
        this.demo = demo;
        this.fixedToday = fixedToday;
    }

    /** The first year whose figures are not complete. December is published some two months later, so last year stays open until March. */
    static int openYear(LocalDate day) { return day.getMonthValue() < 3 ? day.getYear() - 1 : day.getYear(); }
    private int openYear() { return openYear(today()); }

    boolean saved() { return cache.anySaved(); }

    /** Answers are kept for one base year only. Values are worked out in today's year; the rest follows the first year that is not complete. */
    String day(String path) { return path.equals("discoveries") || path.equals("tieback") ? openYear() + " " + today().getYear() : String.valueOf(openYear()); }

    private LocalDate today() { return fixedToday != null ? fixedToday : LocalDate.now(ZoneOffset.UTC); }

    Object handle(String path, Row q) {
        return switch (path) {
            case "meta" -> Row.of("demo", demo, "year", openYear());
            case "refresh" -> {
                // At most once a minute, so a shared server cannot be used to flood the public data services.
                long now = System.nanoTime(), last = refreshed.get();
                if ((last == 0 || now - last > 60_000_000_000L) && refreshed.compareAndSet(last, now)) cache.refresh();
                yield Row.of("ok", true);
            }
            case "fields" -> fields(q);
            case "field" -> uk(q) ? ukField(q) : ncsField(q);
            case "tops" -> tops(q);
            case "reservoir" -> reservoir(q);
            case "economics" -> economics(q);
            case "map" -> map(q);
            case "layers" -> Row.of("url", Geo.MAPS, "layers", geo.layers().stream().map(l -> Row.of("id", l.id(), "name", l.name(), "group", l.group(), "subgroup", l.subgroup(), "kind", l.kind(), "min_scale", l.minScale())).toList());
            case "legend" -> Row.of("legend", geo.legend(whole(q, "id", 0)));
            case "identify" -> geo.identify(q.num("lon"), q.num("lat"), numbers(q, "bounds"), numbers(q, "size"), numbers(q, "layers").stream().map(Double::intValue).toList());
            case "benchmark" -> benchmark(q);
            case "investment" -> investment(q);
            case "portfolio" -> portfolio(q);
            case "analogues" -> analogues(q);
            case "discoveries" -> discoveries(q);
            case "tieback" -> tieback(q);
            case "surroundings" -> surroundings(q);
            case "revisions" -> revisions();
            case "schedule" -> schedule();
            default -> null;
        };
    }

    // ------------------------------------------------------------------ helpers

    private static boolean uk(Row q) { return "UKCS".equals(q.str("db")); }

    private static String name(Row q) {
        var name = q.str("name");
        if (name == null) throw new IllegalArgumentException("Choose a field.");
        return name;
    }

    private static <T> T or(T value, T fallback) { return value == null ? fallback : value; }
    private static List<Double> numbers(Row q, String key) { return Json.array(q.get(key)).stream().map(Row::toNumber).toList(); }
    private static int whole(Row q, String key, int fallback) { return q.has(key) ? (int) q.num(key) : fallback; }

    /** Loads several tables at once on virtual threads; warnings are collected from all of them. */
    private Map<String, List<Row>> tables(List<String> warnings, String... names) {
        var safe = Collections.synchronizedList(warnings);
        var out = new LinkedHashMap<String, List<Row>>();
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = new LinkedHashMap<String, java.util.concurrent.Future<List<Row>>>();
            for (var n : names) tasks.put(n, threads.submit((Callable<List<Row>>) () -> sodir.optional(n, safe)));
            for (var t : tasks.entrySet()) out.put(t.getKey(), t.getValue().get());
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new Unavailable("Loading was interrupted.", e);
        } catch (ExecutionException e) { throw new IllegalStateException(e.getCause()); }
        return out;
    }

    private Map<String, Row> facts(List<Row> descriptions) {
        var known = facts;
        if (known.source() != descriptions) facts = known = new Facts(descriptions, Extract.table(descriptions));
        return known.table();
    }

    private static List<Row> ptUpload(Row q) {
        var file = Upload.from(q.get("ptUpload"));
        return file == null ? List.of() : Pressure.normalise(upload(file, false));
    }

    private Map<String, Row> master(List<Row> overview, Map<String, List<Row>> t, List<Row> userPt, double threshold) {
        var facts = facts(t.get("description"));
        return Benchmark.master(overview, t.get("reserves"), t.get("inplace"), t.get("yearly"), t.get("wells"), facts, Pressure.forFields(facts, userPt), openYear(), threshold);
    }

    private static List<Row> keyed(Map<String, Row> table) {
        return table.entrySet().stream().map(e -> { var row = Row.of("fldName", e.getKey()); row.putAll(e.getValue()); return row; }).toList();
    }

    private static List<Row> prefix(List<Row> rows, String column) { return Tables.map(rows, r -> new Row(r).with(column, r.str(column) == null ? null : "NCS::" + r.str(column))); }

    // ------------------------------------------------------------------ field explorer

    private Object fields(Row q) {
        var warnings = new ArrayList<String>();
        var rows = uk(q) ? nsta.fields(warnings) : sodir.load("overview", warnings);
        return Row.of("warnings", warnings, "fields", rows.stream().map(r -> r.str(uk(q) ? "field_name" : "fldName")).filter(java.util.Objects::nonNull).distinct().sorted().toList());
    }

    private Row overviewRow(List<Row> overview, String name) {
        var row = Sodir.latest(overview, name);
        if (row.isEmpty()) throw new IllegalArgumentException("This field is not in the SODIR field list.");
        return row;
    }

    private Object ncsField(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        var overview = sodir.load("overview", warnings);
        var identity = overviewRow(overview, name);
        var t = tables(warnings, "reserves", "inplace", "yearly", "wells", "description", "monthly", "investments");
        var master = master(overview, t, ptUpload(q), 0);
        var fact = facts(t.get("description")).getOrDefault(name, new Row());
        var monthly = Sodir.select(t.get("monthly"), name);
        int year = openYear();
        var counts = Benchmark.producersByYear(t.get("wells"), year).getOrDefault(name, new TreeMap<>());
        var totals = new Row();
        for (var p : Sodir.PRODUCTS) totals.put(p, sum(monthly, p));
        var annual = Tables.map(Sodir.select(t.get("yearly"), name), r -> new Row(r).with("producers", counts.get((int) r.num("year"))));
        var reserve = Sodir.latest(t.get("reserves"), name);
        var volume = Sodir.latest(t.get("inplace"), name);
        var gauges = new ArrayList<Row>();
        for (var p : List.of("Oil", "Gas")) {
            double place = p.equals("Oil") ? volume.num("fldInplaceOil") : volume.num("fldInplaceFreeGas") + volume.num("fldInplaceAssGas");
            gauges.add(Row.of("product", p, "unit", p.equals("Oil") ? "million Sm³" : "billion Sm³", "produced", totals.num(p.toLowerCase()),
                "remaining", reserve.num("fldRemaining" + p), "recoverable", reserve.num("fldRecoverable" + p), "in_place", place));
        }
        var revisions = Sodir.select(t.get("reserves"), name).stream().filter(r -> r.has("fldVersion")).map(r -> Row.of("year", r.num("fldVersion"), "oil", r.num("fldRecoverableOil"),
            "gas", r.num("fldRecoverableGas"), "oe", r.num("fldRecoverableOE"))).sorted(Comparator.comparingDouble(r -> r.num("year"))).toList();
        var wells = t.get("wells").stream().filter(w -> name.equals(w.str("wlbField"))).toList();
        var investments = t.get("investments").stream().filter(r -> name.equals(r.str("prfInformationCarrier")) && r.has("prfYear"))
            .map(r -> Row.of("year", r.num("prfYear"), "nominal_mnok", r.num("prfInvestmentsMillNOK"))).sorted(Comparator.comparingDouble(r -> r.num("year"))).toList();
        double id = identity.num("fldNpdidField");
        if (monthly.stream().anyMatch(r -> Sodir.PRODUCTS.stream().anyMatch(p -> !r.has(p)))) warnings.add("Some production values are missing. Totals and charts use only the reported values.");
        return Row.of("warnings", warnings, "name", name, "db", "NCS", "master", master.get(name), "fact", fact, "sections", Extract.sections(t.get("description"), name),
            "totals", totals, "rates", Sodir.dailyRates(monthly), "monthly", monthly, "annual", annual,
            "ratios", Benchmark.ratios(t.get("yearly"), master, year, List.of(name)), "gauges", gauges, "revisions", revisions, "wells", wells, "investments", investments,
            "coverage", Benchmark.coverage(master, List.of("start_year", "recoverable_oe", "inplace_oe", "rf_oil", "rf_gas", "producers_drilled", "injectors_drilled", "drainage_strategy", "formations", "groups",
                "ages", "depth_mid_m", "water_depth_min_m", "concept", "discovery_year", "pdo_year", "producers_text", "pressure_bar", "temperature_c")),
            "factmaps", id > 0 && id == Math.rint(id) ? "https://factmaps.sodir.no/factmaplink/?entity=field&npdid=" + (long) id + "&shellMode=handheld" : null);
    }

    private Object ukField(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        var identity = nsta.fields(warnings).stream().filter(r -> name.equals(r.str("field_name"))).findFirst().orElseThrow(() -> new IllegalArgumentException("This field is not in the NSTA list."));
        List<Row> monthly = attempt(warnings, () -> nsta.monthly(name, warnings));
        List<Row> annual = Sodir.select(attempt(warnings, () -> nsta.yearly(warnings)), Nsta.key(name));
        List<Row> wells = attempt(warnings, () -> nsta.wells(name, warnings));
        var totals = new Row();
        for (var p : Sodir.PRODUCTS) totals.put(p, sum(monthly, p));
        return Row.of("warnings", warnings, "name", name, "db", "UKCS", "identity", identity, "totals", totals, "rates", Sodir.dailyRates(monthly), "monthly", monthly, "annual", annual, "wells", wells,
            "ratios", Tables.map(annual.stream().filter(r -> r.num("year") < openYear()).toList(), r -> Row.of("year", r.get("year"), "gor", 1000 * ratio(r.num("gas"), r.num("oil")), "water_cut", ratio(r.num("water"), r.num("water") + r.num("oil")))),
            "sources", Row.of("Fields", Nsta.FIELDS, "Production", Nsta.PRODUCTION, "Wellbores", Nsta.WELLS));
    }

    private static List<Row> attempt(List<String> warnings, java.util.function.Supplier<List<Row>> load) {
        try { return load.get(); } catch (Unavailable e) { warnings.add(e.getMessage()); return List.of(); }
    }

    private Object tops(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        var mine = sodir.optional("wells", warnings).stream().filter(w -> name.equals(w.str("wlbField"))).map(w -> w.str("wlbWellboreName")).collect(Collectors.toSet());
        var discovery = overviewRow(sodir.load("overview", warnings), name).str("wlbName");
        var wanted = facts(sodir.optional("description", warnings)).getOrDefault(name, new Row()).list("formations");
        var all = sodir.load("tops", warnings);
        var field = all.stream().filter(r -> mine.contains(r.str("wlbName"))).toList();
        var fallback = field.isEmpty() && discovery != null ? all.stream().filter(r -> discovery.equals(r.str("wlbName"))).toList() : List.<Row>of();
        return Row.of("warnings", warnings, "wells", mine.size(), "wanted", wanted, "discovery_well", discovery, "field", topSummary(field, wanted), "discovery", topSummary(fallback, wanted));
    }

    private static Row topSummary(List<Row> tops, List<String> wanted) {
        var names = wanted.stream().map(String::toUpperCase).collect(Collectors.toSet());
        var focus = tops.stream().filter(r -> names.contains(r.str("lsuName", "").toUpperCase().replace(" FM", ""))).toList();
        var out = new ArrayList<Row>();
        group(focus.isEmpty() ? tops : focus, "lsuName").forEach((unit, rows) -> out.add(Row.of("formation", unit, "wells", rows.stream().map(r -> r.str("wlbName")).distinct().count(),
            "top_min", min(rows, "lsuTopDepth"), "top_median", median(rows, "lsuTopDepth"), "top_max", max(rows, "lsuTopDepth"),
            "thickness_median", median(Tables.map(rows, r -> Row.of("t", r.num("lsuBottomDepth") - r.num("lsuTopDepth"))), "t"))));
        out.sort(Comparator.comparingDouble(r -> r.num("top_median")));
        return Row.of("limited", !focus.isEmpty(), "rows", out);
    }

    private Object reservoir(Row q) {
        var warnings = new ArrayList<String>();
        var overview = sodir.load("overview", warnings);
        var descriptions = sodir.optional("description", warnings);
        var facts = facts(descriptions);
        var file = Upload.from(q.get("upload"));
        var user = file == null ? List.<Row>of() : Reservoir.parseUpload(file, overview.stream().map(r -> r.str("fldName", "").strip().toUpperCase()).collect(Collectors.toSet()));
        var pt = ptUpload(q);
        boolean withTops = Boolean.TRUE.equals(q.get("tops"));
        var tops = withTops ? sodir.optional("tops", warnings) : List.<Row>of();
        var wells = withTops ? sodir.optional("wells", warnings) : List.<Row>of();
        Function<String, List<Row>> combine = field -> {
            Row outline = null;
            if (Boolean.TRUE.equals(q.get("outline")) && !Boolean.TRUE.equals(q.get("all")))
                try { outline = geo.ncsOutline((int) overviewRow(overview, field).num("fldNpdidField")); } catch (Unavailable e) { warnings.add(e.getMessage()); }
            return Reservoir.combine(field, overview, facts.getOrDefault(field, new Row()), user, pt, wells, tops, outline, Extract.sections(descriptions, field).get("Reservoir"));
        };
        if (Boolean.TRUE.equals(q.get("all"))) {
            var rows = overview.stream().map(r -> r.str("fldName")).filter(java.util.Objects::nonNull).distinct().flatMap(f -> combine.apply(f).stream()).toList();
            return Row.of("warnings", warnings, "rows", rows, "coverage", Reservoir.coverage(rows));
        }
        var rows = combine.apply(name(q));
        return Row.of("warnings", warnings, "rows", rows, "coverage", Reservoir.coverage(rows), "gaps", Reservoir.gaps(rows));
    }

    private Object economics(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        int current = openYear();
        var production = Sodir.select(sodir.load("yearly", warnings), name).stream().filter(r -> r.num("year") < current).toList();
        var investments = Sodir.select(Investments.prepare(sodir.load("investments", warnings), current), name);
        var costYears = investments.stream().map(r -> (int) r.num("year")).collect(Collectors.toSet());
        var choices = production.stream().map(r -> (int) r.num("year")).filter(costYears::contains).distinct().sorted().toList();
        if (choices.isEmpty()) throw new IllegalArgumentException("Both annual production and investment history are needed, and this field has no year with both.");
        double lastSpend = investments.stream().filter(r -> r.num("nominal_mnok") != 0).mapToDouble(r -> r.num("year")).max().orElse(Double.MAX_VALUE);
        int suggested = choices.stream().filter(y -> y <= lastSpend).max(Integer::compare).orElse(choices.getLast());
        int cutoff = whole(q, "cutoff", suggested);
        var mode = q.str("mode", "fit");
        var answer = Row.of("warnings", warnings, "years", choices, "cutoff", cutoff, "production", production, "mode", mode);
        List<Row> forecast = List.of();
        if (!mode.equals("none")) {
            var recent = Economics.recentInvestment(investments, cutoff);
            answer.put("capex", recent);
            if (mode.equals("fit")) {
                var fit = Economics.fit(production, cutoff, whole(q, "horizon", 30), q.str("phase"));
                answer.with("diagnostics", fit.diagnostics()).with("phase", fit.phase());
                forecast = fit.forecast();
            } else {
                var file = Upload.from(q.get("prognosis"));
                if (file == null) return answer.with("needs", "prognosis");
                forecast = Economics.prognosis(file);
            }
            for (var r : forecast) r.putIfAbsent("investment_mnok", recent.num("mean_mnok"));
        }
        var p = q.get("prices") instanceof Row row ? row : new Row();
        var prices = new Economics.Prices(p.num("oil"), p.num("gas"), p.num("condensate"), p.num("ngl"), p.num("fx"), p.num("variable"), p.num("fixed"), p.num("discount") / 100, p.num("loss"));
        var result = Economics.evaluate(Economics.history(production, investments, cutoff), forecast, prices);
        return answer.with("forecast", forecast).with("results", result.years()).with("summary", result.summary());
    }

    private Object map(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        if (!uk(q)) return Row.of("warnings", warnings, "db", "NCS", "field", name, "outline", geo.ncsOutline((int) overviewRow(sodir.load("overview", warnings), name).num("fldNpdidField")), "source", Geo.FIELD_LAYER);
        var outline = nsta.outline(name);
        var bounds = Nsta.bounds(outline, q.has("radius") ? q.num("radius") : 50);
        var context = new ArrayList<Row>();
        for (var kind : q.list("layers")) try { context.add(nsta.context(kind, bounds)); } catch (Unavailable e) { warnings.add(kind + ": " + e.getMessage()); }
        return Row.of("warnings", warnings, "db", "UKCS", "field", name, "outline", outline, "bounds", bounds, "context", context, "source", Nsta.FIELDS);
    }

    // ------------------------------------------------------------------ benchmark

    /**
     * Subsea tiebacks are fields with subsea wells or templates and no platform or floating unit of their own in SODIR's facility list.
     * The descriptions often name the host ("tied-back to the Alvheim FPSO"), so they cannot tell the two apart alone.
     */
    static String build(Row m, java.util.Set<String> surface, String field) {
        if (surface.contains(field)) return "Own platform or floater";
        if (m.list("concept").contains("Subsea tie-back")) return "Subsea tieback";
        var type = m.str("development_type", "Not stated");
        if (!surface.isEmpty() && (type.startsWith("Subsea") || m.list("concept").contains("Subsea template") || m.num("subsea_share") > .5)) return "Subsea tieback";
        return type.equals("Not stated") ? type : type.startsWith("Subsea") ? "Subsea, host not stated" : "Own platform or floater";
    }

    private void builds(Map<String, Row> fields, List<String> warnings) {
        java.util.Set<String> surface = java.util.Set.of();
        try { surface = shelf.withSurface(); } catch (Unavailable e) { warnings.add("Tiebacks are told apart by SODIR's descriptions only. " + e.getMessage()); }
        for (var e : fields.entrySet()) { var name = e.getKey().replace("NCS::", ""); e.getValue().put("build", build(e.getValue(), surface, name)); }
    }

    /** Discovery, plan approval and first production of every Norwegian field, and how long today's open discoveries have waited. */
    private Object schedule() {
        var warnings = new ArrayList<String>();
        var overview = sodir.load("overview", warnings);
        var fields = new LinkedHashMap<>(master(overview, tables(warnings, "reserves", "inplace", "yearly", "wells", "description"), List.of(), .05));
        builds(fields, warnings);
        var found = new LinkedHashMap<String, Double>();
        List<Row> open = List.of();
        try {
            for (var d : shelf.discoveries()) if (d.str("field") != null && d.has("year")) found.merge(d.str("field"), d.num("year"), Math::min);
            open = shelf.discoveries().stream().filter(d -> Tieback.open(d, false) && d.has("year")).map(d -> Row.of("id", d.get("id"), "name", d.str("name"), "discovery_year", d.num("year"), "oe", d.num("oe"), "hc_type", d.str("hc_type"), "area", d.str("area"), "operator", d.str("operator"))).toList();
        } catch (Unavailable e) { warnings.add("Discovery years come from SODIR's descriptions only. " + e.getMessage()); }
        var rows = fields.entrySet().stream().map(e -> {
            var m = e.getValue();
            var row = Row.of("fldName", "NCS::" + e.getKey(), "discovery_year", found.getOrDefault(e.getKey(), m.num("discovery_year")), "pdo_year", m.num("pdo_year"), "first_year", m.num("first_reported_year"));
            for (var c : List.of("build", "hc_type", "area", "status", "operator", "recoverable_oe", "water_depth_min_m")) row.put(c, m.get(c));
            return row;
        }).toList();
        return Row.of("warnings", warnings, "year", openYear(), "fields", rows, "open", open);
    }

    private record Peers(Map<String, Row> all, Map<String, Row> chosen, List<Row> yearly, List<Row> wells) {}

    private Peers peers(Row q, List<String> warnings) {
        var countries = q.list("countries");
        double threshold = q.has("threshold") ? q.num("threshold") : 0.05;
        var all = new LinkedHashMap<String, Row>();
        var yearly = new ArrayList<Row>();
        List<Row> wells = List.of();
        if (countries.contains("NCS")) try {
            var overview = sodir.load("overview", warnings);
            var t = tables(warnings, "reserves", "inplace", "yearly", "wells", "description");
            master(overview, t, ptUpload(q), threshold).forEach((field, m) -> all.put("NCS::" + field, m.with("country", "NCS").with("field_name", field)
                .with("production_basis", "SODIR reported net product volumes; SODIR oil equivalent").with("source", "https://factpages.sodir.no/en/field/tableview/all")));
            // The discovery year is read from the discoveries that belong to a field, and from its description when that fails.
            try {
                var found = new LinkedHashMap<String, Double>();
                for (var d : shelf.discoveries()) if (d.str("field") != null && d.has("year")) found.merge("NCS::" + d.str("field"), d.num("year"), Math::min);
                found.forEach((field, year) -> { if (all.containsKey(field)) all.get(field).put("discovery_year", year); });
            } catch (Unavailable e) { warnings.add("Discovery years come from SODIR's descriptions only. " + e.getMessage()); }
            builds(all, warnings);
            yearly.addAll(prefix(t.get("yearly"), "fldName"));
            wells = prefix(t.get("wells"), "wlbField");
        } catch (Unavailable e) { warnings.add("NCS fields are missing from this comparison. " + e.getMessage()); }
        if (countries.contains("UKCS")) try {
            var fields = nsta.fields(warnings);
            var production = nsta.yearly(warnings);
            Benchmark.master(fields, List.of(), List.of(), production, List.of(), Map.of(), Map.of(), openYear(), threshold)
                .forEach((field, m) -> all.put(field, m.with("country", "UKCS").with("field_name", field.substring(6)).with("production_basis", Nsta.BASIS).with("source", Nsta.PRODUCTION)));
            yearly.addAll(production);
        } catch (Unavailable e) { warnings.add("UK fields are missing from this comparison. " + e.getMessage()); }
        if (all.isEmpty()) throw new Unavailable("No peer data is available. " + String.join(" ", warnings));
        var filter = q.get("filters") instanceof Row f ? f : new Row();
        var chosen = new LinkedHashMap<String, Row>();
        var named = filter.list("fields");
        all.forEach((field, m) -> { if ((named.isEmpty() || named.contains(field)) && Benchmark.matches(m, filter)) chosen.put(field, m); });
        return new Peers(all, chosen, yearly, wells);
    }

    private static List<String> values(Collection<Row> rows, String column) {
        var out = new TreeSet<String>();
        for (var r : rows) if (r.get(column) instanceof List<?>) out.addAll(r.list(column)); else if (r.str(column) != null) out.add(r.str(column));
        return List.copyOf(out);
    }

    private Object benchmark(Row q) {
        var warnings = new ArrayList<String>();
        var peers = peers(q, warnings);
        String product = q.str("product", "oe"), basis = q.str("basis", "absolute");
        if (!List.of("oe", "oil", "gas").contains(product)) throw new IllegalArgumentException("Unknown product.");
        var profiles = Benchmark.profiles(peers.yearly(), peers.all(), product, basis, peers.wells(), openYear(), peers.chosen().keySet());
        var envelope = Benchmark.envelope(profiles);
        var unit = Map.of("oe", "million Sm³ o.e.", "oil", "million Sm³", "gas", "billion Sm³").get(product);
        var used = profiles.stream().map(r -> r.str("fldName")).collect(Collectors.toSet());
        var reason = switch (basis) { case "per_well" -> "No verified annual producing-well count"; case "pct_recoverable" -> "No usable recoverable volume"; case "pct_inplace" -> "No usable in-place volume"; default -> "No reported positive production for this product"; };
        var options = new Row();
        for (var c : List.of("hc_type", "area", "drainage_strategy", "status", "formations", "groups", "lithology", "development_type", "build", "sub_area")) options.put(c, values(peers.all().values(), c));
        var rows = List.copyOf(peers.all().values());
        var answer = Row.of("warnings", warnings, "unit", unit, "peers", keyed(peers.chosen()), "profiles", profiles, "envelope", envelope, "insight", Benchmark.insight(peers.chosen().values(), envelope, basis, unit),
            "ratios", Benchmark.ratios(peers.yearly(), peers.all(), openYear(), peers.chosen().keySet()), "options", options,
            "ranges", Row.of("inplace", ceiling(max(rows, "inplace_oe")), "recoverable", ceiling(max(rows, "recoverable_oe")), "start_min", min(rows, "start_year"), "start_max", max(rows, "start_year")),
            "coverage", peers.chosen().entrySet().stream().map(e -> Row.of("fldName", e.getKey(), "country", e.getValue().str("country"), "field_name", e.getValue().str("field_name"), "production_basis", e.getValue().str("production_basis"),
                "source", e.getValue().str("source"), "included_in_selected_profile", used.contains(e.getKey()), "exclusion_reason", used.contains(e.getKey()) ? "" : reason)).toList());
        if (q.get("own") instanceof Row own) {
            var file = Upload.from(own.get("profile"));
            if (file != null) try {
                var profile = Benchmark.parseProfile(file);
                answer.with("profile", profile).with("overlay", Benchmark.normaliseProfile(profile, product, basis, own.num("recoverable"), own.num("inplace")));
            } catch (IllegalArgumentException e) { answer.put("profile_error", e.getMessage()); }
            if (basis.startsWith("pct_")) answer.put("curve", Benchmark.typeCurve(envelope, own.num(basis.equals("pct_inplace") ? "inplace" : "recoverable"), whole(own, "start", openYear() + 3),
                own.str("statistic", "p50"), !Boolean.FALSE.equals(own.get("rescale"))));
        }
        return answer;
    }

    private static double ceiling(double v) { return Double.isNaN(v) ? 10 : Math.max(10, Math.ceil(v / 10) * 10); }

    private Object investment(Row q) {
        var warnings = new ArrayList<String>();
        var peers = peers(q, warnings);
        var costs = Investments.prepare(sodir.load("investments", warnings), openYear());
        var mine = prefix(costs, "fldName").stream().filter(r -> peers.chosen().containsKey(r.str("fldName"))).toList();
        if (mine.isEmpty()) return Row.of("warnings", warnings, "summary", List.of(), "annual", List.of());
        var years = mine.stream().map(r -> (int) r.num("year")).distinct().sorted().toList();
        int suggested = mine.stream().filter(r -> r.num("nominal_mnok") != 0).map(r -> (int) r.num("year")).max(Integer::compare).orElse(years.getLast());
        int cutoff = whole(q, "cutoff", suggested), base = whole(q, "baseYear", openYear() - 1);
        var currency = q.str("currency", "NOK");
        double fx = currency.equals("NOK") ? 1 : q.num("fx");
        var file = Upload.from(q.get("index"));
        var mode = q.str("prices", "none");
        boolean real = !mode.equals("none");
        if (mode.equals("file") && file == null) return Row.of("warnings", warnings, "needs", "index", "years", years, "cutoff", cutoff, "summary", List.of(), "annual", List.of());
        var eligible = mine.stream().filter(r -> r.num("year") <= cutoff).toList();
        if (eligible.stream().filter(r -> r.num("year") == cutoff).allMatch(r -> r.num("nominal_mnok") == 0)) warnings.add("Every reported investment in " + cutoff + " is zero. SODIR zeros can be placeholders, so spending may not have been zero.");
        var result = Investments.benchmark(Investments.adjust(eligible, fx, !real ? null : mode.equals("file") ? Investments.priceIndex(file) : Investments.prices(mode, q.has("later") ? q.num("later") : 3, q.has("extra") ? q.num("extra") : 0), base), peers.chosen(), peers.yearly(), peers.wells(), cutoff);
        long gaps = result.summary().values().stream().filter(r -> r.num("missing_investment_years") > 0).count();
        if (gaps > 0) warnings.add(gaps + " field(s) have gaps in their investment history. Totals add only the reported years.");
        var price = real ? base + " prices" : "as reported";
        for (var rows : List.of(result.summary().values(), result.annual())) for (var r : rows) r.with("currency", currency).with("price_basis", price).with("nok_per_currency_unit", fx).with("reference_year", real ? base : null);
        return Row.of("warnings", warnings, "years", years, "cutoff", cutoff, "suggested", suggested, "price_basis", price, "cpi_last", Investments.CPI_LAST, "currency", currency, "summary", keyed(result.summary()), "annual", result.annual());
    }

    // ------------------------------------------------------------------ analogues and tiebacks

    /** Norwegian fields with everything the comparison uses, their position included. */
    private Map<String, Row> placed(List<String> warnings) {
        var overview = sodir.load("overview", warnings);
        var fields = master(overview, tables(warnings, "reserves", "inplace", "yearly", "wells", "description"), List.of(), .05);
        Map<Integer, Row> places;
        try { places = shelf.fields(); } catch (Unavailable e) { warnings.add(e.getMessage() + " Distance is left out."); places = Map.of(); }
        for (var r : overview) {
            var where = places.get((int) r.num("fldNpdidField"));
            var m = fields.get(r.str("fldName"));
            if (where != null && m != null) m.with("lon", where.get("lon")).with("lat", where.get("lat")).with("rings", where.get("rings"));
        }
        return fields;
    }

    private Object analogues(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        var fields = new LinkedHashMap<>(placed(warnings));
        var target = fields.remove(name);
        if (target == null) throw new IllegalArgumentException("This field is not in the SODIR field list.");
        var weights = Analogues.chosen(q.get("weights"));
        var ranked = Analogues.rank(target, fields, weights);
        return Row.of("warnings", warnings, "name", name, "weights", weights, "target", Analogues.traits(target), "missing", missing(target, weights), "compared", fields.size(), "fields", ranked.stream().limit(30).toList());
    }

    private static List<String> missing(Row target, Map<String, Integer> weights) { return weights.keySet().stream().filter(t -> weights.get(t) > 0 && Double.isNaN(Analogues.score(t, target, target))).toList(); }

    private Object discoveries(Row q) {
        var warnings = new ArrayList<String>();
        var hosts = shelf.hosts();
        boolean unlikely = Boolean.TRUE.equals(q.get("unlikely"));
        var deck = Value.deck(q.get("deck"));
        var trends = trends(warnings);
        int year = today().getYear();
        var chosen = new LinkedHashMap<Integer, Row>();
        var open = shelf.discoveries().stream().filter(d -> Tieback.open(d, unlikely)).map(d -> Value.scaled(d, deck)).toList();
        var rows = open.stream().map(d -> {
            var row = new Row(d);
            row.remove("rings");
            var closest = Tieback.closest(d, hosts);
            row.putAll(closest);
            if (!d.has("oe") || !closest.has("host_km")) return row;
            best(d, hosts, trends, deck, year).ifPresent(h -> {
                var v = (Row) h.get("value");
                chosen.put((int) d.num("id"), h);
                row.with("best_host", h.str("facility")).with("best_km", h.num("km"));
                for (var k : List.of("breakeven", "npv", "npv_before_tax", "value_per_capex", "capex", "wells", "flags")) row.put(k, v.get(k));
                row.putAll(Value.range(d, v, h, deck, year));
                if (Boolean.TRUE.equals(q.get("profiles"))) row.put("profile", Value.profile(d, h, deck, year, v.num("capex")));
            });
            return row;
        }).toList();
        // Each discovery is tried as the start of a joint project on its own best host.
        var groups = new ArrayList<Row>();
        var sized = open.stream().filter(d -> chosen.containsKey((int) d.num("id"))).toList();
        var alone = alone(chosen);
        for (var d : sized) {
            var near = near(d, sized);
            if (near.isEmpty()) continue;
            var h = chosen.get((int) d.num("id"));
            var set = Value.grow(d, near, alone, h, deck, year);
            if (set.size() < 2) continue;
            var p = Value.joint(set, alone, h, deck, year, false);
            if (p.num("gain") > 0) groups.add(p);
        }
        return Row.of("warnings", warnings.stream().distinct().toList(), "deck", deck, "asks", Value.DECK, "published", Value.published(deck, year), "year", year, "discoveries", rows, "groups", Value.apartFrom(groups));
    }

    private static final double NEIGHBOUR_KM = 25;

    private static List<Row> near(Row d, List<Row> others) { return others.stream().filter(o -> o.num("id") != d.num("id") && o.num("oe") > 0 && Shelf.km(d, o) <= NEIGHBOUR_KM).toList(); }

    private static Map<Integer, Double> alone(Map<Integer, Row> chosen) {
        var out = new LinkedHashMap<Integer, Double>();
        chosen.forEach((id, h) -> out.put(id, ((Row) h.get("value")).num("npv")));
        return out;
    }

    /** The host with the lowest breakeven, those with public room first. Every host within 60 km is valued; a more remote discovery is valued on its nearest one. */
    private java.util.Optional<Row> best(Row d, List<Row> hosts, Map<String, Row> trends, Row deck, int year) {
        var around = Tieback.hosts(d, hosts, trends, Math.max(60, Tieback.closest(d, hosts).num("host_km") + 1));
        var valued = around.stream().map(h -> new Row(h).with("value", Value.of(d, h, deck, year))).filter(h -> ((Row) h.get("value")).has("breakeven")).toList();
        return valued.stream().min(Comparator.<Row, Boolean>comparing(h -> !Boolean.TRUE.equals(((Row) h.get("value")).get("room_known"))).thenComparingDouble(h -> ((Row) h.get("value")).num("breakeven")));
    }

    private static Row valued(Row h) { var out = new Row(h); out.putAll((Row) h.get("value")); return out; }

    /** One discovery or point with its neighbours on one host. The page may choose the partners and the host; otherwise the best of both is found. */
    private Row jointly(Row target, List<Row> near, List<Row> hosts, Map<String, Row> trends, Row deck, int year, Row q) {
        var sized = near.stream().filter(n -> n.num("oe") > 0).toList();
        if (!(target.num("oe") > 0) || sized.isEmpty()) return null;
        var all = shelf.hosts();
        var chosen = new LinkedHashMap<Integer, Row>();
        for (var n : sized) best(n, all, trends, deck, year).ifPresent(h -> chosen.put((int) n.num("id"), h));
        var alone = alone(chosen);
        var self = best(target, all, trends, deck, year);
        alone.put(target.has("id") ? (int) target.num("id") : -1, self.map(h -> ((Row) h.get("value")).num("npv")).orElse(Double.NaN));
        // A neighbour's best host counts too, even when it lies outside the search around this discovery.
        var places = new LinkedHashMap<String, Row>();
        for (var h : hosts) if (h.has("npv")) places.put(h.str("facility"), h);
        self.ifPresent(h -> places.putIfAbsent(h.str("facility"), valued(h)));
        for (var h : chosen.values()) places.putIfAbsent(h.str("facility"), valued(h));
        var hostsNear = List.copyOf(places.values());
        var usable = hostsNear.stream().filter(h -> h.has("npv") && Boolean.TRUE.equals(h.get("room_known"))).toList();
        if (usable.isEmpty()) usable = hostsNear.stream().filter(h -> h.has("npv")).toList();
        var wanted = q.str("jointHost");
        if (wanted != null && hostsNear.stream().anyMatch(h -> wanted.equals(h.str("facility")))) usable = hostsNear.stream().filter(h -> wanted.equals(h.str("facility"))).toList();
        boolean given = q.get("with") instanceof List<?>;
        var ids = new HashSet<>(numbers(q, "with"));
        Row best = null, on = null;
        List<Row> set = List.of();
        for (var h : usable) {
            var tried = new ArrayList<Row>();
            if (given) { tried.add(target); sized.stream().filter(n -> ids.contains(n.num("id"))).forEach(tried::add); } else tried.addAll(Value.grow(target, sized, alone, h, deck, year));
            var p = Value.joint(tried, alone, h, deck, year, false);
            if (best == null || p.num("gain") > best.num("gain")) { best = p; on = h; set = tried; }
        }
        if (best == null) return null;
        return Value.joint(set, alone, on, deck, year, true).with("hosts", hostsNear.stream().filter(h -> h.has("npv")).map(h -> h.str("facility")).toList())
            .with("choices", sized.stream().map(n -> { var h = chosen.get((int) n.num("id")); return Row.of("id", (int) n.num("id"), "name", n.str("name"), "km", n.num("km"), "oe", n.num("oe"), "npv", h == null ? Double.NaN : ((Row) h.get("value")).num("npv"), "breakeven_oil", h == null ? Double.NaN : ((Row) h.get("value")).num("breakeven_oil")); }).toList());
    }

    /** Every yearly SODIR estimate of recoverable volume, field by field, with the first year each field appears. */
    private Object revisions() {
        var warnings = new ArrayList<String>();
        var overview = sodir.load("overview", warnings);
        var facts = facts(sodir.optional("description", warnings));
        var phases = new LinkedHashMap<String, Row>();
        for (var r : overview) phases.put(r.str("fldName"), r);
        return Row.of("warnings", warnings).with("fields", Benchmark.revisions(sodir.load("reserves", warnings), field -> facts.getOrDefault(field, new Row()).num("pdo_year")).stream()
            .map(r -> r.with("hc_type", phases.getOrDefault(r.str("name"), new Row()).str("fldHcType")).with("area", phases.getOrDefault(r.str("name"), new Row()).str("fldMainArea"))).toList());
    }

    private Map<String, Row> trends(List<String> warnings) {
        var remaining = Sodir.latestPerField(sodir.optional("reserves", warnings));
        var out = new LinkedHashMap<String, Row>();
        group(sodir.load("yearly", warnings), "fldName").forEach((field, years) -> out.put(field, Tieback.trend(years, remaining.getOrDefault(field, new Row()).num("fldRemainingOE"), openYear())));
        return out;
    }

    private Object tieback(Row q) {
        var warnings = new ArrayList<String>();
        double radius = q.has("radius") ? q.num("radius") : 60;
        if (!(radius >= 5 && radius <= 200)) throw new IllegalArgumentException("Search between 5 and 200 km.");
        Row target;
        if (q.has("id")) {
            int id = (int) q.num("id");
            target = shelf.discoveries().stream().filter(d -> d.num("id") == id).findFirst().orElseThrow(() -> new IllegalArgumentException("SODIR does not list this discovery."));
        } else {
            double lon = q.num("lon"), lat = q.num("lat");
            if (!(lon >= -15 && lon <= 45 && lat >= 54 && lat <= 82)) throw new IllegalArgumentException("Choose a point on the Norwegian shelf.");
            target = Row.of("lon", lon, "lat", lat, "hc_type", q.str("fluid"), "name", null, "oe", q.has("oe") ? q.num("oe") : Double.NaN);
        }
        var deck = Value.deck(q.get("deck"));
        // A volume typed in for a map point is used as it is.
        if (q.has("id")) target = Value.scaled(target, deck);
        var around = target;
        int year = today().getYear();
        var trends = trends(warnings);
        var hosts = Tieback.hosts(target, shelf.hosts(), trends, radius);
        for (var h : hosts) { h.putAll(Value.of(around, h, deck, year)); h.putAll(Value.range(around, h, h, deck, year)); }
        for (var h : hosts) h.put("swings", Value.swings(around, h, deck, year));
        var near = shelf.discoveries().stream().filter(d -> d.num("id") != around.num("id") && Tieback.open(d, false) && Shelf.km(around, d) <= Math.min(radius, NEIGHBOUR_KM)).map(d -> new Row(Value.scaled(d, deck)).with("km", Shelf.km(around, d))).sorted(Comparator.comparingDouble(r -> r.num("km"))).toList();
        // A discovery is compared on what SODIR publishes for it: size, fluid and place.
        List<Row> alike = List.of();
        try {
            var like = Row.of("recoverable_oe", target.num("oe"), "hc_type", target.str("hc_type"), "lon", target.get("lon"), "lat", target.get("lat"));
            if (target.has("oe") || target.has("hc_type")) alike = Analogues.rank(like, placed(warnings), Map.of("size", 3, "fluid", 3, "distance", 1)).stream().filter(r -> r.num("match") >= .5).limit(8).toList();
        } catch (Unavailable e) { warnings.add("Similar fields are left out. " + e.getMessage()); }
        return Row.of("warnings", warnings.stream().distinct().toList(), "deck", deck, "asks", Value.DECK, "published", Value.published(deck, year), "year", year, "target", target, "radius", radius, "system", Tieback.system(target.str("hc_type")), "hosts", hosts, "nearby", near, "joint", jointly(around, near, hosts, trends, deck, year, q), "alike", alike, "outlines", outlines(target, radius * 1.15));
    }

    private List<Row> outlines(Row target, double radius) {
        var names = new LinkedHashMap<Integer, String>();
        for (var r : sodir.load("overview", null)) if (r.has("fldNpdidField")) names.put((int) r.num("fldNpdidField"), r.str("fldName"));
        try {
            return shelf.fields().entrySet().stream().filter(e -> Shelf.km(target, e.getValue()) <= radius).map(e -> new Row(e.getValue()).with("name", names.get(e.getKey()))).toList();
        } catch (Unavailable e) { return List.of(); }
    }

    /** For the field brief: outline, neighbours, and open discoveries the field's own platforms could take. */
    private Object surroundings(Row q) {
        var name = name(q);
        var warnings = new ArrayList<String>();
        var place = shelf.fields().get((int) overviewRow(sodir.load("overview", warnings), name).num("fldNpdidField"));
        if (place == null) return Row.of("warnings", warnings, "target", null);
        var hosts = shelf.hosts();
        var own = hosts.stream().filter(h -> name.equals(h.str("field"))).toList();
        var near = shelf.discoveries().stream().filter(d -> Tieback.open(d, false)).map(d -> new Row(d).with("km", (own.isEmpty() ? List.of(place) : own).stream().mapToDouble(h -> Shelf.km(d, h)).min().orElse(Double.NaN)))
            .filter(d -> d.num("km") <= 40).sorted(Comparator.comparingDouble(r -> r.num("km"))).toList();
        return Row.of("warnings", warnings, "target", new Row(place).with("name", name), "facilities", own, "nearby", near, "outlines", outlines(place, 60), "trend", trends(warnings).get(name));
    }

    // ------------------------------------------------------------------ portfolio

    private static Row meta(String country, String name, String region, String basis, String source) {
        return Row.of("field_name", name, "region", region, "country", country, "production_basis", basis, "production_source", source);
    }

    private Object portfolio(Row q) {
        var warnings = new ArrayList<String>();
        var day = today();
        var countries = q.list("countries");
        var catalogue = new LinkedHashMap<String, Row>();
        var yearly = new ArrayList<Row>();
        var costs = new ArrayList<Row>();
        var equity = new ArrayList<Row>();
        if (countries.contains("NCS")) try {
            var overview = sodir.load("overview", warnings);
            var production = sodir.load("yearly", warnings);
            for (var r : overview) if (r.str("fldName") != null && catalogue.put("NCS::" + r.str("fldName"), meta("NCS", r.str("fldName"), r.str("fldMainArea", "Unknown"), "SODIR reported OE and net products", "https://factpages.sodir.no/en/field/TableView/Production")) != null)
                throw new IllegalArgumentException("The SODIR field catalogue lists a field twice.");
            yearly.addAll(prefix(production, "fldName"));
            try { equity.addAll(Portfolio.ncsEquity(sodir.load("equity", warnings), day)); } catch (Unavailable | IllegalArgumentException e) { warnings.add("NCS ownership is unavailable: " + e.getMessage()); }
            try { costs.addAll(prefix(Investments.prepare(sodir.load("investments", warnings), openYear()), "fldName")); } catch (Unavailable | IllegalArgumentException e) { warnings.add("NCS field CAPEX is unavailable: " + e.getMessage()); }
        } catch (Unavailable e) { warnings.add("NCS is left out: " + e.getMessage()); }
        if (countries.contains("UKCS")) try {
            var fields = nsta.fields(warnings);
            yearly.addAll(nsta.yearly(warnings));
            for (var r : fields) catalogue.put(r.str("fldName"), meta("UKCS", r.str("field_name"), "Unclassified UK region", Nsta.BASIS, Nsta.PRODUCTION));
            try {
                var owners = nsta.ownership();
                equity.addAll(Portfolio.ukEquity(owners, day));
                Portfolio.ukRegions(owners, nsta.regions()).forEach((field, region) -> { if (catalogue.containsKey(field)) catalogue.get(field).put("region", region); });
            } catch (Unavailable e) { warnings.add("UK ownership or regions are incomplete: " + e.getMessage()); }
        } catch (Unavailable e) { warnings.add("UKCS is left out: " + e.getMessage()); }
        if (catalogue.isEmpty()) throw new Unavailable("No portfolio data is available. " + String.join(" ", warnings));

        var checked = Portfolio.validate(equity, catalogue.keySet());
        var regions = q.list("regions");
        var companies = q.list("companies");
        var chosen = new LinkedHashMap<>(catalogue);
        if (!regions.isEmpty()) chosen.values().removeIf(m -> !regions.contains(m.str("region")));
        var names = new TreeMap<String, String>();
        for (var e : checked.valid()) if (chosen.containsKey(e.str("fldName"))) names.put(e.str("company"), e.str("company_name"));
        var owned = checked.valid().stream().filter(e -> chosen.containsKey(e.str("fldName")) && (companies.isEmpty() || companies.contains(e.str("company")))).toList();
        if (!companies.isEmpty()) chosen.keySet().retainAll(owned.stream().map(e -> e.str("fldName")).collect(Collectors.toSet()));
        var history = Portfolio.history(yearly, costs, chosen, openYear());
        var answer = Row.of("warnings", warnings, "snapshot", day.toString(), "regions", values(catalogue.values(), "region"),
            "companies", names.entrySet().stream().map(e -> Row.of("id", e.getKey(), "name", e.getValue())).toList(), "fields", chosen.size(), "licensees", owned.stream().map(e -> e.str("company")).distinct().count());
        if (history.isEmpty()) return answer.with("annual", List.of()).with("summary", List.of());
        var years = history.stream().map(r -> (int) r.num("year")).distinct().sorted().toList();
        int cutoff = years.contains(whole(q, "cutoff", -1)) ? (int) q.num("cutoff") : years.getLast();
        var starts = years.stream().filter(y -> y <= cutoff).toList();
        int start = starts.contains(whole(q, "start", -1)) ? (int) q.num("start") : starts.get(Math.max(0, starts.size() - 10));
        int horizon = Math.clamp(whole(q, "horizon", 10), 1, 30);
        var period = history.stream().filter(r -> r.num("year") >= start && r.num("year") <= cutoff).toList();
        var ledger = Portfolio.allocate(period, owned);
        var annual = Portfolio.annual(ledger, owned);
        var summary = Portfolio.summary(annual);
        double paired = sum(summary, "matched_production_mboe");
        answer.with("years", years).with("cutoff", cutoff).with("start", start).with("horizon", horizon).with("annual", annual).with("summary", summary)
            .with("totals", Row.of("production_mboe", sum(summary, "production_mboe"), "nominal_mnok", sum(summary, "nominal_mnok"), "capex_nok_boe", ratio(sum(summary, "matched_capex_mnok"), paired)));

        List<Row> overrides = List.of();
        var file = Upload.from(q.get("forecast"));
        if (file != null) try { overrides = Portfolio.parseForecasts(file, catalogue, cutoff, horizon); } catch (IllegalArgumentException e) { answer.put("forecast_error", e.getMessage()); }
        if (!answer.containsKey("forecast_error")) {
            var forecast = Portfolio.forecast(history, chosen, cutoff, horizon, overrides, q.str("phase"));
            var future = Portfolio.allocate(forecast.rows(), owned);
            answer.with("future", Portfolio.companies(future, history, owned, cutoff)).with("future_ledger", future).with("fit", join(chosen, forecast.diagnostics()));
        }
        var coverage = join(chosen, checked.diagnostics());
        var seen = group(period, "fldName");
        for (var r : coverage) {
            var rows = seen.getOrDefault(r.str("fldName"), List.of());
            r.with("production_years_in_period", rows.stream().filter(x -> x.has("production_mboe")).count()).with("capex_years_in_period", rows.stream().filter(x -> x.has("nominal_mnok")).count());
        }
        var ids = new HashSet<>(chosen.keySet());
        return answer.with("coverage", coverage).with("ledger", ledger).with("interests", equity.stream().filter(e -> ids.contains(e.str("fldName"))).toList());
    }

    private static List<Row> join(Map<String, Row> left, Map<String, Row> right) {
        return left.entrySet().stream().map(e -> { var row = Row.of("fldName", e.getKey()); row.putAll(e.getValue()); row.putAll(right.getOrDefault(e.getKey(), new Row())); return row; }).toList();
    }
}
