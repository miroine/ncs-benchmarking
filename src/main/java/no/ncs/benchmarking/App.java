package no.ncs.benchmarking;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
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
        for (int i = 0; i < args.length; i++) switch (args[i]) {
            case "--port" -> port = Integer.parseInt(args[++i]);
            case "--host" -> host = args[++i];
            case "--data" -> folder = args[++i];
            case "--demo" -> demo = true;
            case "--today" -> today = LocalDate.parse(args[++i]);
            default -> { System.err.println("Options: --port 8080  --host 127.0.0.1  --data <folder of SODIR CSV exports>  --demo"); return; }
        }
        var api = new Api(demo ? new DemoWeb() : folder == null ? new Web() : new Web.Folder(Path.of(folder)), demo, today);
        var server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/api/", exchange -> api(exchange, api));
        server.createContext("/", App::page);
        server.start();
        System.out.println("ncs-benchmarking is running at http://" + (host.equals("0.0.0.0") ? "localhost" : host) + ":" + port + (demo ? "  (demo data)" : ""));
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
                answer = api.handle(exchange.getRequestURI().getPath().substring(5), Json.object(new String(body, StandardCharsets.UTF_8)));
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

    private static void send(HttpExchange exchange, int status, String type, byte[] body) throws IOException {
        try (exchange) {
            var headers = exchange.getResponseHeaders();
            headers.set("Content-Type", type);
            headers.set("Cache-Control", "no-cache");
            headers.set("X-Content-Type-Options", "nosniff");
            headers.set("Content-Security-Policy", POLICY);
            var accepts = exchange.getRequestHeaders().getFirst("Accept-Encoding");
            if (accepts != null && accepts.contains("gzip") && body.length > 1000 && !type.startsWith("font")) {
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
