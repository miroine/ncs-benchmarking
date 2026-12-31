package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Rule-based reservoir and development facts from SODIR descriptions. Nothing matches → the fact stays empty. */
final class Extract {
    private Extract() {}

    static final List<String> SECTIONS = List.of("Development", "Reservoir", "Recovery strategy", "Transport", "Status");

    private static final int U = Pattern.UNICODE_CHARACTER_CLASS;
    private static final int I = U | Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;

    private static Pattern p(String regex) { return Pattern.compile(regex, U); }
    private static Pattern i(String regex) { return Pattern.compile(regex, I); }

    private static final Map<String, Integer> NUMBER_WORDS = numberWords();
    private static final Set<String> NOT_FORMATION = Set.of(
        "triassic", "jurassic", "cretaceous", "paleocene", "palaeocene", "eocene", "oligocene", "miocene", "pliocene", "permian",
        "carboniferous", "devonian", "tertiary", "paleogene", "neogene", "quaternary", "precambrian", "lower", "middle", "upper",
        "early", "late", "the", "and", "in", "of", "main", "overlying", "underlying", "several", "both", "other", "a", "an", "this",
        "these", "sandstone", "chalk", "reservoir", "reservoirs", "group", "formation", "formations", "age", "thin", "deeper",
        "shallower", "injected", "or");

    private static final Pattern AGE = i("\\b((?:Lower|Middle|Upper|Early|Late)\\s+)?(Triassic|Jurassic|Cretaceous|Paleocene|Palaeocene|Eocene|Oligocene|Miocene|Pliocene|Permian|Carboniferous|Devonian|Paleogene|Neogene|Tertiary)\\b");
    private static final Pattern LITHOLOGY = i("\\b(sandstones?|chalk|carbonates?|limestones?|dolomites?|spiculites?|conglomerates?|injectites?|basement|siltstones?|shale)\\b");
    private static final String NAME = "[A-ZÆØÅ][\\w\\-æøåÆØÅ]*";
    private static final Pattern FORMATION = p("((?:" + NAME + "(?:,\\s*|\\s+and\\s+|\\s+))+?)Formations?\\b");
    private static final Pattern GROUP = p("\\b(" + NAME + "(?:/" + NAME + ")?)\\s+Group\\b");
    private static final Pattern INTRA = i("\\bintra-([A-ZÆØÅ][\\w\\-æøå]+)");

    private static Map<String, Pattern> tags(String... pairs) {
        var out = new LinkedHashMap<String, Pattern>();
        for (int k = 0; k < pairs.length; k += 2) out.put(pairs[k], Pattern.compile(pairs[k + 1], I | Pattern.DOTALL));
        return out;
    }

    private static final Map<String, Pattern> CONCEPTS = tags(
        "FPSO", "\\bFPSO\\b|floating production,? storage and offloading|production, storage and offloading",
        "Subsea tie-back", "\\bsubsea\\b.*?\\b(tied|tie)[- ]?(back|in)|\\btied[- ]back\\b|\\btie[- ]in\\b",
        "Subsea template", "\\bsubsea (template|facility|installation|production system)|\\btemplates?\\b",
        "Fixed platform", "\\b(fixed|steel jacket|jacket|wellhead platform|integrated|PDQ)\\b",
        "Concrete GBS", "\\bconcrete\\b|\\bgravity[- ]base",
        "TLP", "tension[- ]leg",
        "Semi-submersible", "semi-?submersible",
        "Spar / FSU", "\\bspar\\b|\\bFSU\\b|storage unit",
        "Unmanned", "\\bunmanned\\b|remotely operated|not normally manned",
        "Power from shore", "power from (shore|land)|electrified|electrification",
        "Onshore processing", "onshore (plant|facility|processing|terminal)|processed onshore|\\bland plant\\b");

    private static final Map<String, Pattern> DRIVES = tags(
        "Pressure depletion", "pressure depletion|natural depletion|\\bdepletion\\b|blow-?down",
        "Water injection", "water injection|water-?flood|injection of (produced |sea)?water|water injector|reinjection of produced water|produced water (is|was|are) (re)?injected|(gas and water|water and gas) injection|water (?:is|was|will be) injected",
        "Gas injection", "gas injection|gas (is |was |will be |are )?(also )?(re-?)?injected|reinjection of gas|gas re-?injection|gas injector|(gas and water|water and gas) injection",
        "WAG", "water[- ]alternating[- ]gas|\\bWAG\\b|\\bSWAG\\b|\\bFAWAG\\b",
        "Natural water drive", "aquifer|water drive|natural water",
        "Gas cap expansion", "gas cap",
        "Compaction drive", "compaction",
        "Gas lift", "gas[- ]lift",
        "Pumps / ESP", "\\bESP\\b|electric(al)? submersible|subsea (boosting|pump|compression)|multiphase pump|wet gas compress",
        "EOR (chemical / polymer / foam)", "\\bpolymer\\b|\\bfoam\\b|low[- ]salinity|surfactant|\\bEOR\\b|microbial",
        "Produced water reinjection", "produced water (is |was |are )?(re-?)?injected|reinjection of produced water|PWRI");

    private static final Pattern PRIMARY = i("(?:is|was|are|were|will be|being)\\s+(?:currently\\s+|mainly\\s+|primarily\\s+)?(?:produced|recovered|drained|developed)\\s+(?:by|with|through|using|under)\\s+([^.]+)|"
        + "(?:strategy|mechanism|drive)\\s+(?:is|was|will be)\\s+(?:based\\s+(?:primarily\\s+|mainly\\s+)?on\\s+|primarily\\s+|mainly\\s+)?([^.]+)");
    private static final Pattern SENTENCE = p("(?<=[.!?])\\s+");
    private static final Pattern DEPTH = i("(?:depths?|located|lies?|lying|found|reservoirs?)\\s+(?:of|at|is|are|between)?\\s*(?:a depth of\\s*)?(?:about|approximately|around|more than|over|some|roughly)?\\s*"
        + "([\\d,]{3,6}(?:\\s*(?:-|–|to)\\s*[\\d,]{3,6})?)\\s*(?:m\\b|metres|meters)(?!\\s+(?:thick|of (?:oil|gas)|oil|gas))");
    private static final Pattern RANGE = p("(\\d{2,5})\\s*(?:-|to)\\s*(\\d{2,5})\\s*(?:m\\b|metres|meters)");
    private static final Pattern SINGLE = p("(\\d{2,5})\\s*(?:m\\b|metres|meters)");
    private static final Pattern WATER_DEPTH = i("water depth(?: in the area)? is\\s+(?:about|approximately|around)?\\s*([\\d,]+(?:\\s*(?:-|–|to)\\s*[\\d,]+)?\\s*(?:m\\b|metres|meters))");
    private static final Pattern DISCOVERED = i("discovered in (\\d{4})");
    private static final Pattern PDO = i("\\(PDO\\)[^.]*?approved in (?:\\w+ )?(\\d{4})");
    private static final Pattern PDO_PLAIN = i("PDO[^.]*?approved in (?:\\w+ )?(\\d{4})");
    private static final Pattern START = i("production (?:from [^.]*? )?(?:started|commenced|began|start-up was) in (?:\\w+ )?(\\d{4})");
    private static final Pattern START_IN = i("In (?:\\w+ )?(\\d{4}),? (?:the )?(?:test |ordinary )?production(?: from [^.,]*?)? (?:started|commenced|began)");
    private static final Pattern SHUTDOWN = i("(?:production )?(?:ceased|was shut down|shut down|closed down|stopped) in (?:\\w+ )?(\\d{4})");
    private static final Pattern PHASE = p("Phase\\s+(?:I{1,3}V?|IV|V|\\d)\\b");
    private static final Pattern PHASED = i("(multiple|several|a number of) phases|phased development");
    private static final Pattern PRODUCERS = i("\\b([\\w,]+)\\s+(?:horizontal\\s+|multilateral\\s+|oil\\s+|gas\\s+|subsea\\s+|long\\s+)?(?:production|producing|producer)\\s+wells?");
    private static final Pattern INJECTORS = i("\\b([\\w,]+)\\s+(?:horizontal\\s+|water\\s+|gas\\s+|subsea\\s+)?(?:injection|injector)\\s+wells?");
    private static final Pattern SLOTS = i("\\b([\\w,]+)\\s+well slots");
    private static final Pattern RECOVERY = i("recovery factor[^.]*?(\\d{1,2})\\s*(?:per cent|percent|%)");
    private static final Pattern AREA = p("\\bin the ([A-ZÆØÅ][\\w\\-æøå]+(?: [A-ZÆØÅ][\\w\\-æøå]+)?) area\\b");
    private static final Pattern HIGH = p("\\bon (?:the )?([A-ZÆØÅ][\\w\\-æøå]+(?: [A-ZÆØÅ][\\w\\-æøå]+)?) High\\b");
    private static final Pattern KNOWN_AREA = p("\\b(Haltenbanken|Tampen|Utsira High|Halten Terrace|Dønna Terrace|Hammerfest Basin|Viking Graben|Horda Platform|Ekofisk|Sleipner|Balder|Alvheim|Oseberg|Troll|Norne|Heidrun|Gjøa|Snorre|Statfjord) area\\b");
    private static final Pattern NON_HPHT = i("\\b(?:not|non)[ -]?(?:an? )?HPHT\\b");
    private static final Pattern HPHT = i("\\bHPHT\\b|\\bHTHP\\b|high pressure and high temperature|high temperature and high pressure");
    private static final Pattern CLAUSE = i("(?<=[.!?])\\s+|;\\s*|,\\s*while\\s+|\\bwhereas\\b");
    private static final Pattern EXPORT = i("transport|export|pipeline|sent|shipp|tankers?|terminal");
    private static final Pattern GAS = i("\\bgas\\b");
    private static final Pattern LIQUIDS = i("\\boil\\b|\\bcondensate\\b|\\bliquids\\b|\\bNGL\\b");
    private static final String N = "(\\d+(?:\\.\\d+)?)", SPAN = N + "(?:\\s*(?:-|–|to)\\s*" + N + ")?";
    private static final List<Pattern> THICKNESS = List.of(
        i("(?:reservoir|sandstone|net pay|gross thickness)[^.]*?\\b(?:thickness(?: of| is)?|thick(?:ness)?(?: of| is)?)\\s*(?:about |approximately |up to )?" + SPAN + "\\s*(?:metres|meters|m\\b)"),
        i(SPAN + "\\s*(?:metres|meters|m)\\s+thick\\b"));
    private static final Pattern FOOTPRINT = i("(?:reservoir|field)\\s+(?:covers?|extends? over|has an area of)\\s*(?:about |approximately )?" + SPAN + "\\s*(?:km2|km²|square kilometres|square kilometers)");
    private static final Pattern PRESSURE = i("(\\d{2,4})\\s*bar\\b");
    private static final Pattern TEMPERATURE = i("(\\d{2,3})\\s*(?:°\\s*C|degrees? C(?:elsius)?|deg C)");
    private static final Pattern QUALITY = i("(?:reservoir )?quality is (?:generally |mostly |mainly )?((?:very |moderately |relatively )?(?:excellent|very good|good|moderate|poor|variable|varying)(?: to (?:very good|good|moderate|poor))?)");
    private static final Pattern QUALITY_PLAIN = i("\\b(excellent|very good|good|moderate|poor|variable|varying) (?:reservoir )?(?:quality|properties)");

    private static Map<String, Integer> numberWords() {
        var map = new LinkedHashMap<String, Integer>();
        int n = 1;
        for (var w : "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ")) map.put(w, n++);
        return map;
    }

    private static Integer count(String token) {
        token = token.toLowerCase(Locale.ROOT).replace(",", "");
        return token.matches("\\d{1,9}") ? Integer.valueOf(token) : NUMBER_WORDS.get(token);
    }

    private static int[] metres(String fragment) {
        fragment = fragment.replace(",", "").replace('–', '-').replace('—', '-');
        var m = RANGE.matcher(fragment);
        if (m.find()) {
            int a = Integer.parseInt(m.group(1)), b = Integer.parseInt(m.group(2));
            return new int[] {Math.min(a, b), Math.max(a, b)};
        }
        m = SINGLE.matcher(fragment);
        if (m.find()) { int v = Integer.parseInt(m.group(1)); return new int[] {v, v}; }
        return null;
    }

    private static List<String> unique(List<String> items) {
        var seen = new java.util.HashSet<String>();
        return items.stream().filter(v -> seen.add(v.toLowerCase(Locale.ROOT))).toList();
    }

    private static String capitalize(String s) { return s.substring(0, 1).toUpperCase(Locale.ROOT) + s.substring(1).toLowerCase(Locale.ROOT); }

    static List<String> formations(String text) {
        var found = new ArrayList<String>();
        for (var m = FORMATION.matcher(text); m.find(); ) {
            var raw = m.group(1);
            if (raw.contains("Group")) raw = raw.substring(raw.lastIndexOf("Group") + 5);
            var names = new ArrayList<String>();
            for (var part : p(",\\s*|\\s+and\\s+|\\s+").split(raw.strip())) {
                part = part.replaceAll("^[-–,. ]+|[-–,. ]+$", "");
                if (part.isEmpty() || NOT_FORMATION.contains(part.toLowerCase(Locale.ROOT)) || Character.isLowerCase(part.charAt(0))) continue;
                names.add(part);
            }
            found.addAll(names.subList(Math.max(0, names.size() - 6), names.size()));
        }
        for (var m = INTRA.matcher(text); m.find(); ) {
            var name = m.group(1);
            found.add(name.equals(name.toUpperCase(Locale.ROOT)) ? capitalize(name) : name);
        }
        return unique(found);
    }

    static List<String> groups(String text) {
        var found = new ArrayList<String>();
        for (var m = GROUP.matcher(text); m.find(); ) if (!NOT_FORMATION.contains(m.group(1).toLowerCase(Locale.ROOT))) found.add(m.group(1));
        return unique(found);
    }

    static List<String> ages(String text) {
        var found = new ArrayList<String>();
        for (var m = AGE.matcher(text); m.find(); ) {
            var qualifier = m.group(1) == null ? "" : Tables.title(m.group(1).strip()) + " ";
            found.add(qualifier + Tables.title(m.group(2)).replace("Palaeocene", "Paleocene"));
        }
        return unique(found);
    }

    static List<String> lithology(String text) {
        var found = new ArrayList<String>();
        for (var m = LITHOLOGY.matcher(text); m.find(); ) found.add(m.group(1).toLowerCase(Locale.ROOT).replaceAll("s+$", ""));
        return unique(found);
    }

    static double[] reservoirDepth(String text) {
        double low = Double.NaN, high = Double.NaN;
        for (var sentence : SENTENCE.split(text)) {
            if (sentence.toLowerCase(Locale.ROOT).contains("water depth")) continue;
            for (var m = DEPTH.matcher(sentence); m.find(); ) {
                var range = metres(m.group());
                if (range == null || range[0] < 300 || range[0] > 7000) continue;
                low = Double.isNaN(low) ? range[0] : Math.min(low, range[0]);
                high = Double.isNaN(high) ? range[1] : Math.max(high, range[1]);
            }
        }
        return new double[] {low, high};
    }

    private static Double year(Matcher m) { return m.find() ? Double.valueOf(m.group(1)) : null; }

    private static Row years(String text) {
        var out = new Row();
        out.put("discovery_year", year(DISCOVERED.matcher(text)));
        var pdo = year(PDO.matcher(text));
        out.put("pdo_year", pdo != null ? pdo : year(PDO_PLAIN.matcher(text)));
        double start = Double.NaN;
        for (var pattern : List.of(START, START_IN))
            for (var m = pattern.matcher(text); m.find(); ) { double y = Double.parseDouble(m.group(1)); start = Double.isNaN(start) ? y : Math.min(start, y); }
        out.put("production_start_text", start);
        out.put("shutdown_year", year(SHUTDOWN.matcher(text)));
        var phases = new TreeSet<String>();
        for (var m = PHASE.matcher(text); m.find(); ) phases.add(m.group().toUpperCase(Locale.ROOT));
        out.put("development_phases", !phases.isEmpty() ? Double.valueOf(phases.size()) : PHASED.matcher(text).find() ? 2.0 : null);
        return out;
    }

    private static double countWells(Pattern pattern, String text) {
        double total = Double.NaN;
        for (var m = pattern.matcher(text); m.find(); ) {
            var n = count(m.group(1));
            if (n != null && n > 0) total = (Double.isNaN(total) ? 0 : total) + n;
        }
        return total;
    }

    private static List<String> find(String text, Map<String, Pattern> table) {
        return table.entrySet().stream().filter(e -> e.getValue().matcher(text).find()).map(Map.Entry::getKey).toList();
    }

    static String classify(List<String> has) {
        if (has.contains("WAG")) return "WAG";
        if (has.contains("Water injection") && has.contains("Gas injection")) return "Water & gas injection";
        if (has.contains("Water injection")) return "Water injection";
        if (has.contains("Gas injection")) return "Gas injection";
        if (has.contains("Natural water drive")) return "Natural water drive";
        if (has.contains("Pressure depletion") || has.contains("Gas cap expansion") || has.contains("Compaction drive")) return "Pressure depletion";
        return "Not stated";
    }

    /** Prefers the sentence that states how the field *is produced* over any mechanism mentioned elsewhere. */
    static String primaryDrive(String recovery, List<String> mechanisms) {
        var m = PRIMARY.matcher(recovery);
        if (m.find()) {
            var primary = classify(find(m.group(1) != null ? m.group(1) : m.group(2), DRIVES));
            if (!primary.equals("Not stated")) return primary;
        }
        return classify(mechanisms);
    }

    private static String subArea(String text) {
        var m = AREA.matcher(text);
        if (m.find() && !Set.of("same", "surrounding", "southern", "northern").contains(m.group(1).toLowerCase(Locale.ROOT))) return m.group(1);
        m = HIGH.matcher(text);
        if (m.find()) return m.group(1) + " High";
        m = KNOWN_AREA.matcher(text);
        return m.find() ? m.group(1) : null;
    }

    static String hpht(String text) {
        if (NON_HPHT.matcher(text).find()) return "Non-HPHT (stated)";
        return HPHT.matcher(text).find() ? "HPHT (stated)" : "Not stated";
    }

    private static String developmentType(List<String> tags) {
        boolean tieback = tags.contains("Subsea tie-back"), subsea = tieback || tags.contains("Subsea template");
        boolean floating = tags.stream().anyMatch(Set.of("FPSO", "TLP", "Semi-submersible", "Spar / FSU")::contains);
        boolean platform = floating || tags.contains("Fixed platform") || tags.contains("Concrete GBS");
        if (subsea && platform) return "Platform / floating facility + subsea";
        if (subsea) return tieback ? "Subsea tie-back" : "Subsea development";
        if (platform) return floating ? "Floating development" : "Platform development";
        return "Not stated";
    }

    private static String route(String text, Pattern product) {
        var found = Arrays.stream(CLAUSE.split(text)).map(String::strip)
            .filter(c -> EXPORT.matcher(c).find() && product.matcher(c).find()).toList();
        return found.isEmpty() ? null : String.join("; ", found);
    }

    private static String quality(String text) {
        for (var pattern : List.of(QUALITY, QUALITY_PLAIN)) { var m = pattern.matcher(text); if (m.find()) return m.group(1).toLowerCase(Locale.ROOT); }
        return null;
    }

    static Map<String, String> sections(List<Row> descriptions, String field) {
        var out = new LinkedHashMap<String, String>();
        SECTIONS.forEach(s -> out.put(s, ""));
        for (var row : descriptions) {
            if (!field.equals(row.str("fldName")) || row.str("fldDescriptionText") == null) continue;
            var heading = row.str("fldDescriptionHeading", "").toLowerCase(Locale.ROOT);
            for (var s : SECTIONS) if (heading.contains(s.toLowerCase(Locale.ROOT))) out.merge(s, row.str("fldDescriptionText"), (a, b) -> (a + " " + b).strip());
        }
        return out;
    }

    static Row facts(Map<String, String> sections) {
        String reservoir = sections.get("Reservoir"), recovery = sections.get("Recovery strategy"), development = sections.get("Development"), status = sections.get("Status");
        var mechanisms = find(recovery + " " + status, DRIVES);
        var concept = find(development, CONCEPTS);
        var depth = reservoirDepth(reservoir);
        var m = WATER_DEPTH.matcher(development);
        var water = m.find() ? metres(m.group(1)) : null;
        var wellText = (development + " " + recovery + " " + status).replace("\n", " ");
        var factors = new ArrayList<Double>();
        for (var r = RECOVERY.matcher(recovery + " " + status); r.find(); ) factors.add(Double.parseDouble(r.group(1)) / 100);
        var slots = SLOTS.matcher(wellText);
        var fact = Row.of("formations", formations(reservoir), "groups", groups(reservoir), "ages", ages(reservoir), "lithology", lithology(reservoir),
            "depth_min_m", depth[0], "depth_max_m", depth[1], "depth_mid_m", (depth[0] + depth[1]) / 2,
            "water_depth_min_m", water == null ? Double.NaN : water[0], "water_depth_max_m", water == null ? Double.NaN : water[1],
            "hpht", hpht(reservoir).equals("HPHT (stated)"), "hpht_status", hpht(reservoir), "development_type", developmentType(concept),
            "gas_export_route", route(sections.get("Transport"), GAS), "liquids_export_route", route(sections.get("Transport"), LIQUIDS),
            "pressure_bar_text", year(PRESSURE.matcher(reservoir)), "temperature_c_text", year(TEMPERATURE.matcher(reservoir)),
            "mechanisms", mechanisms, "drainage_strategy", primaryDrive(recovery, mechanisms), "gas_lift", mechanisms.contains("Gas lift"),
            "concept", concept, "sub_area", subArea(development),
            "producers_text", countWells(PRODUCERS, wellText), "injectors_text", countWells(INJECTORS, wellText),
            "well_slots_text", slots.find() ? count(slots.group(1)) : null,
            "rf_initial_text", factors.size() > 1 ? factors.getFirst() : null, "rf_expected_text", factors.isEmpty() ? null : factors.getLast(),
            "reservoir_quality", quality(reservoir));
        fact.putAll(years(development + " " + status));
        for (var pattern : THICKNESS) {
            var t = pattern.matcher(reservoir);
            if (!t.find()) continue;
            double low = Double.parseDouble(t.group(1)), high = t.group(2) == null ? low : Double.parseDouble(t.group(2));
            fact.with("reservoir_thickness_min_m", Math.min(low, high)).with("reservoir_thickness_max_m", Math.max(low, high)).with("reservoir_thickness_evidence", t.group());
            break;
        }
        var f = FOOTPRINT.matcher(reservoir);
        if (f.find()) {
            double low = Double.parseDouble(f.group(1)), high = f.group(2) == null ? low : Double.parseDouble(f.group(2));
            fact.with("reservoir_footprint_min_km2", Math.min(low, high)).with("reservoir_footprint_max_km2", Math.max(low, high));
        }
        for (var pair : Map.of("main_formation", "formations", "main_group", "groups", "main_age", "ages", "main_lithology", "lithology").entrySet()) {
            var list = fact.list(pair.getValue());
            fact.put(pair.getKey(), list.isEmpty() ? null : list.getFirst());
        }
        return fact;
    }

    static Map<String, Row> table(List<Row> descriptions) {
        var out = new LinkedHashMap<String, Row>();
        Tables.group(descriptions, "fldName").forEach((field, rows) -> out.put(field, facts(sections(rows, field))));
        return out;
    }
}
