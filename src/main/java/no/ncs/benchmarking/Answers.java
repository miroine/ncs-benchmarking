package no.ncs.benchmarking;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** Keeps finished answers to repeated questions, compressed. The opening pages' answers can be saved when the app is built, so a server that has just woken up has them ready. */
final class Answers {
    record Answer(byte[] zip, boolean saved) {}
    private record Kept(Answer answer, long version, String day, Instant made) {}

    /** Questions whose answer depends only on public data and the settings sent along. */
    private static final List<String> PATHS = List.of("fields", "benchmark", "discoveries", "revisions", "schedule", "analogues", "tieback");
    private static final int MOST = 60, LONGEST = 2000;

    /** What the opening views ask for. The browser test checks that the page still asks exactly this. */
    static final Map<String, String> OPENING = opening();

    /** An entry is named after its path, with an addition when a path has more than one question. */
    static String path(String name) { return name.split("-", 2)[0]; }

    private static Map<String, String> opening() {
        var out = new LinkedHashMap<String, String>();
        out.put("fields", "{\"db\":\"NCS\"}");
        out.put("benchmark", "{\"countries\":[\"NCS\",\"UKCS\"],\"product\":\"oe\",\"basis\":\"absolute\",\"threshold\":0.05,\"filters\":{\"min_years\":3,\"include_missing\":true},\"own\":{\"recoverable\":50,\"inplace\":null,\"start\":null,\"statistic\":\"p50\",\"rescale\":true}}");
        out.put("discoveries", "{\"unlikely\":false,\"profiles\":true,\"deck\":{}}");
        out.put("benchmark-shelf", "{\"countries\":[\"NCS\"],\"product\":\"oe\",\"basis\":\"pct_recoverable\",\"threshold\":0.05,\"filters\":{\"min_years\":3,\"include_missing\":true}}");
        out.put("revisions", "{}");
        out.put("schedule", "{}");
        return out;
    }

    private final Map<String, Kept> kept = Collections.synchronizedMap(new LinkedHashMap<>(16, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Kept> eldest) { return size() > MOST; }
    });
    private final ConcurrentHashMap<String, ReentrantLock> locks = new ConcurrentHashMap<>();
    private final Api api;
    private final Cache cache;
    private volatile boolean preparing;

    Answers(Api api, Cache cache) { this.api = api; this.cache = cache; }

    /** The same question written in the same way, whatever the order of its parts. */
    static String key(String path, Row body) { return path + " " + Json.write(plain(body)); }

    private static Object plain(Object v) {
        if (v instanceof Map<?, ?> m) { var out = new TreeMap<String, Object>(); m.forEach((k, x) -> { if (!Row.missing(x)) out.put(String.valueOf(k), plain(x)); }); return new Row(out); }
        return v instanceof List<?> l ? l.stream().map(Answers::plain).toList() : v;
    }

    /** Null when this kind of question is not kept. */
    Answer of(String path, Row body, String raw) {
        if (!PATHS.contains(path) || raw.length() > LONGEST) return null;
        var key = key(path, body);
        var ready = ready(key, true);
        if (ready != null) return ready;
        var lock = locks.computeIfAbsent(key, k -> new ReentrantLock());
        lock.lock();
        try {
            ready = ready(key, false);
            return ready != null ? ready : make(key, path, body);
        } finally { lock.unlock(); locks.remove(key, lock); }
    }

    private Answer ready(String key, boolean old) {
        var k = kept.get(key);
        if (k == null || !k.day.equals(api.day(key.substring(0, key.indexOf(' ')))) || !k.answer.saved && k.made.plusSeconds(3600).isBefore(Instant.now())) return null;
        // While the opening answers are being remade from newer data, the previous ones still serve.
        return k.version == cache.version() || old && preparing ? k.answer : null;
    }

    private Answer make(String key, String path, Row body) {
        long version = cache.version();
        var result = api.handle(path, body);
        var answer = new Answer(zip(Json.write(result)), cache.anySaved());
        // An answer with a warning may be better the next time.
        if (result instanceof Row r && Json.array(r.get("warnings")).isEmpty()) kept.put(key, new Kept(answer, version, api.day(path), Instant.now()));
        return answer;
    }

    /** Works out the opening answers again, one after another. */
    void prepare() {
        preparing = true;
        try { OPENING.forEach((name, raw) -> { try { var body = Json.object(raw); var path = path(name); make(key(path, body), path, body); } catch (RuntimeException e) { System.err.println("Not ready ahead of time: " + name + ". " + e.getMessage()); } }); }
        finally { preparing = false; }
    }

    // ------------------------------------------------------------------ copies made at build time

    /** Asks the opening questions, and those that bring in the remaining tables, while every download is written to the folder. */
    void save(Path folder) throws IOException {
        for (var q : OPENING.entrySet()) {
            var body = Json.object(q.getValue());
            var path = path(q.getKey());
            var a = make(key(path, body), path, body);
            if (kept.containsKey(key(path, body))) { Files.write(folder.resolve("answer-" + q.getKey() + ".gz"), a.zip); Files.writeString(folder.resolve("answer-" + q.getKey() + ".day"), api.day(path)); }
            System.out.println("Saved " + q.getKey() + ", " + a.zip.length / 1000 + " kB");
        }
        for (var more : List.of("field", "tops")) api.handle(more, Row.of("db", "NCS", "name", "OSEBERG"));
        api.handle("portfolio", Row.of("countries", List.of("NCS", "UKCS")));
    }

    void load(Path folder) {
        try {
            for (var q : OPENING.entrySet()) {
                Path file = folder.resolve("answer-" + q.getKey() + ".gz"), day = folder.resolve("answer-" + q.getKey() + ".day");
                if (Files.exists(file) && Files.exists(day) && Files.readString(day).equals(api.day(path(q.getKey())))) kept.put(key(path(q.getKey()), Json.object(q.getValue())), new Kept(new Answer(Files.readAllBytes(file), true), cache.version(), api.day(path(q.getKey())), Instant.now()));
            }
        } catch (IOException e) { System.err.println("Saved answers were not read: " + e); }
    }

    static byte[] zip(String text) {
        var out = new ByteArrayOutputStream();
        try (var zip = new GZIPOutputStream(out)) { zip.write(text.getBytes(StandardCharsets.UTF_8)); } catch (IOException e) { throw new IllegalStateException(e); }
        return out.toByteArray();
    }

    static byte[] unzip(byte[] zip) {
        try (var in = new GZIPInputStream(new ByteArrayInputStream(zip))) { return in.readAllBytes(); } catch (IOException e) { throw new IllegalStateException(e); }
    }
}
