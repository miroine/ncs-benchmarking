package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Source-linked reservoir and fluid observations. Conflicting values stay side by side; gaps are never filled. */
final class Reservoir {
    private Reservoir() {}

    static final List<String> REQUIRED = List.of("field", "parameter", "value_min", "unit", "reservoir", "conditions", "source_title", "source_url", "source_locator");
    private static final List<String> COLUMNS = List.of("field", "parameter", "value_min", "value_max", "unit", "reservoir", "conditions", "evidence_status",
        "source_title", "source_url", "evidence_url", "source_locator", "reviewed_date", "dataset", "quality", "well");
    private static final Pattern URL = Pattern.compile("https://[^\\s/]+\\.[^\\s]+");
    private static final Pattern LINK = Pattern.compile("https://[^\\s;]+");

    static List<Row> parseUpload(Tables.Upload file, Set<String> known) {
        var rows = Tables.lowerHeaders(Tables.upload(file, true));
        if (rows.isEmpty() || !rows.getFirst().keySet().containsAll(REQUIRED)) throw new IllegalArgumentException("The table must include: " + String.join(", ", REQUIRED) + ".");
        var out = new ArrayList<Row>();
        for (var r : rows) {
            var row = new Row();
            for (var c : COLUMNS) row.put(c, r.str(c, "").strip());
            for (var c : REQUIRED) {
                if (row.str(c).isEmpty()) throw new IllegalArgumentException("Uploaded observations have a blank " + c + ".");
                if (row.str(c).startsWith("REPLACE with")) throw new IllegalArgumentException("Replace the template placeholders with your source observations.");
            }
            row.put("field", row.str("field").toUpperCase(Locale.ROOT));
            if (!known.contains(row.str("field"))) throw new IllegalArgumentException("Unknown field name: " + row.str("field") + ".");
            if (row.str("evidence_url").isEmpty()) row.put("evidence_url", row.str("source_url"));
            if (!URL.matcher(row.str("source_url")).matches() || !URL.matcher(row.str("evidence_url")).matches())
                throw new IllegalArgumentException("Each observation needs a valid HTTPS source URL.");
            if (Set.of("nan", "inf", "-inf", "infinity", "-infinity").contains(row.str("value_min").toLowerCase(Locale.ROOT)))
                throw new IllegalArgumentException("Observations must not contain NaN or infinite values.");
            double low = row.num("value_min"), high = row.num("value_max");
            if (!row.str("value_max").isEmpty() && !(high >= low && Double.isFinite(high))) throw new IllegalArgumentException("Ranges need ordered, finite value_min and value_max.");
            out.add(row.with("evidence_status", "User supplied; source context provided, not independently verified").with("dataset", "User observations").with("quality", "User supplied"));
        }
        return out;
    }

    private static final class Collector {
        final String field, url;
        final LinkedHashSet<Row> rows = new LinkedHashSet<>();
        Collector(String field, String url) { this.field = field; this.url = url; }

        void add(String parameter, Object low, Object high, String unit, String reservoir, String conditions, String dataset, String quality, String source, String locator, String well, String status) {
            if (Row.missing(low) || "".equals(low) || quality.equals("Source-backed") && source.isEmpty()) return;
            rows.add(Row.of("field", field, "parameter", parameter, "value_min", low, "value_max", Row.missing(high) ? "" : high, "unit", unit, "reservoir", reservoir,
                "conditions", conditions, "evidence_status", status, "source_title", dataset, "source_url", source, "evidence_url", source, "source_locator", locator,
                "reviewed_date", "", "dataset", dataset, "quality", quality, "well", well));
        }

        void text(String parameter, Object low, Object high, String unit, String interval, String conditions, String locator) {
            add(parameter, low, high, unit, interval, conditions, "SODIR description", "Source-backed", url, locator, "", "Official source; extracted, not independently measured");
        }
    }

    static List<Row> combine(String field, List<Row> overview, Row fact, List<Row> user, List<Row> ptUser, List<Row> wells, List<Row> tops, Row outline, String text) {
        var name = field.strip().toUpperCase(Locale.ROOT);
        var identity = overview.stream().filter(r -> name.equals(r.str("fldName", "").strip().toUpperCase(Locale.ROOT))).reduce((a, b) -> b)
            .orElseThrow(() -> new IllegalArgumentException("This field is not in the SODIR field list."));
        double id = identity.num("fldNpdidField");
        var out = new Collector(name, id > 0 ? "https://factpages.sodir.no/en/field/pageview/all/" + (long) id : "");
        var rule = "Reservoir description; rule-based extraction";
        var scope = "Field-description scope; check source for interval, datum and original/current conditions.";
        var interval = java.util.stream.Stream.concat(fact.list("formations").stream(), fact.list("groups").stream()).collect(Collectors.joining("; "));
        for (var p : List.of(new String[] {"Reservoir depth", "depth_min_m", "depth_max_m", "m"}, new String[] {"Water depth", "water_depth_min_m", "water_depth_max_m", "m"},
            new String[] {"Reservoir thickness (text)", "reservoir_thickness_min_m", "reservoir_thickness_max_m", "m"}, new String[] {"Reservoir footprint (text)", "reservoir_footprint_min_km2", "reservoir_footprint_max_km2", "km2"},
            new String[] {"Pressure (text)", "pressure_bar_text", "pressure_bar_text", "bar"}, new String[] {"Temperature (text)", "temperature_c_text", "temperature_c_text", "degC"}))
            out.text(p[0], fact.get(p[1]), fact.get(p[2]), p[3], interval, scope, rule);
        for (var p : List.of(new String[] {"Producing formations", "formations"}, new String[] {"Reservoir groups", "groups"}, new String[] {"Lithology", "lithology"},
            new String[] {"Reservoir quality (text)", "reservoir_quality"}, new String[] {"Drainage strategy", "drainage_strategy"}, new String[] {"HPHT statement", "hpht_status"})) {
            var value = fact.get(p[1]) instanceof List<?> ? String.join("; ", fact.list(p[1])) : fact.str(p[1], "");
            if (!Set.of("", "Not stated", "Unknown").contains(value)) out.text(p[0], value, null, "", interval, scope, rule);
        }
        out.add("Hydrocarbon type", identity.str("fldHcType"), null, "", "", "SODIR field classification; not a fluid composition/PVT measurement.", "SODIR field table", "Source-backed", out.url, "fldHcType", "", "Official source; extracted, not independently measured");
        for (var p : List.of(new String[] {"Porosity", "porosity", "(?:%|percent|per cent)", "%"}, new String[] {"Permeability", "permeability", "(?:mD\\b|millidarc(?:y|ies)\\b)", "mD"},
            new String[] {"Fluid viscosity", "viscosity", "(?:cP\\b|centipoise\\b)", "cP"}, new String[] {"Fluid density", "density", "kg\\s*/\\s*m(?:3|³)", "kg/m3"})) {
            var m = Pattern.compile("\\b" + p[1] + "\\b[^.\\d;]{0,50}(\\d+(?:\\.\\d+)?)\\s*(?:[-–]\\s*(\\d+(?:\\.\\d+)?))?\\s*" + p[2], Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE).matcher(text);
            while (m.find()) {
                double low = Double.parseDouble(m.group(1)), high = m.group(2) == null ? low : Double.parseDouble(m.group(2));
                if (high < low || p[0].equals("Porosity") && high > 100) continue;
                out.text(p[0], low, high, p[3], interval, scope + " Text clause: " + m.group(), "Reservoir description; explicit numerical clause: " + m.group());
            }
        }
        for (var r : Tables.csv(Web.resource("/data/reservoir_parameters.csv"), ',', true)) {
            if (!name.equals(r.str("field", "").toUpperCase(Locale.ROOT))) continue;
            var evidence = r.str("evidence_status", "").toLowerCase(Locale.ROOT);
            boolean open = List.of("provisional", "unverified", "reference only").stream().anyMatch(evidence::contains);
            out.rows.add(new Row(r).with("dataset", "Registered literature").with("quality", open ? "Provisional / unverified" : "Source-backed").with("well", ""));
        }
        for (var pass : List.of(false, true)) for (var r : pass ? ptUser : Pressure.curated()) {
            if (!name.equals(r.str("field"))) continue;
            var link = LINK.matcher(r.str("source", ""));
            var source = link.find() ? link.group() : "";
            var confidence = r.str("confidence", "").toLowerCase(Locale.ROOT);
            var quality = pass ? "User supplied" : Set.of("unverified", "indexed excerpt", "estimate").contains(confidence) || source.isEmpty() ? "Provisional / unverified" : "Source-backed";
            for (var p : List.of(new String[] {"Pressure (P/T table)", "pressure_bar", "bar"}, new String[] {"Temperature (P/T table)", "temperature_c", "degC"}))
                out.add(p[0], r.get(p[1]), null, p[2], r.str("formation", ""), "P/T table observation; datum depth " + r.str("datum_depth_m", "not given") + " m; regime " + r.str("regime", "not given") + "; verify datum and date.",
                    pass ? "User P/T upload" : "Existing P/T table", quality, source, r.str("source", ""), "", confidence + "; source: " + r.str("source", "not given"));
        }
        var estimate = Pressure.estimate(fact.num("depth_mid_m"), fact.num("water_depth_min_m"));
        var model = "Depth-based hydrostatic/geothermal screening estimate, NOT measured. No pressure estimate for stated HPHT.";
        if (!Boolean.TRUE.equals(fact.get("hpht"))) out.add("Pressure estimate", estimate[0], null, "bar", "", model, "Depth-based model", "Estimate", out.url, "0.101 bar/m hydrostatic gradient", "", "Estimate, not a sourced reservoir measurement");
        out.add("Temperature estimate", estimate[1], null, "degC", "", model, "Depth-based model", "Estimate", out.url, "4 °C + 35 °C/km of sediment", "", "Estimate, not a sourced reservoir measurement");
        if (outline != null) out.add("Field-outline footprint proxy", outline.get("outline_area_km2"), null, "km2", "", "WGS84 ellipsoidal net field-polygon area; not net reservoir or drainage area.",
            "SODIR field geometry", "Source-backed", Geo.FIELD_LAYER, "Field polygon geometry; computed geodesic area", "", "Official source; extracted, not independently measured");
        var mine = wells.stream().filter(w -> name.equals(w.str("wlbField"))).map(w -> w.str("wlbWellboreName")).collect(Collectors.toSet());
        for (var t : tops) {
            double top = t.num("lsuTopDepth"), bottom = t.num("lsuBottomDepth");
            if (!mine.contains(t.str("wlbName")) || !(bottom > top && top >= 0)) continue;
            out.add("Formation interval (MD), not net pay", top, bottom, "m MD RKB", t.str("lsuName", ""), "Well-specific lithostratigraphic interval, NOT producing thickness or true vertical thickness.",
                "SODIR formation tops", "Source-backed", Web.sodirUrl("wellbore_formation_top"), "wellbore_formation_top: lsuTopDepth / lsuBottomDepth", t.str("wlbName"), "Official source; extracted, not independently measured");
        }
        user.stream().filter(r -> name.equals(r.str("field"))).forEach(out.rows::add);
        return List.copyOf(out.rows);
    }

    static List<String> gaps(List<Row> observations) {
        var backed = observations.stream().filter(r -> Set.of("Source-backed", "User supplied").contains(r.str("quality"))).toList();
        var numeric = backed.stream().filter(r -> r.has("value_min") && !Double.isNaN(r.num("value_min"))).map(r -> r.str("parameter").toLowerCase(Locale.ROOT)).toList();
        var out = new ArrayList<String>();
        for (var p : List.of(new String[] {"numeric porosity", "porosity"}, new String[] {"numeric permeability", "permeability"}, new String[] {"viscosity", "viscosity"}, new String[] {"density/API", "density|api gravity"},
            new String[] {"formation volume factor", "formation volume|formation.*factor"}, new String[] {"bubble/dew point", "bubble|dew.point"}, new String[] {"Z-factor", "z.factor"}))
            if (numeric.stream().noneMatch(v -> Pattern.compile(p[1]).matcher(v).find())) out.add(p[0]);
        if (backed.stream().noneMatch(r -> r.str("parameter").toLowerCase(Locale.ROOT).contains("composition"))) out.add("fluid composition");
        return out;
    }

    static List<Row> coverage(List<Row> observations) {
        return observations.stream().collect(Collectors.groupingBy(r -> r.str("dataset") + "|" + r.str("quality"), java.util.TreeMap::new, Collectors.toList())).values().stream()
            .map(g -> Row.of("dataset", g.getFirst().str("dataset"), "quality", g.getFirst().str("quality"), "observations", g.size(), "fields", g.stream().map(r -> r.str("field")).distinct().count())).toList();
    }
}
