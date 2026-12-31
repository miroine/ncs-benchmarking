package no.ncs.benchmarking;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One table row: ordered column → value. Missing values are null or NaN and are never turned into zero. */
final class Row extends LinkedHashMap<String, Object> {
    Row() {}
    Row(Map<String, ?> other) { super(other); }

    static Row of(Object... pairs) {
        var row = new Row();
        for (int i = 0; i < pairs.length; i += 2) row.put((String) pairs[i], pairs[i + 1]);
        return row;
    }

    Row with(String key, Object value) { put(key, value); return this; }

    double num(String key) { return toNumber(get(key)); }

    boolean has(String key) { return !missing(get(key)); }

    String str(String key) {
        var value = get(key);
        if (missing(value)) return null;
        return value instanceof Double d && d == Math.rint(d) && Math.abs(d) < 1e15 ? Long.toString(d.longValue()) : value.toString();
    }

    String str(String key, String fallback) { var value = str(key); return value == null ? fallback : value; }

    @SuppressWarnings("unchecked")
    List<String> list(String key) { return get(key) instanceof List<?> l ? (List<String>) l : List.of(); }

    static boolean missing(Object value) { return value == null || value instanceof Double d && d.isNaN(); }

    static double toNumber(Object value) {
        return switch (value) {
            case null -> Double.NaN;
            case Number n -> n.doubleValue();
            case String s -> parse(s);
            default -> Double.NaN;
        };
    }

    private static double parse(String text) {
        text = text.strip();
        if (text.isEmpty() || "0123456789+-.".indexOf(text.charAt(0)) < 0) return Double.NaN;
        char last = text.charAt(text.length() - 1);
        if (!Character.isDigit(last) && last != '.') return Double.NaN;
        try { return Double.parseDouble(text); } catch (NumberFormatException e) { return Double.NaN; }
    }
}
