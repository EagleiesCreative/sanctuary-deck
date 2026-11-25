import Foundation
import Testing
@testable import StagecastCore

@Suite struct CountdownTests {
    static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()
    /// 29 Nov 2026 at h:m UTC, in epoch ms.
    func at(_ h: Int, _ m: Int) -> Double {
        Self.utc.date(from: DateComponents(year: 2026, month: 11, day: 29, hour: h, minute: m))!.timeIntervalSince1970 * 1000
    }

    @Test func aimsAtTodayWhenTheTimeIsStillAhead() {
        #expect(untilEndsAt("10:00", now: at(9, 55), calendar: Self.utc) - at(9, 55) == 5 * 60_000)
    }
    @Test func aimsAtTomorrowWhenTheTimeHasPassed() {
        #expect(untilEndsAt("10:00", now: at(10, 5), calendar: Self.utc) - at(10, 5) == Double((23 * 60 + 55) * 60_000))
    }
    @Test func aimsAtTomorrowWhenItIsExactlyThatTime() {
        #expect(untilEndsAt("10:00", now: at(10, 0), calendar: Self.utc) - at(10, 0) == 24 * 3_600_000)
    }
    @Test func aBrokenTimeCountsAsMidnight() {
        #expect(untilEndsAt("xx", now: at(23, 0), calendar: Self.utc) - at(23, 0) == 3_600_000)
    }

    @Test func startsPausesAndResumesWithoutLosingTime() {
        var c = startCountdown(newCountdown(id: "a"), now: 0)
        #expect(countdownRemaining(c, now: 30_000) == 4.5 * 60_000)
        c = pauseCountdown(c, now: 30_000)
        #expect(countdownRemaining(c, now: 999_999) == 4.5 * 60_000)
        c = startCountdown(c, now: 100_000)
        #expect(countdownRemaining(c, now: 100_000) == 4.5 * 60_000)
    }
    @Test func goesNegativeAfterTheEnd() {
        let c = startCountdown(newCountdown(id: "a"), now: 0)
        #expect(countdownRemaining(c, now: 6 * 60_000) == -60_000)
    }
    @Test func resetsToTheFullDuration() {
        let c = resetCountdown(pauseCountdown(startCountdown(newCountdown(id: "a"), now: 0), now: 10_000), now: 10_000)
        #expect(!c.running && c.remainingMs == 5 * 60_000)
    }
    @Test func countsDownToAClockTime() {
        var base = newCountdown(id: "a")
        base.mode = "until"
        base.untilTime = "10:00"
        let c = startCountdown(base, now: at(9, 55), calendar: Self.utc)
        #expect(countdownRemaining(c, now: at(9, 56)) == 4 * 60_000)
    }
    @Test func decodesAndKeepsUnknownFields() throws {
        let json = #"{"id":"c","name":"N","mode":"duration","durationMs":1000,"untilTime":"10:00","running":false,"endsAt":0,"remainingMs":1000,"onStage":true,"onAudience":false,"later":1}"#
        let c = try JSONDecoder().decode(Countdown.self, from: Data(json.utf8))
        #expect(c.name == "N" && c.onStage)
        #expect(try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(c)) == JSONValue.parse(json))
    }
}
