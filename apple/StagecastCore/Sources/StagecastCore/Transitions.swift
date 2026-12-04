import Foundation

// How an output changes from one picture to the next, as pure values (src/shared/transitions.ts).
// The apps draw a `Look` themselves; the CSS and canvas helpers of the web version are not ported.

public enum TransitionKind: String, Codable, CaseIterable, Sendable {
    case cut, fade, dip, blur
    case pushLeft = "push-left", pushRight = "push-right", pushUp = "push-up", pushDown = "push-down"
    case coverLeft = "cover-left", coverRight = "cover-right", coverUp = "cover-up", coverDown = "cover-down"
    case wipeLeft = "wipe-left", wipeRight = "wipe-right", wipeUp = "wipe-up", wipeDown = "wipe-down"
    case split, splitV = "split-v", iris
    case zoomIn = "zoom-in", zoomOut = "zoom-out"
}

/// Insets as fractions of the height/width, or a circle whose radius is a fraction of diagonal / √2,
/// as CSS `circle(%)` measures it.
public enum Clip: Sendable, Equatable {
    case rect(top: Double, right: Double, bottom: Double, left: Double)
    case circle(Double)
}

/// Where one picture sits: x/y move it by fractions of its size; blur is in pixels at 1080 lines.
public struct Look: Sendable, Equatable {
    public var alpha: Double
    public var x: Double = 0
    public var y: Double = 0
    public var scale: Double = 1
    public var blur: Double = 0
    public var clip: Clip?
}

private func still(_ alpha: Double = 1) -> Look { Look(alpha: alpha) }

/// Gentle start and end; the screens use the same curve (cubic-bezier(0.37, 0, 0.63, 1)).
public func easeInOut(_ t: Double) -> Double { -(cos(Double.pi * min(1, max(0, t))) - 1) / 2 }

/// The old (`prev`) and new (`next`) picture at `t` (already eased). `solid` is for layers that fill
/// the screen (backgrounds, media): the old one can stay put while the new one covers it. Text is
/// see-through, so there the old one has to go away by itself.
public func lookAt(_ kind: TransitionKind, _ t: Double, solid: Bool) -> (prev: Look, next: Look) {
    let u = 1 - t
    let stay = still(solid ? 1 : u)
    func with(_ alpha: Double = 1, _ edit: (inout Look) -> Void) -> Look { var l = still(alpha); edit(&l); return l }
    func slide(_ dx: Double, _ dy: Double) -> (prev: Look, next: Look) { (stay, with { $0.x = dx * u; $0.y = dy * u }) }
    func push(_ dx: Double, _ dy: Double) -> (prev: Look, next: Look) {
        (with { $0.x = -dx * t; $0.y = -dy * t }, with { $0.x = dx * u; $0.y = dy * u })
    }
    // A wipe shows the new picture on one side of a moving edge and the old one on the other.
    func wipe(_ next: Clip, _ prev: Clip) -> (prev: Look, next: Look) { (with { $0.clip = prev }, with { $0.clip = next }) }
    switch kind {
    case .cut: return (still(0), still())
    case .fade: return (stay, still(t))
    case .dip: return (still(max(0, 1 - 2 * t)), still(max(0, 2 * t - 1)))
    case .blur: return (with(u) { $0.blur = 24 * t }, with(t) { $0.blur = 24 * u })
    case .pushLeft: return push(1, 0)
    case .pushRight: return push(-1, 0)
    case .pushUp: return push(0, 1)
    case .pushDown: return push(0, -1)
    case .coverLeft: return slide(1, 0)
    case .coverRight: return slide(-1, 0)
    case .coverUp: return slide(0, 1)
    case .coverDown: return slide(0, -1)
    case .wipeLeft: return wipe(.rect(top: 0, right: 0, bottom: 0, left: u), .rect(top: 0, right: t, bottom: 0, left: 0))
    case .wipeRight: return wipe(.rect(top: 0, right: u, bottom: 0, left: 0), .rect(top: 0, right: 0, bottom: 0, left: t))
    case .wipeUp: return wipe(.rect(top: u, right: 0, bottom: 0, left: 0), .rect(top: 0, right: 0, bottom: t, left: 0))
    case .wipeDown: return wipe(.rect(top: 0, right: 0, bottom: u, left: 0), .rect(top: t, right: 0, bottom: 0, left: 0))
    case .split: return (stay, with { $0.clip = .rect(top: 0, right: u / 2, bottom: 0, left: u / 2) })
    case .splitV: return (stay, with { $0.clip = .rect(top: u / 2, right: 0, bottom: u / 2, left: 0) })
    // 0.72 of the CSS reference radius reaches the corners.
    case .iris: return (stay, with { $0.clip = .circle(0.72 * t) })
    case .zoomIn: return (with(u) { $0.scale = 1 + 0.15 * t }, with(t) { $0.scale = 1 - 0.15 * u })
    case .zoomOut: return (with(u) { $0.scale = 1 - 0.15 * t }, with(t) { $0.scale = 1 + 0.15 * u })
    }
}
