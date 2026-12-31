package no.ncs.benchmarking;

/** A public data service could not be read. Shown to the user; never replaced by invented values. */
final class Unavailable extends RuntimeException {
    Unavailable(String message) { super(message); }
    Unavailable(String message, Throwable cause) { super(message, cause); }
}
