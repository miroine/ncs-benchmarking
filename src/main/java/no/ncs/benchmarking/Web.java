package no.ncs.benchmarking;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Collectors;

/** Reads the public services with the JDK HTTP client on virtual threads. In demo mode it reads bundled files instead. */
class Web {
    private final HttpClient client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(20)).followRedirects(HttpClient.Redirect.NORMAL)
        .executor(Executors.newVirtualThreadPerTaskExecutor()).build();

    private volatile Path saved;
    private volatile Instant savedAt;
    private final AtomicLong savedReads = new AtomicLong();
    private final Set<String> used = ConcurrentHashMap.newKeySet();

    /** Downloads kept in this folder when the app was built answer the first request for each address. Later requests go to the source. */
    void useSaved(Path folder) {
        try { if (Files.exists(folder.resolve("time"))) { savedAt = Instant.parse(Files.readString(folder.resolve("time"))); saved = folder; } } catch (IOException | java.time.DateTimeException e) { System.err.println("Saved data was not read: " + e); }
    }
    void forgetSaved() { saved = null; }
    long savedReads() { return savedReads.get(); }
    Instant savedAt() { return savedAt; }

    static String file(String url) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8))).substring(0, 32) + ".gz"; }
        catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private byte[] saved(String url) throws IOException {
        var folder = saved;
        if (folder == null) return null;
        var file = folder.resolve(file(url));
        if (!Files.exists(file) || !used.add(url)) return null;
        savedReads.incrementAndGet();
        return Answers.unzip(Files.readAllBytes(file));
    }

    /** Public services drop the odd request, so a quick failure gets one more try. A timeout or a client error (4xx) does not. */
    byte[] get(String url, int seconds) throws IOException {
        var kept = saved(url);
        if (kept != null) return kept;
        try {
            return fetch(url, seconds);
        } catch (HttpTimeoutException | Refused e) {
            throw e;
        } catch (IOException e) {
            if (Thread.currentThread().isInterrupted()) throw e;
            try { Thread.sleep(1000); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); throw e; }
            return fetch(url, seconds);
        }
    }

    private static final class Refused extends IOException { Refused(int status) { super("HTTP " + status); } }

    byte[] fetch(String url, int seconds) throws IOException {
        try {
            var request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(seconds))
                .header("User-Agent", "ncs-benchmarking/1.0").GET().build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() / 100 == 4) throw new Refused(response.statusCode());
            if (response.statusCode() != 200) throw new IOException("HTTP " + response.statusCode());
            return response.body();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted", e);
        }
    }

    /** SODIR FactPages table as CSV text. */
    String sodirTable(String table) throws IOException { return new String(get(sodirUrl(table), 60), StandardCharsets.UTF_8); }

    /** One ArcGIS query page. */
    String arcgis(String service, Map<String, String> parameters) throws IOException {
        return new String(get(service + "/query?" + query(parameters), 60), StandardCharsets.UTF_8);
    }

    static String sodirUrl(String table) {
        return "https://factpages.sodir.no/public?/Factpages/external/tableview/" + table
            + "&rs:Command=Render&rc:Toolbar=false&rc:Parameters=f&IpAddress=not_used&CultureCode=en&rs:Format=CSV&Top100=false";
    }

    static String query(Map<String, String> parameters) {
        return parameters.entrySet().stream().map(e -> encode(e.getKey()) + "=" + encode(e.getValue())).collect(Collectors.joining("&"));
    }

    static String encode(String text) { return URLEncoder.encode(text, StandardCharsets.UTF_8); }

    static String resource(String path) {
        try (var in = Web.class.getResourceAsStream(path)) {
            if (in == null) throw new Unavailable("Bundled file " + path + " is missing.");
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) { throw new Unavailable("Bundled file " + path + " could not be read.", e); }
    }

    /** Writes every download to a folder as well. */
    static final class Saving extends Web {
        private final Path folder;
        Saving(Path folder) { this.folder = folder; }
        @Override byte[] get(String url, int seconds) throws IOException {
            var body = super.get(url, seconds);
            Files.write(folder.resolve(file(url)), Answers.zip(new String(body, StandardCharsets.UTF_8)));
            return body;
        }
    }

    /** SODIR tables from a local folder of CSV exports; NSTA is still read online. */
    static final class Folder extends Web {
        private final Path folder;
        Folder(Path folder) { this.folder = folder; }
        @Override String sodirTable(String table) throws IOException { return Files.readString(folder.resolve(table + ".csv")); }
    }
}
