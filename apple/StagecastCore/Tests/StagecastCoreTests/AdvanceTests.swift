import Testing
@testable import StagecastCore

@Suite struct AdvanceTests {
    @Test func stepsToTheNextSlide() { #expect(nextAuto(slide: 0, count: 3, loop: false) == 1) }
    @Test func goesBackToTheFirstSlideWhenLooping() { #expect(nextAuto(slide: 2, count: 3, loop: true) == 0) }
    @Test func stopsAtTheEndWhenNotLooping() { #expect(nextAuto(slide: 2, count: 3, loop: false) == nil) }
    @Test func neverLoopsASingleSlide() { #expect(nextAuto(slide: 0, count: 1, loop: true) == nil) }

    @Test func emptyAndZeroMeanOff() {
        #expect(advanceSeconds("") == nil)
        #expect(advanceSeconds("0") == nil)
        #expect(advanceSeconds("  ") == nil)
        #expect(advanceSeconds("abc") == nil)
        #expect(advanceSeconds("-4") == nil)
    }
    @Test func roundsAndKeepsAtLeastTwoSeconds() {
        #expect(advanceSeconds("7.6") == 8)
        #expect(advanceSeconds("1") == 2)
        #expect(advanceSeconds(" 10 ") == 10)
        #expect(minAdvanceSeconds == 2)
    }
}
