package no.ncs.benchmarking;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.zip.GZIPOutputStream;

/** ncs-benchmarking: one process that serves the web page and its data API. */
public final class App {
    private static final int MAX_BODY = 30_000_000;
    private static final Map<String, String> TYPES = Map.of("html", "text/html; charset=utf-8", "css", "text/css; charset=utf-8", "js", "text/javascript; charset=utf-8",
        "svg", "image/svg+xml", "woff", "font/woff", "LICENSE", "text/plain; charset=utf-8");
    private static final String POLICY = "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: blob: https:; "
        + "connect-src 'self'; font-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
        String host = "127.0.0.1", folder = null;
        boolean demo = false;
        LocalDate today = null;
        Path saved = null, save = null;
        for (int i = 0; i < args.length; i++) switch (args[i]) {
            case "--port" -> port = Integer.parseInt(args[++i]);
            case "--host" -> host = args[++i];
            case "--data" -> folder = args[++i];
            case "--demo" -> demo = true;
            case "--saved" -> saved = Path.of(args[++i]);
            case "--save" -> save = Path.of(args[++i]);
            case "--today" -> today = LocalDate.parse(args[++i]);
            default -> { System.err.println("Options: --port 8080  --host 127.0.0.1  --data <folder of SODIR CSV exports>  --demo"); return; }
        }
        if (save != null) { save(save); return; }
        var web = demo ? new DemoWeb() : folder == null ? new Web() : new Web.Folder(Path.of(folder));
        var api = new Api(web, demo, today);
        if (saved != null) { web.useSaved(saved); if (web.savedAt() != null) api.answers.load(saved); }
        var server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/api/", exchange -> api(exchange, api));
        server.createContext("/", App::page);
        server.start();
        // The raw tables behind the saved answers are read after the first page has had its turn; newer data then loads behind them.
        if (web.savedAt() != null) Thread.ofPlatform().daemon().start(() -> { try { Thread.sleep(4000); } catch (InterruptedException e) { return; } api.answers.prepare(); });
        savedAt = web.savedAt() == null ? null : web.savedAt().toString().substring(0, 10);
        System.out.println("ncs-benchmarking is running at http://" + (host.equals("0.0.0.0") ? "localhost" : host) + ":" + port + (demo ? "  (demo data)" : ""));
    }

    private static volatile String savedAt;

    /** Downloads what the opening views need, for use with --saved. It gives up after five minutes, because the app also works without. */
    private static void save(Path folder) throws IOException {
        Files.createDirectories(folder);
        Thread.ofPlatform().daemon().start(() -> { try { Thread.sleep(300_000); } catch (InterruptedException e) { return; } System.err.println("Saving took too long."); System.exit(1); });
        Files.writeString(folder.resolve("time"), Instant.now().toString());
        new Api(new Web.Saving(folder), false, null).answers.save(folder);
        System.exit(0);
    }

    private static void api(HttpExchange exchange, Api api) throws IOException {
        int status = 200;
        Object answer;
        try {
            var type = exchange.getRequestHeaders().getFirst("Content-Type");
            if (!exchange.getRequestMethod().equals("POST") || type == null || !type.startsWith("application/json")) { status = 405; answer = Row.of("error", "Use a JSON POST request."); }
            else {
                var body = exchange.getRequestBody().readNBytes(MAX_BODY + 1);
                if (body.length > MAX_BODY) throw new IllegalArgumentException("The upload is too large (30 MB limit).");
                var path = exchange.getRequestURI().getPath().substring(5);
                var raw = new String(body, StandardCharsets.UTF_8);
                var question = Json.object(raw);
                var kept = api.answers.of(path, question, raw);
                if (kept != null) { if (kept.saved() && savedAt != null) exchange.getResponseHeaders().set("X-Saved", savedAt); sendZip(exchange, kept.zip()); return; }
                answer = api.handle(path, question);
                if (savedAt != null && api.saved()) exchange.getResponseHeaders().set("X-Saved", savedAt);
                if (answer == null) { status = 404; answer = Row.of("error", "Unknown request."); }
            }
        } catch (IllegalArgumentException e) { status = 422; answer = Row.of("error", e.getMessage());
        } catch (Unavailable e) { status = 503; answer = Row.of("error", e.getMessage());
        } catch (RuntimeException e) { e.printStackTrace(); status = 500; answer = Row.of("error", "Something went wrong while calculating this view. The server log has the details."); }
        send(exchange, status, "application/json; charset=utf-8", Json.write(answer).getBytes(StandardCharsets.UTF_8));
    }

    private static void page(HttpExchange exchange) throws IOException {
        var path = exchange.getRequestURI().getPath();
        if (path.equals("/")) path = "/index.html";
        var type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
        if (!path.matches("(/[\\w-]+)*/[\\w.-]+") || path.contains("..") || type == null) { send(exchange, 404, "text/plain", "Not found".getBytes()); return; }
        try (var in = App.class.getResourceAsStream("/web" + path)) {
            if (in == null) send(exchange, 404, "text/plain", "Not found".getBytes());
            else send(exchange, 200, type, in.readAllBytes());
        }
    }

    private static void sendZip(HttpExchange exchange, byte[] zip) throws IOException {
        var accepts = exchange.getRequestHeaders().getFirst("Accept-Encoding");
        if (accepts == null || !accepts.contains("gzip")) { send(exchange, 200, "application/json; charset=utf-8", Answers.unzip(zip)); return; }
        exchange.getResponseHeaders().set("Content-Encoding", "gzip");
        send(exchange, 200, "application/json; charset=utf-8", zip);
    }

    private static void send(HttpExchange exchange, int status, String type, byte[] body) throws IOException {
        try (exchange) {
            var headers = exchange.getResponseHeaders();
            headers.set("Content-Type", type);
            headers.set("Cache-Control", "no-cache");
            headers.set("X-Content-Type-Options", "nosniff");
            headers.set("Content-Security-Policy", POLICY);
            var accepts = exchange.getRequestHeaders().getFirst("Accept-Encoding");
            if (accepts != null && accepts.contains("gzip") && !headers.containsKey("Content-Encoding") && body.length > 1000 && !type.startsWith("font")) {
                var out = new ByteArrayOutputStream();
                try (var zip = new GZIPOutputStream(out)) { zip.write(body); }
                body = out.toByteArray();
                headers.set("Content-Encoding", "gzip");
            }
            if (exchange.getRequestMethod().equals("HEAD")) { exchange.sendResponseHeaders(status, -1); return; }
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
        }
    }
}
