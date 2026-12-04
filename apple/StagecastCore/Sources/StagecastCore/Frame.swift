import Foundation

// What an output window draws: a port of `buildFrame` in src/operator/frame.ts. Media, overlays,
// timers and the lower third are added by later plans (new fields with defaults).

/// An extra text box on a slide, with its style already resolved.
public struct FrameBox: Sendable, Equatable {
    public var text: String
    public var frame: BoxFrame
    public var theme: Theme
}

public struct Frame: Sendable, Equatable {
    public var songTitle: String
    public var label: String
    public var text: String
    public var footer: String
    /// The text of the slide that Next would show, for the stage display.
    public var nextText: String
    public var bg: Background
    public var blackout: Bool
    public var clearText: Bool
    public var message: String
    public var theme: Theme
    /// Position of the main text; nil = the standard margins.
    public var textFrame: BoxFrame?
    public var boxes: [FrameBox]
    public var transition: TransitionKind
    public var transitionMs: Int

    /// Nothing on screen (shown before the operator sends anything).
    public static let empty = Frame(songTitle: "", label: "", text: "", footer: "", nextText: "", bg: .transparent, blackout: false,
                                    clearText: false, message: "", theme: .default, textFrame: nil, boxes: [], transition: .fade, transitionMs: 500)
}

public func buildFrame(show: ShowState, ctx: ShowContext, look: LibraryLook, message: String,
                       transition: TransitionKind, transitionMs: Int) -> Frame {
    let song = ctx.liveSong(show)
    let slide = song.flatMap { $0.slides.indices.contains(show.slide) ? $0.slides[show.slide] : nil }
    var nextText = ""
    if let song, slide != nil {
        if song.slides.indices.contains(show.slide + 1) {
            nextText = song.slides[show.slide + 1].text
        } else if ctx.liveOnShown(show) {
            // After the last slide, Next goes to the following item of the service on show.
            nextText = ctx.itemSong(ctx.stepItem(from: show.item, dir: 1))?.slides.first?.text ?? ""
        } else {
            nextText = ctx.itemSong(ctx.firstSong)?.slides.first?.text ?? ""
        }
    }
    // A media item's picture or video goes on the media layer, so its own slide is see-through.
    let bg: Background = song?.kind == "media" ? .transparent : (slide?.bg ?? song?.bg ?? .transparent)
    let theme = themeFor(look.theme, presets: look.presets, song: song, slide: slide)
    return Frame(
        songTitle: song?.title ?? "", label: slide?.label ?? "", text: slide?.text ?? "", footer: slide?.footer ?? "",
        nextText: nextText, bg: bg, blackout: show.blackout, clearText: show.clearText, message: message, theme: theme,
        textFrame: slide?.frame,
        boxes: (slide?.boxes ?? []).map { FrameBox(text: $0.text, frame: $0.frame, theme: theme.applying($0.style ?? [:])) },
        transition: transition, transitionMs: transitionMs)
}
