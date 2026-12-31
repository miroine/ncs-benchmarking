package no.ncs.benchmarking;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Small strict JSON reader/writer, so the application needs no third-party libraries. */
final class Json {
    private final String text;
    private int at;

    private Json(String text) { this.text = text; }

    static Object parse(String text) {
        var json = new Json(text);
        var value = json.value(0);
        json.space();
        if (json.at != text.length()) throw json.error();
        return value;
    }

    static Row object(String text) {
        if (parse(text) instanceof Row row) return row;
        throw new IllegalArgumentException("Expected a JSON object.");
    }

    private IllegalArgumentException error() { return new IllegalArgumentException("Invalid JSON at position " + at + "."); }

    private void space() { while (at < text.length() && text.charAt(at) <= ' ') at++; }

    private char next() { if (at >= text.length()) throw error(); return text.charAt(at++); }

    private Object value(int depth) {
        if (depth > 100) throw error();
        space();
        char c = next();
        switch (c) {
            case '{' -> {
                var row = new Row();
                space();
                if (at < text.length() && text.charAt(at) == '}') { at++; return row; }
                while (true) {
                    space();
                    if (next() != '"') throw error();
                    var key = string();
                    space();
                    if (next() != ':') throw error();
                    row.put(key, value(depth + 1));
                    space();
                    char d = next();
                    if (d == '}') return row;
                    if (d != ',') throw error();
                }
            }
            case '[' -> {
                var list = new ArrayList<Object>();
                space();
                if (at < text.length() && text.charAt(at) == ']') { at++; return list; }
                while (true) {
                    list.add(value(depth + 1));
                    space();
                    char d = next();
                    if (d == ']') return list;
                    if (d != ',') throw error();
                }
            }
            case '"' -> { return string(); }
            case 't' -> { return word("rue", Boolean.TRUE); }
            case 'f' -> { return word("alse", Boolean.FALSE); }
            case 'n' -> { return word("ull", null); }
            default -> {
                int start = at - 1;
                while (at < text.length() && "+-.eE0123456789".indexOf(text.charAt(at)) >= 0) at++;
                try { return Double.valueOf(text.substring(start, at)); } catch (NumberFormatException e) { throw error(); }
            }
        }
    }

    private Object word(String rest, Object value) {
        if (!text.startsWith(rest, at)) throw error();
        at += rest.length();
        return value;
    }

    private String string() {
        var out = new StringBuilder();
        while (true) {
            char c = next();
            if (c == '"') return out.toString();
            if (c != '\\') { out.append(c); continue; }
            char e = next();
            switch (e) {
                case 'n' -> out.append('\n');
                case 't' -> out.append('\t');
                case 'r' -> out.append('\r');
                case 'b' -> out.append('\b');
                case 'f' -> out.append('\f');
                case 'u' -> {
                    if (at + 4 > text.length()) throw error();
                    try { out.append((char) Integer.parseInt(text.substring(at, at + 4), 16)); } catch (NumberFormatException x) { throw error(); }
                    at += 4;
                }
                case '"', '\\', '/' -> out.append(e);
                default -> throw error();
            }
        }
    }

    static String write(Object value) { var out = new StringBuilder(4096); write(value, out); return out.toString(); }

    private static void write(Object value, StringBuilder out) {
        switch (value) {
            case null -> out.append("null");
            case Map<?, ?> map -> {
                out.append('{');
                boolean first = true;
                for (var e : map.entrySet()) {
                    if (!first) out.append(',');
                    first = false;
                    quote(String.valueOf(e.getKey()), out);
                    out.append(':');
                    write(e.getValue(), out);
                }
                out.append('}');
            }
            case Iterable<?> items -> {
                out.append('[');
                boolean first = true;
                for (var item : items) { if (!first) out.append(','); first = false; write(item, out); }
                out.append(']');
            }
            case double[] items -> write(java.util.Arrays.stream(items).boxed().toList(), out);
            case Boolean b -> out.append(b);
            case Integer i -> out.append(i);
            case Long l -> out.append(l);
            case Number n -> {
                double d = n.doubleValue();
                if (!Double.isFinite(d)) out.append("null");
                else if (d == Math.rint(d) && Math.abs(d) < 1e15) out.append((long) d);
                else out.append(d);
            }
            default -> quote(value.toString(), out);
        }
    }

    private static void quote(String s, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c == '\n') out.append("\\n");
            else if (c < ' ' || c == '\u2028' || c == '\u2029') out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        out.append('"');
    }

    static List<?> array(Object value) { return value instanceof List<?> l ? l : List.of(); }
}
