import Foundation
import Testing
@testable import StagecastCore

@Suite struct ServiceOpsTests {
    func svc(_ id: String, _ name: String, _ date: String?) -> Service { Service(id: id, name: name, date: date, items: [], updatedAt: 0) }

    @Test func datedServicesSortByDateThenUndatedByName() {
        let list = sortedServices([svc("u2", "Zed", nil), svc("d2", "Later", "2026-12-08"), svc("u1", "Alpha", nil), svc("d1", "Earlier", "2026-12-01"), svc("d1b", "Also 1 Dec", "2026-12-01")])
        #expect(list.map(\.id) == ["d1b", "d1", "d2", "u1", "u2"])   // same day: by name ("Also…" before "Earlier")
    }

    @Test func defaultIsTheNearestFromTodayElseTheLastDatedElseTheFirst() {
        let list = [svc("a", "A", "2026-11-01"), svc("b", "B", "2026-12-01"), svc("c", "C", "2026-12-08"), svc("n", "N", nil)]
        #expect(defaultService(list, today: "2026-12-01")?.id == "b")
        #expect(defaultService(list, today: "2026-12-02")?.id == "c")
        #expect(defaultService(list, today: "2027-01-01")?.id == "c")
        #expect(defaultService([svc("n2", "N2", nil), svc("n1", "N1", nil)], today: "2026-12-01")?.id == "n1")
        #expect(defaultService([], today: "2026-12-01") == nil)
    }

    @Test func nextSundayIsTodayOnASundayElseTheComingOne() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Jakarta")!
        func day(_ y: Int, _ m: Int, _ d: Int) -> Date { cal.date(from: DateComponents(year: y, month: m, day: d, hour: 8))! }
        #expect(nextSunday(from: day(2026, 11, 29), calendar: cal) == "2026-11-29")   // a Sunday
        #expect(nextSunday(from: day(2026, 11, 26), calendar: cal) == "2026-11-29")   // a Thursday
        #expect(nextSunday(from: day(2026, 11, 30), calendar: cal) == "2026-12-06")   // a Monday
        #expect(isoDay(day(2026, 1, 5), calendar: cal) == "2026-01-05")
    }
}

@Suite struct DescribeCopyTests {
    @Test func readsMachineAndTimeFromAConflictCopyName() {
        let d = describeCopy(file: "a1.conflict-Dan-s-Mac-1764000000.json", modifiedSecs: 5)
        #expect(d.machine == "Dan-s-Mac" && d.at == Date(timeIntervalSince1970: 1_764_000_000))
        let look = describeCopy(file: "look.conflict-pc-1764000000.json", modifiedSecs: 5)
        #expect(look.machine == "pc")
    }
    @Test func otherNamesFallBackToTheModifiedTime() {
        let d = describeCopy(file: "a1 (conflicted copy).json", modifiedSecs: 1234)
        #expect(d.machine == nil && d.at == Date(timeIntervalSince1970: 1234))
    }
}
