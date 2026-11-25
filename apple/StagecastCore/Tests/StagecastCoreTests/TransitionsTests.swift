import Foundation
import Testing
@testable import StagecastCore

@Suite struct TransitionsTests {
    func isHidden(_ n: Look) -> Bool {
        if n.alpha == 0 || abs(n.x) >= 1 || abs(n.y) >= 1 { return true }
        switch n.clip {
        case .circle(let r)?: return r == 0
        case .rect(let top, let right, let bottom, let left)?: return top + bottom >= 1 || right + left >= 1
        case nil: return false
        }
    }

    @Test func hasTheTwentyOneKindsWithTheirRawNames() {
        #expect(TransitionKind.allCases.count == 21)
        #expect(TransitionKind(rawValue: "push-left") == .pushLeft && TransitionKind(rawValue: "split-v") == .splitV && TransitionKind(rawValue: "zoom-out") == .zoomOut)
        #expect(TransitionKind(rawValue: "nope") == nil)
    }

    @Test func startsOnTheOldPictureAndEndsOnTheNewOneForEveryKind() {
        for kind in TransitionKind.allCases where kind != .cut {
            for solid in [true, false] {
                let start = lookAt(kind, 0, solid: solid), end = lookAt(kind, 1, solid: solid)
                #expect(isHidden(start.next), "\(kind) hides the new picture at the start")
                #expect(start.prev.alpha == 1, "\(kind) shows the old picture at the start")
                let e = end.next
                #expect([e.alpha, e.x + 0, e.y + 0, e.scale, e.blur + 0] == [1, 0, 0, 1, 0], "\(kind) ends in place")
            }
        }
    }

    @Test func everyKindGivesFiniteValuesAcrossTheTransition() {
        for kind in TransitionKind.allCases {
            for t in [0.0, 0.25, 0.5, 0.75, 1.0] {
                let pair = lookAt(kind, t, solid: false)
                for l in [pair.prev, pair.next] { #expect([l.alpha, l.x, l.y, l.scale, l.blur].allSatisfy { $0.isFinite }) }
            }
        }
    }

    @Test func cutShowsOnlyTheNewPicture() {
        let p = lookAt(.cut, 0, solid: true)
        #expect(p.prev.alpha == 0 && p.next.alpha == 1)
    }

    @Test func dipsThroughBlack() {
        let mid = lookAt(.dip, 0.5, solid: true)
        #expect(mid.prev.alpha == 0 && mid.next.alpha == 0)
    }

    @Test func keepsASolidOldLayerUnderAFadeButFadesSeeThroughTextOut() {
        #expect(lookAt(.fade, 0.5, solid: true).prev.alpha == 1)
        #expect(lookAt(.fade, 0.5, solid: false).prev.alpha == 0.5)
    }

    @Test func movesBothPicturesTogetherWhenPushing() {
        let (prev, next) = lookAt(.pushLeft, 0.25, solid: true)
        #expect(abs(prev.x - -0.25) < 1e-9 && abs(next.x - 0.75) < 1e-9)
    }

    @Test func wipesWithASharedEdge() {
        let (prev, next) = lookAt(.wipeLeft, 0.3, solid: true)
        #expect(next.clip == .rect(top: 0, right: 0, bottom: 0, left: 0.7))
        #expect(prev.clip == .rect(top: 0, right: 0.3, bottom: 0, left: 0))
    }

    @Test func irisUsesTheCornerReachingRadius() {
        #expect(lookAt(.iris, 0.5, solid: true).next.clip == .circle(0.36))
    }

    @Test func easesInAndOut() {
        #expect(abs(easeInOut(0)) < 1e-9 && abs(easeInOut(1) - 1) < 1e-9 && abs(easeInOut(0.5) - 0.5) < 1e-9)
        #expect(easeInOut(0.1) < 0.1)
        #expect(easeInOut(-5) == 0 && abs(easeInOut(9) - 1) < 1e-9)
    }
}
