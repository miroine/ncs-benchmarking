package no.ncs.benchmarking;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

/**
 * Time-limited cache. One load per key at a time and a 60 s pause after a failure. A copy past its time is still served, up to a day old,
 * while a new one loads in the background; copies saved when the app was built are served the same way, whatever their age.
 */
final class Cache {
    private static final class Slot {
        final ReentrantLock lock = new ReentrantLock();
        Supplier<?> load;
        Object value;
        Instant fetched, retryAfter;
        String failure;
        boolean expired, saved, renewing;
    }

    private static final int MAX_ENTRIES = 600;
    private static final Duration DAY = Duration.ofDays(1);
    private final ConcurrentHashMap<String, Slot> slots = new ConcurrentHashMap<>();
    private final Web web;
    private final AtomicLong version = new AtomicLong();
    private final AtomicInteger waiting = new AtomicInteger();
    private volatile boolean changed;
    long savedWait = 15_000;
    private volatile Runnable renewed = () -> { };
    /** One at a time, so that a small server never holds two extra copies. */
    private final ScheduledExecutorService background = Executors.newSingleThreadScheduledExecutor(task -> { var t = new Thread(task, "renew"); t.setDaemon(true); return t; });

    Cache() { this(null); }
    Cache(Web web) { this.web = web; }

    /** Runs after a round of background loads that brought new data. */
    void onRenewed(Runnable task) { renewed = task; }
    /** Goes up whenever data already in use is replaced. */
    long version() { return version.get(); }
    boolean anySaved() { return slots.values().stream().anyMatch(s -> s.saved); }

    @SuppressWarnings("unchecked")
    <T> T get(String key, Duration ttl, List<String> warnings, Supplier<T> load) {
        if (slots.size() > MAX_ENTRIES) slots.clear();
        var slot = slots.computeIfAbsent(key, k -> new Slot());
        slot.lock.lock();
        try {
            slot.load = load;
            var now = Instant.now();
            boolean rest = slot.failure != null && now.isBefore(slot.retryAfter);
            if (slot.value != null && !slot.expired && (slot.saved || now.isBefore(slot.fetched.plus(ttl.compareTo(DAY) > 0 ? ttl : DAY).plus(ttl)))) {
                if (!rest && (slot.saved || now.isAfter(slot.fetched.plus(ttl)))) renewLater(key, slot);
                if (slot.failure != null && !slot.saved) warn(slot, warnings);
                return (T) slot.value;
            }
            if (!rest) {
                try {
                    boolean replaces = slot.value != null;
                    long before = web == null ? 0 : web.savedReads();
                    slot.value = load.get();
                    slot.saved = web != null && web.savedReads() > before;
                    slot.fetched = slot.saved ? web.savedAt() : Instant.now();
                    slot.failure = null;
                    slot.expired = false;
                    if (slot.saved) renewLater(key, slot);
                    if (replaces) version.incrementAndGet();
                    return (T) slot.value;
                } catch (Unavailable e) { failed(key, slot, e); }
            }
            if (slot.value == null) throw new Unavailable(slot.failure);
            warn(slot, warnings);
            return (T) slot.value;
        } finally { slot.lock.unlock(); }
    }

    private static void failed(String key, Slot slot, Unavailable e) {
        slot.failure = e.getMessage();
        if (e.getCause() != null) System.err.println("Could not load " + key + ": " + e.getCause());
        slot.retryAfter = Instant.now().plusSeconds(60);
    }

    private static void warn(Slot slot, List<String> warnings) {
        if (warnings != null) warnings.add(slot.failure + " Showing data loaded at " + slot.fetched.toString().substring(0, 16).replace('T', ' ') + " UTC; it may be out of date.");
    }

    /** Called with the lock held. The load itself runs without it, so readers keep getting the old copy meanwhile. Saved copies wait a little, so that the first page comes first. */
    private void renewLater(String key, Slot slot) {
        if (slot.renewing) return;
        slot.renewing = true;
        waiting.incrementAndGet();
        background.schedule(() -> renew(key, slot), slot.saved ? savedWait : 0, TimeUnit.MILLISECONDS);
    }

    private void renew(String key, Slot slot) {
        try {
            Object fresh = slot.load.get();
            slot.lock.lock();
            try { slot.value = fresh; slot.fetched = Instant.now(); slot.failure = null; slot.expired = slot.saved = false; changed = true; } finally { slot.lock.unlock(); }
        } catch (Unavailable e) {
            slot.lock.lock();
            try { failed(key, slot, e); } finally { slot.lock.unlock(); }
        } catch (RuntimeException e) { e.printStackTrace();
        } finally {
            slot.renewing = false;
            // Answers worked out from the old data are dropped once, after the whole round.
            if (waiting.decrementAndGet() == 0 && changed) { changed = false; version.incrementAndGet(); renewed.run(); }
        }
    }

    Instant fetched(String key) { var slot = slots.get(key); return slot == null ? null : slot.fetched; }

    /** Marks everything for reload while keeping the old copies as a labelled fallback. */
    void refresh() {
        if (web != null) web.forgetSaved();
        slots.values().forEach(slot -> {
            slot.lock.lock();
            try { slot.expired = true; slot.failure = null; } finally { slot.lock.unlock(); }
        });
        version.incrementAndGet();
    }
}
