import Foundation
import StagecastCore
import Testing
@testable import StagecastMac

/// A clock the test winds by hand: `sleep` waits until `fire()` is called.
actor Ticker {
    private var waiting: [CheckedContinuation<Void, any Error>] = []
    func wait() async throws { try await withCheckedThrowingContinuation { waiting.append($0) } }
    func fire() { let w = waiting; waiting = []; w.forEach { $0.resume() } }
    var isWaiting: Bool { !waiting.isEmpty }
}

@MainActor @Suite struct AutoAdvanceTests {
    func defaults() -> UserDefaults { UserDefaults(suiteName: "test-\(UUID().uuidString)")! }
    func waitUntil(_ timeout: Double = 5, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if condition() { return true }; try? await Task.sleep(for: .milliseconds(20)) }
        return condition()
    }
    func waitUntilAsync(_ timeout: Double = 5, _ condition: () async -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if await condition() { return true }; try? await Task.sleep(for: .milliseconds(20)) }
        return await condition()
    }
    func loopModel(loop: Bool, slides: [String] = ["s0", "s1", "s2"], ticker: Ticker) async throws -> AppModel {
        let root = try TestLibrary.make(songA: TestLibrary.song("a", "Alpha", slides, advance: (2, loop)))
        let m = AppModel(defaults: defaults(), machine: "t")
        m.sleep = { _ in try await ticker.wait() }
        await m.openLibrary(root)
        return m
    }

    @Test func autoAdvanceStepsOnItsOwnAndLoops() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        await ticker.fire(); #expect(await waitUntil { m.show.slide == 1 })
        #expect(await waitUntilAsync { await ticker.isWaiting })
        await ticker.fire(); #expect(await waitUntil { m.show.slide == 2 })
        #expect(await waitUntilAsync { await ticker.isWaiting })
        await ticker.fire(); #expect(await waitUntil { m.show.slide == 0 })            // loops back to the first slide
        m.clearSlide()
    }

    @Test func aLoopThatDoesNotRepeatStopsAtTheLastSlide() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: false, slides: ["s0", "s1"], ticker: ticker)
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        await ticker.fire(); #expect(await waitUntil { m.show.slide == 1 })
        try await Task.sleep(for: .milliseconds(150))
        #expect(await !ticker.isWaiting && m.show.slide == 1)
    }

    @Test func anyManualMoveStopsTheLoop() async throws {
        for stop in [{ (m: AppModel) in m.next() }, { $0.prev() }, { $0.clearSlide() }, { $0.toggleBlackout() }, { $0.toggleClear() }, { $0.clearAll() }] {
            let ticker = Ticker()
            let m = try await loopModel(loop: true, ticker: ticker)
            m.goLive(item: 0, slide: 1)
            #expect(await waitUntilAsync { await ticker.isWaiting })
            let before = (m.show.item, m.show.slide)
            stop(m)
            await ticker.fire()
            try await Task.sleep(for: .milliseconds(120))
            let after = (m.show.item, m.show.slide)
            // The loop did not advance on its own after the manual move (next/prev move once by hand; the others do not move the slide).
            #expect(after.0 == before.0 || after.0 == -1)
            #expect(await !ticker.isWaiting)
        }
    }

    @Test func goingLiveOnTheLoopAgainRestartsIt() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.goLive(item: 0, slide: 0)
        m.clearSlide()
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        await ticker.fire(); #expect(await waitUntil { m.show.slide == 1 })
        m.clearSlide()
    }

    @Test func nextOntoALoopItemStartsItAndAStepWithinItDoesNot() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.next()                                                   // nothing live: goes onto the first item, which loops
        #expect(await waitUntilAsync { await ticker.isWaiting })
        m.next()                                                   // a manual step within it stops the loop
        await ticker.fire()
        try await Task.sleep(for: .milliseconds(120))
        #expect(await !ticker.isWaiting)
        m.clearSlide()
    }

    @Test func aSongWithoutSlidesNeverSchedules() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, slides: [], ticker: ticker)
        m.goLive(item: 0, slide: 0)
        try await Task.sleep(for: .milliseconds(100))
        #expect(await !ticker.isWaiting && m.show.item == -1)
    }

    @Test func aRestartOffersToResumeWhereTheShowWas() async throws {
        let d = defaults()
        let root = try TestLibrary.make()
        let first = AppModel(defaults: d, machine: "t")
        await first.openLibrary(root)
        #expect(first.pendingResume == nil)
        first.goLive(item: 0, slide: 1)

        let second = AppModel(defaults: d, machine: "t")
        await second.openLibrary(root)
        #expect(second.pendingResume?.item == 0 && second.pendingResume?.slide == 1 && second.pendingResume?.title == "Alpha")
        #expect(second.show.item == -1 && second.frame == Frame.empty)         // nothing goes on screen until the operator says so
        second.resume()
        #expect(second.show.item == 0 && second.show.slide == 1 && second.frame.text == "a text 1" && second.pendingResume == nil)

        let third = AppModel(defaults: d, machine: "t")
        await third.openLibrary(root)
        third.dismissResume()
        #expect(third.pendingResume == nil && third.show.item == -1)
    }

    @Test func clearingTheSlideMeansThereIsNothingToResume() async throws {
        let d = defaults()
        let root = try TestLibrary.make()
        let first = AppModel(defaults: d, machine: "t")
        await first.openLibrary(root)
        first.goLive(item: 0, slide: 0)
        first.clearSlide()
        let second = AppModel(defaults: d, machine: "t")
        await second.openLibrary(root)
        #expect(second.pendingResume == nil)
    }

    @Test func aMoveMadeBeforeAnswering_WithdrawsTheOffer() async throws {
        let d = defaults()
        let root = try TestLibrary.make()
        let first = AppModel(defaults: d, machine: "t")
        await first.openLibrary(root)
        first.goLive(item: 1, slide: 0)
        let second = AppModel(defaults: d, machine: "t")
        await second.openLibrary(root)
        #expect(second.pendingResume != nil)
        second.next()
        #expect(second.pendingResume == nil)
    }

    @Test func resumeDoesNotStartAnAnnouncementLoop() async throws {
        let d = defaults()
        let ticker = Ticker()
        let root = try TestLibrary.make(songA: TestLibrary.song("a", "Alpha", ["s0", "s1"], advance: (2, true)))
        let first = AppModel(defaults: d, machine: "t")
        await first.openLibrary(root)
        first.goLive(item: 0, slide: 0)
        first.clearAll()
        first.goLive(item: 0, slide: 1)
        first.stopAdvance()
        let second = AppModel(defaults: d, machine: "t")
        second.sleep = { _ in try await ticker.wait() }
        await second.openLibrary(root)
        second.resume()
        try await Task.sleep(for: .milliseconds(120))
        #expect(await !ticker.isWaiting && second.show.slide == 1)
    }

    // Important I1: the loop follows its own entry.
    @Test func theLoopFollowsItsEntryWhenItIsDragged() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        m.moveItem(from: 0, insertingAt: 2)                       // Alpha (the loop) now sits below Beta
        #expect(m.show.item == 1)
        await ticker.fire()
        #expect(await waitUntil { m.show.slide == 1 })
        #expect(m.show.item == 1 && m.frame.songTitle == "Alpha")
        m.clearSlide()
    }

    @Test func theLoopStopsWhenAnotherServiceIsShown() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        m.newService(name: "Evening", date: "2099-02-02")
        await ticker.fire()
        try await Task.sleep(for: .milliseconds(150))
        #expect(m.show.item == 0 && m.show.slide == 0 && m.show.serviceID == "sun" && m.frame.songTitle == "Alpha")
        #expect(await !ticker.isWaiting)
    }

    @Test func theLoopStopsWhenItsEntryIsRemoved() async throws {
        let ticker = Ticker()
        let m = try await loopModel(loop: true, ticker: ticker)
        m.goLive(item: 0, slide: 0)
        #expect(await waitUntilAsync { await ticker.isWaiting })
        m.removeItem(0)
        await ticker.fire()
        try await Task.sleep(for: .milliseconds(150))
        #expect(m.show.item == -1 && m.frame.text == "")
        #expect(await !ticker.isWaiting)
    }
}
