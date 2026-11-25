import Foundation

// Countdown maths, pure so it can be tested (src/shared/countdown.ts). Times are epoch milliseconds
// and `now` is passed in.

/// A named countdown in the Timers panel. It counts down for a while, or until a clock time.
public struct Countdown: Codable, Sendable, Equatable {
    public var id: String
    public var name: String
    /// "duration" or "until".
    public var mode: String
    /// Length of a "duration" countdown.
    public var durationMs: Double
    /// Clock time an "until" countdown runs to, "HH:MM".
    public var untilTime: String
    public var running: Bool
    /// When it reaches zero (used while running).
    public var endsAt: Double
    /// Time left (used while stopped).
    public var remainingMs: Double
    public var onStage: Bool
    public var onAudience: Bool
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "name", "mode", "durationMs", "untilTime", "running", "endsAt", "remainingMs", "onStage", "onAudience"]
}

extension Countdown {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); name = c.opt("name") ?? "Countdown"; mode = c.opt("mode") ?? "duration"
        durationMs = c.opt("durationMs") ?? 300_000; untilTime = c.opt("untilTime") ?? "10:00"
        running = c.opt("running") ?? false; endsAt = c.opt("endsAt") ?? 0
        remainingMs = c.opt("remainingMs") ?? durationMs
        onStage = c.opt("onStage") ?? true; onAudience = c.opt("onAudience") ?? false
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("name", name); try c.put("mode", mode); try c.put("durationMs", durationMs)
        try c.put("untilTime", untilTime); try c.put("running", running); try c.put("endsAt", endsAt)
        try c.put("remainingMs", remainingMs); try c.put("onStage", onStage); try c.put("onAudience", onAudience)
        try c.putExtras(extra)
    }
}

/// The next time the clock shows `hhmm` ("10:00"): today, or tomorrow if that time has passed.
public func untilEndsAt(_ hhmm: String, now: Double, calendar: Calendar = .current) -> Double {
    let parts = hhmm.split(separator: ":", omittingEmptySubsequences: false).map { Int($0.trimmingCharacters(in: .whitespaces)) ?? 0 }
    let hour = parts.count > 0 ? parts[0] : 0, minute = parts.count > 1 ? parts[1] : 0
    let nowDate = Date(timeIntervalSince1970: now / 1000)
    // The wall-clock time of day (so "10:00" is 10:00 even on the day clocks change). A value like "25:00"
    // rolls into the next day, as JavaScript's setHours does.
    var target: Date
    if (0..<24).contains(hour), (0..<60).contains(minute), let set = calendar.date(bySettingHour: hour, minute: minute, second: 0, of: nowDate) {
        target = set
    } else {
        target = calendar.date(byAdding: DateComponents(hour: hour, minute: minute), to: calendar.startOfDay(for: nowDate))!
    }
    if target.timeIntervalSince1970 * 1000 <= now { target = calendar.date(byAdding: .day, value: 1, to: target)! }
    return target.timeIntervalSince1970 * 1000
}

/// Milliseconds left; negative once it has run out (the display then counts up in red).
public func countdownRemaining(_ c: Countdown, now: Double) -> Double {
    c.running ? c.endsAt - now : c.remainingMs
}

/// What a stopped countdown shows before it starts.
private func fullTime(_ c: Countdown, now: Double, calendar: Calendar) -> Double {
    c.mode == "until" ? untilEndsAt(c.untilTime, now: now, calendar: calendar) - now : c.durationMs
}

public func startCountdown(_ c: Countdown, now: Double, calendar: Calendar = .current) -> Countdown {
    if c.running { return c }
    // "Until" always aims at the clock time. "For N minutes" carries on from a pause.
    let remaining = c.mode == "until" ? fullTime(c, now: now, calendar: calendar) : (c.remainingMs > 0 ? c.remainingMs : c.durationMs)
    var out = c
    out.running = true; out.endsAt = now + remaining; out.remainingMs = remaining
    return out
}

public func pauseCountdown(_ c: Countdown, now: Double) -> Countdown {
    if !c.running { return c }
    var out = c
    out.running = false; out.endsAt = 0; out.remainingMs = c.endsAt - now
    return out
}

public func resetCountdown(_ c: Countdown, now: Double, calendar: Calendar = .current) -> Countdown {
    var out = c
    out.running = false; out.endsAt = 0; out.remainingMs = fullTime(c, now: now, calendar: calendar)
    return out
}

public func newCountdown(id: String, name: String = "Countdown") -> Countdown {
    let duration = 5.0 * 60_000
    return Countdown(id: id, name: name, mode: "duration", durationMs: duration, untilTime: "10:00", running: false,
                     endsAt: 0, remainingMs: duration, onStage: true, onAudience: false)
}
