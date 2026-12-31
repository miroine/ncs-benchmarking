package no.ncs.benchmarking;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

/** Time-limited cache: one load per key at a time, a 60 s pause after a failure, and a labelled stale copy when a refresh fails. */
final class Cache {
    private static final class Slot {
        final ReentrantLock lock = new ReentrantLock();
        Object value;
        Instant fetched, retryAfter;
        String failure;
        boolean expired;
    }

    private static final int MAX_ENTRIES = 600;
    private final ConcurrentHashMap<String, Slot> slots = new ConcurrentHashMap<>();

    @SuppressWarnings("unchecked")
    <T> T get(String key, Duration ttl, List<String> warnings, Supplier<T> load) {
        if (slots.size() > MAX_ENTRIES) slots.clear();
        var slot = slots.computeIfAbsent(key, k -> new Slot());
        slot.lock.lock();
        try {
            var now = Instant.now();
            if (slot.value != null && !slot.expired && now.isBefore(slot.fetched.plus(ttl))) return (T) slot.value;
            if (slot.failure == null || now.isAfter(slot.retryAfter)) {
                try {
                    slot.value = load.get();
                    slot.fetched = Instant.now();
                    slot.failure = null;
                    slot.expired = false;
                    return (T) slot.value;
                } catch (Unavailable e) {
                    slot.failure = e.getMessage();
                    if (e.getCause() != null) System.err.println("Could not load " + key + ": " + e.getCause());
                    slot.retryAfter = Instant.now().plusSeconds(60);
                }
            }
            if (slot.value == null) throw new Unavailable(slot.failure);
            if (warnings != null) warnings.add(slot.failure + " Showing data loaded at " + slot.fetched.toString().substring(0, 16).replace('T', ' ')
                + " UTC; it may be out of date.");
            return (T) slot.value;
        } finally { slot.lock.unlock(); }
    }

    Instant fetched(String key) { var slot = slots.get(key); return slot == null ? null : slot.fetched; }

    /** Marks everything for reload while keeping the old copies as a labelled fallback. */
    void refresh() {
        slots.values().forEach(slot -> {
            slot.lock.lock();
            try { slot.expired = true; slot.failure = null; } finally { slot.lock.unlock(); }
        });
    }
}
