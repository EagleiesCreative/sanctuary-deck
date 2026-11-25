import Foundation
import Testing
@testable import StagecastCore

@Suite struct LiveMemoryTests {
    let items = [ShowFixture.item("h", header: "H"), ShowFixture.item("i-a", song: "a"), ShowFixture.item("i-b", song: "b")]
    let counts: [String: Int] = ["a": 2, "b": 1]
    func resume(_ m: LiveMemory, now: Double = 1_000_000, items: [PlaylistItem]? = nil) -> (item: Int, slide: Int)? {
        m.resumable(items: items ?? self.items, slideCount: { counts[$0] ?? 0 }, now: now)
    }

    @Test func aRememberedItemResumes() {
        let r = resume(LiveMemory(itemID: "i-a", slide: 1, at: 999_000))
        #expect(r?.item == 1 && r?.slide == 1)
    }

    @Test func memoryOlderThanThreeHoursDoesNotResume() {
        let now = 1_000_000_000.0
        #expect(resume(LiveMemory(itemID: "i-a", slide: 0, at: now - LiveMemory.maxAgeMs + 1), now: now) != nil)
        #expect(resume(LiveMemory(itemID: "i-a", slide: 0, at: now - LiveMemory.maxAgeMs - 1), now: now) == nil)
        #expect(LiveMemory.maxAgeMs == 3 * 60 * 60 * 1000)
    }

    @Test func aDeletedItemOrNothingLiveDoesNotResume() {
        #expect(resume(LiveMemory(itemID: "gone", slide: 0, at: 999_000)) == nil)
        #expect(resume(LiveMemory(itemID: nil, slide: -1, at: 999_000)) == nil)
        #expect(resume(LiveMemory(itemID: "h", slide: 0, at: 999_000)) == nil)                 // a section header has no slides
    }

    @Test func aSlidePastTheEndOrNegativeDoesNotResume() {
        #expect(resume(LiveMemory(itemID: "i-a", slide: 2, at: 999_000)) == nil)
        #expect(resume(LiveMemory(itemID: "i-a", slide: -1, at: 999_000)) == nil)
    }

    @Test func aClockSetBackDoesNotResumeFromTheFuture() {
        #expect(resume(LiveMemory(itemID: "i-a", slide: 0, at: 2_000_000), now: 1_000_000) == nil)
    }

    @Test func roundTripsThroughJSON() throws {
        let m = LiveMemory(itemID: "i-b", slide: 0, at: 5)
        #expect(try JSONDecoder().decode(LiveMemory.self, from: JSONEncoder().encode(m)) == m)
    }
}
