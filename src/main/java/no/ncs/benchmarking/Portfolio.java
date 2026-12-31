package no.ncs.benchmarking;

import static no.ncs.benchmarking.Investments.BOE;
import static no.ncs.benchmarking.Tables.*;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

/** Current published equity applied to all years. A portfolio restatement, not historical company accounts. */
final class Portfolio {
    private Portfolio() {}

    static final String NCS_EQUITY = "https://factpages.sodir.no/en/field/TableView/Licensees";
    private static final List<String> VOLUMES = List.of("oil", "gas", "condensate", "ngl", "oe");
    private static final Map<String, String> REGIONS = Map.of("NNS", "Northern North Sea", "CNS", "Central North Sea", "SNS", "Southern North Sea", "Irish_Sea", "Irish Sea", "WOS", "West of Shetland");

    static List<Row> ncsEquity(List<Row> raw, LocalDate day) {
        var out = new ArrayList<Row>();
        for (var r : raw) {
            boolean active = true;
            for (var c : List.of("fldOwnerFrom", "fldOwnerTo", "fldLicenseeFrom", "fldLicenseeTo")) {
                var text = r.str(c);
                var date = Sodir.date(text);
                if (text != null && !text.isBlank() && date == null) throw new IllegalArgumentException("SODIR " + c + " contains invalid ownership dates.");
                active &= c.endsWith("From") ? date != null && !date.isAfter(day) : date == null || !date.isBefore(day);
            }
            if (!active) continue;
            if (r.str("cmpNpdidCompany") == null) throw new IllegalArgumentException("SODIR equity records have missing company identifiers.");
            out.add(Row.of("fldName", "NCS::" + r.str("fldName").strip().toUpperCase(Locale.ROOT), "company", "NCS::" + r.str("cmpNpdidCompany"), "company_name", r.str("cmpLongName", "Unnamed licensee").strip(),
                "share", r.num("fldCompanyShare") / 100, "equity_source", NCS_EQUITY, "snapshot_date", day.toString()));
        }
        return out;
    }

    static List<Row> ukEquity(List<Row> features, LocalDate day) {
        var out = new ArrayList<Row>();
        for (var f : features) {
            var a = (Row) f.get("attributes");
            for (int i = 1; i <= 20; i++) {
                var s = i == 1 ? "" : Integer.toString(i);
                var company = a.str("CURRLIC" + s, "").strip();
                double pct = a.num("EQUITY" + s);
                if (company.isEmpty() && (Double.isNaN(pct) || pct == 0)) continue;
                out.add(Row.of("fldName", Nsta.key(a.str("FIELDNAME")), "company", "UKCS::" + company.toUpperCase(Locale.ROOT), "company_name", company.isEmpty() ? "Unnamed licensee" : company,
                    "share", company.isEmpty() ? Double.NaN : pct / 100, "equity_source", Nsta.FIELDS, "snapshot_date", day.toString()));
            }
        }
        return out;
    }

    record Checked(List<Row> valid, Map<String, Row> diagnostics) {}

    /** Partial totals stay partial. Invalid, duplicate or over-allocated interests exclude the field with a reason. */
    static Checked validate(List<Row> equity, Iterable<String> fields) {
        var byField = group(equity, "fldName");
        var valid = new ArrayList<Row>();
        var diagnostics = new LinkedHashMap<String, Row>();
        for (var field : fields) {
            var rows = byField.getOrDefault(field, List.of());
            double total = sum(rows, "share");
            var reason = "";
            if (rows.isEmpty()) reason = "No current field equity records";
            else if (rows.stream().anyMatch(r -> !(r.num("share") > 0 && r.num("share") <= 1))) reason = "Missing, zero or invalid licensee percentage";
            else if (rows.stream().map(r -> r.str("company")).distinct().count() < rows.size()) reason = "Duplicate company interests require review";
            else if (total > 1.000001) reason = "Reported shares exceed 100%; no allocation used";
            else valid.addAll(rows);
            boolean ok = reason.isEmpty();
            diagnostics.put(field, Row.of("reported_share_pct", 100 * total, "allocated_share_pct", ok ? 100 * total : 0.0, "unallocated_share_pct", ok ? Math.max(0, 100 * (1 - total)) : 100.0,
                "ownership_status", !ok ? reason : total < 0.999999 ? "Partial published equity; no renormalisation" : "Allocated as published"));
        }
        return new Checked(valid, diagnostics);
    }

    static Map<String, String> ukRegions(List<Row> features, List<Row> regions) {
        var out = new HashMap<String, String>();
        for (var f : features) {
            var found = new ArrayList<String>();
            boolean located = f.get("centroid") instanceof Row c && c.has("x") && c.has("y");
            if (located) for (var region : regions) {
                var url = ((Row) region.get("attributes")).str("LINKTOPROD", "");
                var c = (Row) f.get("centroid");
                REGIONS.forEach((suffix, label) -> { if (url.endsWith("_" + suffix + ".pdf") && inside(c.num("x"), c.num("y"), Json.array(((Row) region.get("geometry")).get("rings")))) found.add(label); });
            }
            out.put(Nsta.key(((Row) f.get("attributes")).str("FIELDNAME")), !located ? "Unclassified UK region" : found.size() == 1 ? found.getFirst() : "Unclassified / overlapping UK map regions");
        }
        return out;
    }

    private static boolean inside(double x, double y, List<?> rings) {
        boolean in = false;
        for (var ring : rings) {
            var points = Json.array(ring);
            for (int i = 1; i < points.size(); i++) {
                List<?> a = Json.array(points.get(i - 1)), b = Json.array(points.get(i));
                double x1 = Row.toNumber(a.get(0)), y1 = Row.toNumber(a.get(1)), x2 = Row.toNumber(b.get(0)), y2 = Row.toNumber(b.get(1));
                if (y1 > y != y2 > y && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) in = !in;
            }
        }
        return in;
    }

    /** One row per field-year that has production or cost. */
    static List<Row> history(List<Row> yearly, List<Row> costs, Map<String, Row> fields, int currentYear) {
        var merged = new TreeMap<String, TreeMap<Integer, Row>>();
        for (var r : yearly) {
            if (r.num("year") >= currentYear || !fields.containsKey(r.str("fldName"))) continue;
            var row = Row.of("fldName", r.str("fldName"), "year", (int) r.num("year"));
            for (var v : VOLUMES) row.put(v, r.num(v));
            if (merged.computeIfAbsent(r.str("fldName"), k -> new TreeMap<>()).put((int) r.num("year"), row) != null) throw new IllegalArgumentException("Portfolio production contains duplicate field-year records.");
        }
        for (var r : costs) if (fields.containsKey(r.str("fldName")))
            merged.computeIfAbsent(r.str("fldName"), k -> new TreeMap<>()).computeIfAbsent((int) r.num("year"), y -> {
                var row = Row.of("fldName", r.str("fldName"), "year", y);
                for (var v : VOLUMES) row.put(v, Double.NaN);
                return row;
            }).put("nominal_mnok", r.num("nominal_mnok"));
        var out = new ArrayList<Row>();
        merged.forEach((field, years) -> years.values().forEach(r -> {
            r.putIfAbsent("nominal_mnok", Double.NaN);
            r.with("production_mboe", r.num("oe") * BOE).with("oil_mmbbl", r.num("oil") * BOE).putAll(fields.get(field));
            out.add(r);
        }));
        return out;
    }

    static List<Row> allocate(List<Row> rows, List<Row> equity) {
        var byField = group(equity, "fldName");
        var out = new ArrayList<Row>();
        for (var r : rows) for (var e : byField.getOrDefault(r.str("fldName"), List.of())) {
            var row = new Row(r);
            row.putAll(e);
            for (var c : List.of("oil", "gas", "condensate", "ngl", "oe", "production_mboe", "oil_mmbbl", "nominal_mnok")) if (r.containsKey(c)) row.put(c, r.num(c) * e.num("share"));
            out.add(row);
        }
        return out;
    }

    private static final List<String> TOTALS = List.of("production_mboe", "oil_mmbbl", "oil", "gas", "condensate", "ngl", "oe", "nominal_mnok", "matched_capex_mnok", "matched_production_mboe");

    private static Row totals(Row target, List<Row> rows) {
        for (var c : TOTALS) target.put(c, sum(rows, c));
        return target.with("capex_nok_boe", ratio(target.num("matched_capex_mnok"), target.num("matched_production_mboe")));
    }

    private static int fields(List<Row> rows, String column) { return (int) rows.stream().filter(r -> r.has(column)).map(r -> r.str("fldName")).distinct().count(); }

    /** CAPEX intensity is a ratio of sums over identical field-years, never a mean of field ratios. */
    static List<Row> annual(List<Row> ledger, List<Row> equity) {
        var expected = new HashMap<String, Integer>();
        group(equity, "company").forEach((c, rows) -> expected.put(c, (int) rows.stream().map(r -> r.str("fldName")).distinct().count()));
        var out = new ArrayList<Row>();
        group(ledger, "company").forEach((company, rows) -> {
            var byYear = new TreeMap<Integer, List<Row>>();
            for (var r : rows) {
                boolean paired = r.num("production_mboe") >= 0 && r.has("nominal_mnok");
                r.with("matched_capex_mnok", paired ? r.num("nominal_mnok") : Double.NaN).with("matched_production_mboe", paired ? r.num("production_mboe") : Double.NaN);
                byYear.computeIfAbsent((int) r.num("year"), k -> new ArrayList<>()).add(r);
            }
            byYear.forEach((year, part) -> {
                int n = expected.get(company), produced = fields(part, "production_mboe"), matched = fields(part, "matched_capex_mnok");
                out.add(totals(Row.of("company", company, "company_name", rows.getFirst().str("company_name"), "year", year), part)
                    .with("fields_with_production", produced).with("fields_with_capex", fields(part, "nominal_mnok")).with("matched_fields", matched).with("selected_equity_fields", n)
                    .with("production_field_coverage_pct", 100.0 * produced / n).with("matched_field_coverage_pct", 100.0 * matched / n));
            });
        });
        return out;
    }

    static List<Row> summary(List<Row> annual) {
        var out = new ArrayList<Row>();
        group(annual, "company").forEach((company, rows) -> out.add(totals(Row.of("company", company, "company_name", rows.getFirst().str("company_name")), rows)));
        out.sort(Comparator.comparingDouble((Row r) -> r.has("production_mboe") ? -r.num("production_mboe") : Double.MAX_VALUE));
        for (var r : out) r.put("production_rank", r.has("production_mboe") ? 1 + out.stream().filter(o -> o.num("production_mboe") > r.num("production_mboe")).count() : null);
        return out;
    }

    // ------------------------------------------------------------------ forecasts

    static List<Row> parseForecasts(Upload file, Map<String, Row> fields, int cutoff, int horizon) {
        var raw = lowerHeaders(upload(file, false));
        if (raw.isEmpty() || !raw.getFirst().keySet().containsAll(List.of("country", "field", "year", "oil", "gas", "condensate")))
            throw new IllegalArgumentException("The forecast needs country, field, year, oil, gas and condensate columns; NCS also needs ngl.");
        var years = new TreeMap<String, TreeSet<Integer>>();
        var out = new ArrayList<Row>();
        for (var r : raw) {
            var key = r.str("country", "").strip().toUpperCase(Locale.ROOT) + "::" + r.str("field", "").strip().toUpperCase(Locale.ROOT);
            if (!fields.containsKey(key)) throw new IllegalArgumentException("Unknown field in the forecast file: " + key.replace("::", " ") + ".");
            for (var c : List.of("year", "oil", "gas", "condensate")) if (!(r.num(c) >= 0) || Double.isInfinite(r.num(c))) throw new IllegalArgumentException("Forecast " + c + " must be finite, non-negative and not blank.");
            boolean ncs = key.startsWith("NCS::");
            double ngl = r.num("ngl"), year = r.num("year");
            if (ncs && !(ngl >= 0 && Double.isFinite(ngl))) throw new IllegalArgumentException("Every NCS forecast year needs a non-negative ngl volume.");
            if (!ncs && r.has("ngl")) throw new IllegalArgumentException("UK forecasts must leave ngl blank, because separate UK NGL is not reported.");
            if (year != Math.rint(year) || !years.computeIfAbsent(key, k -> new TreeSet<>()).add((int) year)) throw new IllegalArgumentException("Forecasts need unique whole years per field.");
            out.add(Row.of("fldName", key, "year", (int) year, "oil", r.num("oil"), "gas", r.num("gas"), "condensate", r.num("condensate"), "ngl", ngl,
                "oe", r.num("oil") + r.num("gas") + r.num("condensate") + (ncs ? 1.9 * ngl : 0), "method", "Uploaded field forecast"));
        }
        years.forEach((field, set) -> {
            if (set.size() != horizon || set.first() != cutoff + 1 || set.last() != cutoff + horizon)
                throw new IllegalArgumentException(field.replace("::", " ") + ": the file must cover every year from " + (cutoff + 1) + " to " + (cutoff + horizon) + ". Use explicit zeros after shutdown.");
        });
        return out;
    }

    record Forecast(List<Row> rows, Map<String, Row> diagnostics) {}

    static Forecast forecast(List<Row> history, Map<String, Row> fields, int cutoff, int horizon, List<Row> overrides, String phase) {
        var byField = group(history, "fldName");
        var uploads = group(overrides, "fldName");
        var out = new ArrayList<Row>();
        var diagnostics = new LinkedHashMap<String, Row>();
        fields.forEach((field, meta) -> {
            var diagnostic = Row.of("forecast_status", "Included", "method", "Uploaded field forecast", "forecast_detail", "Complete horizon overrides fitted forecast");
            try {
                boolean uk = "UKCS".equals(meta.str("country"));
                var future = uploads.get(field);
                if (future == null) {
                    var data = byField.getOrDefault(field, List.of()).stream().filter(r -> r.num("year") <= cutoff).toList();
                    if (data.isEmpty()) throw new IllegalArgumentException("No production history at the selected cutoff");
                    var window = data.stream().filter(r -> r.num("year") >= cutoff - 4).map(r -> {
                        var row = Row.of("year", r.get("year"), "oil", r.num("oil"), "gas", r.num("gas"), "condensate", r.num("condensate"));
                        return uk ? row : row.with("ngl", r.num("ngl"));
                    }).toList();
                    var fit = Economics.fit(window, cutoff, horizon, phase);
                    var main = fit.diagnostics().stream().filter(d -> fit.phase().equals(d.str("product"))).findFirst().orElseThrow();
                    var method = "Fitted main phase; fixed product ratios";
                    diagnostic.with("method", method).with("forecast_detail", String.format(Locale.UK, "%s; annual effective decline %.2f%%; %d observations", fit.phase(), main.num("effective_decline_pct"), (int) main.num("observations")));
                    future = fit.forecast();
                    for (var r : future) { r.put("method", method); if (uk) r.put("ngl", Double.NaN); }
                }
                for (var r : future) {
                    var row = Row.of("fldName", field);
                    row.putAll(r);
                    row.with("production_mboe", r.num("oe") * BOE).with("oil_mmbbl", r.num("oil") * BOE).putAll(meta);
                    out.add(row);
                }
            } catch (IllegalArgumentException e) { diagnostic.with("forecast_status", "Excluded").with("method", "Not forecast").with("forecast_detail", e.getMessage()); }
            diagnostics.put(field, diagnostic);
        });
        return new Forecast(out, diagnostics);
    }

    /** Company totals; the index uses cutoff production from exactly the forecast field set. */
    static List<Row> companies(List<Row> ledger, List<Row> history, List<Row> equity, int cutoff) {
        var at = group(allocate(history.stream().filter(r -> r.num("year") == cutoff).toList(), equity), "company");
        var forecastFields = new HashSet<String>();
        ledger.forEach(r -> forecastFields.add(r.str("fldName")));
        var out = new ArrayList<Row>();
        group(ledger, "company").forEach((company, rows) -> {
            var base = at.getOrDefault(company, List.of()).stream().filter(r -> forecastFields.contains(r.str("fldName"))).toList();
            int expected = fields(rows, "year");
            double matched = fields(base, "production_mboe") == expected ? sum(base, "production_mboe") : Double.NaN, reported = sum(at.getOrDefault(company, List.of()), "production_mboe");
            var byYear = new TreeMap<Integer, List<Row>>();
            rows.forEach(r -> byYear.computeIfAbsent((int) r.num("year"), k -> new ArrayList<>()).add(r));
            byYear.forEach((year, part) -> {
                double p = sum(part, "production_mboe");
                out.add(Row.of("company", company, "company_name", rows.getFirst().str("company_name"), "year", year, "production_mboe", p, "oil_mmbbl", sum(part, "oil_mmbbl"),
                    "matched_cutoff_mboe", matched, "reported_cutoff_mboe", reported, "forecast_baseline_coverage_pct", 100 * ratio(matched, reported), "forecast_field_count", expected, "production_index", 100 * ratio(p, matched)));
            });
        });
        return out;
    }
}
