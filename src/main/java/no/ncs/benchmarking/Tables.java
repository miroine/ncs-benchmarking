package no.ncs.benchmarking;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.zip.ZipInputStream;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;

/** CSV and XLSX reading plus the few group/statistics helpers the calculations need. */
final class Tables {
    private Tables() {}

    private static final Set<String> BLANK = Set.of("", "NA", "N/A", "NULL", "null", "NaN", "nan", "None", "n/a", "<NA>", "#N/A", "-NaN", "-nan");
    private static final int MAX_UNZIPPED = 60_000_000;

    record Upload(String name, byte[] content) {
        static Upload from(Object value) {
            if (!(value instanceof Row row) || !row.has("content")) return null;
            try {
                return new Upload(row.str("name", "upload.csv"), java.util.Base64.getDecoder().decode(row.str("content")));
            } catch (IllegalArgumentException e) { throw new IllegalArgumentException("The uploaded file could not be decoded."); }
        }
    }

    // ------------------------------------------------------------------ reading

    static List<Row> csv(String text) { return csv(text, ',', false); }

    static List<Row> csv(String text, char separator, boolean keepBlank) {
        var lines = new ArrayList<List<String>>();
        var record = new ArrayList<String>();
        var cell = new StringBuilder();
        boolean quoted = false;
        int i = text.startsWith("\uFEFF") ? 1 : 0;
        for (; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quoted) {
                if (c != '"') cell.append(c);
                else if (i + 1 < text.length() && text.charAt(i + 1) == '"') { cell.append('"'); i++; }
                else quoted = false;
            } else if (c == '"' && cell.isEmpty()) quoted = true;
            else if (c == separator) { record.add(cell.toString()); cell.setLength(0); }
            else if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                record.add(cell.toString()); cell.setLength(0);
                if (record.size() > 1 || !record.getFirst().isEmpty()) lines.add(record);
                record = new ArrayList<>();
            } else cell.append(c);
        }
        if (quoted) throw new IllegalArgumentException("The CSV has an unclosed quotation mark.");
        if (!cell.isEmpty() || !record.isEmpty()) { record.add(cell.toString()); lines.add(record); }
        return rows(lines, keepBlank);
    }

    private static List<Row> rows(List<? extends List<String>> lines, boolean keepBlank) {
        if (lines.isEmpty()) throw new IllegalArgumentException("The table is empty.");
        var header = lines.getFirst().stream().map(String::strip).toList();
        if (new HashSet<>(header).size() != header.size()) throw new IllegalArgumentException("Column names must be unique.");
        var out = new ArrayList<Row>(lines.size());
        for (var line : lines.subList(1, lines.size())) {
            if (line.size() > header.size() && line.subList(header.size(), line.size()).stream().anyMatch(v -> !v.isBlank()))
                throw new IllegalArgumentException("A row has more values than the header.");
            var row = new Row();
            for (int c = 0; c < header.size(); c++) {
                var value = c < line.size() ? line.get(c) : "";
                row.put(header.get(c), !keepBlank && BLANK.contains(value) ? null : value);
            }
            out.add(row);
        }
        return out;
    }

    static List<Row> upload(Upload file, boolean keepBlank) {
        var name = file.name().toLowerCase(Locale.ROOT);
        if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) return rows(xlsx(file.content()), keepBlank);
        if (name.endsWith(".xls")) throw new IllegalArgumentException("Old .xls files are not supported. Save the sheet as .xlsx or .csv.");
        var text = new String(file.content(), StandardCharsets.UTF_8);
        int end = text.indexOf('\n');
        var head = end < 0 ? text : text.substring(0, end);
        char best = ',';
        long most = 0;
        for (char c : new char[] {',', ';', '\t', '|'}) {
            long n = head.chars().filter(v -> v == c).count();
            if (n > most) { most = n; best = c; }
        }
        return csv(text, best, keepBlank);
    }

    private static List<List<String>> xlsx(byte[] content) {
        var parts = new TreeMap<String, byte[]>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(content))) {
            long total = 0;
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                if (!entry.getName().matches("xl/(sharedStrings|worksheets/sheet\\d+)\\.xml")) continue;
                var data = zip.readNBytes(MAX_UNZIPPED);
                total += data.length;
                if (total >= MAX_UNZIPPED) throw new IllegalArgumentException("The workbook is too large.");
                parts.put(entry.getName(), data);
            }
            var shared = new ArrayList<String>();
            if (parts.containsKey("xl/sharedStrings.xml")) xml(parts.get("xl/sharedStrings.xml"), shared, null, null);
            var sheet = parts.keySet().stream().filter(n -> n.contains("worksheets/"))
                .min(java.util.Comparator.comparingInt(n -> Integer.parseInt(n.replaceAll("\\D", ""))))
                .orElseThrow(() -> new IllegalArgumentException("The workbook has no worksheet."));
            var lines = new ArrayList<List<String>>();
            xml(parts.get(sheet), null, shared, lines);
            lines.removeIf(l -> l.stream().allMatch(String::isEmpty));
            return lines;
        } catch (IOException | XMLStreamException | IndexOutOfBoundsException | NumberFormatException e) {
            throw new IllegalArgumentException("The workbook could not be read as .xlsx.");
        }
    }

    private static void xml(byte[] data, List<String> sharedOut, List<String> shared, List<List<String>> lines) throws XMLStreamException {
        var factory = XMLInputFactory.newFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        var reader = factory.createXMLStreamReader(new ByteArrayInputStream(data));
        var text = new StringBuilder();
        boolean take = false, phonetic = false;
        String type = null;
        int column = 0;
        while (reader.hasNext()) {
            int event = reader.next();
            if (event == XMLStreamConstants.START_ELEMENT) {
                switch (reader.getLocalName()) {
                    case "si" -> text.setLength(0);
                    case "rPh" -> phonetic = true;
                    case "row" -> { if (lines != null) { lines.add(new ArrayList<>()); column = 0; } }
                    case "c" -> {
                        type = reader.getAttributeValue(null, "t");
                        var ref = reader.getAttributeValue(null, "r");
                        if (ref != null) {
                            column = 0;
                            for (char c : ref.toCharArray()) if (c >= 'A') column = column * 26 + c - 'A' + 1;
                            column--;
                        }
                        if (column > 16_384) throw new IllegalArgumentException("The workbook has too many columns.");
                        text.setLength(0);
                    }
                    case "t", "v" -> take = !phonetic;
                    default -> { }
                }
            } else if ((event == XMLStreamConstants.CHARACTERS || event == XMLStreamConstants.CDATA) && take) text.append(reader.getText());
            else if (event == XMLStreamConstants.END_ELEMENT) {
                switch (reader.getLocalName()) {
                    case "t", "v" -> take = false;
                    case "rPh" -> phonetic = false;
                    case "si" -> { if (sharedOut != null) sharedOut.add(text.toString()); }
                    case "c" -> {
                        if (lines == null) break;
                        var line = lines.getLast();
                        while (line.size() < column) line.add("");
                        line.add("s".equals(type) && !text.isEmpty() ? shared.get(Integer.parseInt(text.toString())) : text.toString());
                        column++;
                    }
                    default -> { }
                }
            }
        }
    }

    // ------------------------------------------------------------------ grouping and statistics

    static TreeMap<String, List<Row>> group(List<Row> rows, String column) {
        var out = new TreeMap<String, List<Row>>();
        for (var row : rows) { var key = row.str(column); if (key != null) out.computeIfAbsent(key, k -> new ArrayList<>()).add(row); }
        return out;
    }

    /** Sum of reported values; NaN when nothing was reported. */
    static double sum(List<Row> rows, String column) {
        double total = 0; int n = 0;
        for (var row : rows) { double v = row.num(column); if (!Double.isNaN(v)) { total += v; n++; } }
        return n == 0 ? Double.NaN : total;
    }

    static double sumOf(double... values) {
        double total = 0; int n = 0;
        for (double v : values) if (!Double.isNaN(v)) { total += v; n++; }
        return n == 0 ? Double.NaN : total;
    }

    /** a / b, missing unless b is positive. */
    static double ratio(double a, double b) { return b > 0 ? a / b : Double.NaN; }

    static double quantile(double[] values, double q) {
        var v = java.util.Arrays.stream(values).filter(x -> !Double.isNaN(x)).sorted().toArray();
        if (v.length == 0) return Double.NaN;
        double p = q * (v.length - 1);
        int low = (int) Math.floor(p), high = (int) Math.ceil(p);
        return v[low] + (v[high] - v[low]) * (p - low);
    }

    static double[] column(List<Row> rows, String column) { return rows.stream().mapToDouble(r -> r.num(column)).toArray(); }

    static double median(List<Row> rows, String column) { return quantile(column(rows, column), 0.5); }

    static double min(List<Row> rows, String column) { return java.util.Arrays.stream(column(rows, column)).filter(v -> !Double.isNaN(v)).min().orElse(Double.NaN); }

    static double max(List<Row> rows, String column) { return java.util.Arrays.stream(column(rows, column)).filter(v -> !Double.isNaN(v)).max().orElse(Double.NaN); }

    static List<Row> lowerHeaders(List<Row> rows) {
        var out = new ArrayList<Row>();
        for (var row : rows) {
            var copy = new Row();
            row.forEach((k, v) -> { var key = k.strip().toLowerCase(Locale.ROOT); if (copy.containsKey(key)) throw new IllegalArgumentException("Column names must be unique."); copy.put(key, v); });
            out.add(copy);
        }
        return out;
    }

    static List<Row> map(List<Row> rows, Function<Row, Row> change) { return rows.stream().map(change).toList(); }

    static String title(String text) {
        var out = new StringBuilder();
        boolean start = true;
        for (char c : text.toCharArray()) {
            out.append(start ? Character.toUpperCase(c) : Character.toLowerCase(c));
            start = !Character.isLetter(c);
        }
        return out.toString();
    }
}
