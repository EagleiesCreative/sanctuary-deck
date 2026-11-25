import StagecastCore
import SwiftUI

/// What the stage display shows; picked in Preferences and used by every stage output.
enum StageLayout: String, CaseIterable, Identifiable {
    case lyricsNext = "lyrics-next", lyrics, nextLarge = "next-large", clockTimer = "clock-timer"
    var id: String { rawValue }
    var name: String {
        switch self {
        case .lyricsNext: "Lyrics + Next"
        case .lyrics: "Lyrics only"
        case .nextLarge: "Next line large"
        case .clockTimer: "Clock & timer"
        }
    }
    /// Largest lyric size for this layout (% of height); the text shrinks to fit below it (STAGE_MAX in render.ts).
    var maxSize: Double {
        switch self {
        case .lyricsNext: 12
        case .lyrics: 16
        case .nextLarge: 6
        case .clockTimer: 12
        }
    }
}

/// What a stage layout puts on screen, as plain values (so it can be tested without drawing).
struct StageContent {
    let frame: Frame
    let layout: StageLayout

    var title: String { frame.label.isEmpty || frame.label == frame.songTitle ? frame.songTitle : "\(frame.songTitle) · \(frame.label)" }
    var currentText: String { frame.clearText || frame.blackout ? "" : frame.text }
    var showsCurrent: Bool { layout != .clockTimer }
    var showsNext: Bool { (layout == .lyricsNext || layout == .nextLarge) && !frame.nextText.isEmpty }
    var showsBigClock: Bool { layout == .clockTimer }
    var nextIsLarge: Bool { layout == .nextLarge }
    var maxSize: Double { min(frame.theme.size, layout.maxSize) }
    var message: String { frame.message }
    /// The current text is always centred, never shadowed, and fitted below the layout's maximum size.
    var theme: Theme {
        var t = frame.theme
        t.align = "center"; t.valign = "middle"; t.shadow = false; t.size = maxSize
        return t
    }
}

/// The stage display: song and clock on top, the current text, what comes next, and the message.
struct StageView: View {
    let frame: Frame
    let layout: StageLayout
    let now: Date

    private static let background = Color(red: 5 / 255, green: 7 / 255, blue: 11 / 255)
    private static let muted = Color(red: 0x8a / 255, green: 0xa0 / 255, blue: 0xc0 / 255)
    private static let nextText = Color(red: 0x7e / 255, green: 0x8e / 255, blue: 0xa8 / 255)
    private static let bright = Color(red: 0xe8 / 255, green: 0xee / 255, blue: 0xf8 / 255)

    var body: some View {
        GeometryReader { geo in
            let h = geo.size.height
            let content = StageContent(frame: frame, layout: layout)
            let clock = now.formatted(.dateTime.hour().minute())
            VStack(spacing: h * 0.016) {
                HStack {
                    Text(content.title)
                    Spacer()
                    if !content.showsBigClock { Text(clock) }
                }
                .font(.system(size: h * 0.032))
                .foregroundStyle(Self.muted)
                .lineLimit(1)

                if content.showsBigClock {
                    Text(clock)
                        .font(.system(size: h * 0.30, weight: .bold).monospacedDigit())
                        .foregroundStyle(Self.bright)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                if content.showsCurrent {
                    Canvas { context, size in
                        let block = layoutBlock(content.currentText, theme: content.theme, rect: Rect(x: 0, y: 0, w: size.width, h: size.height),
                                                frameH: h) { fontMeasure(for: $0, px: $1) }
                        context.withCGContext { cg in SlideDrawing.draw(block, in: cg, frameH: h) }
                    }
                    .opacity(content.nextIsLarge ? 0.7 : 1)
                    .frame(maxWidth: .infinity, maxHeight: content.nextIsLarge ? h * 0.30 : .infinity)
                }
                if content.showsNext { nextBlock(content, h) }
                HStack {
                    Spacer()
                    Text(content.message).font(.system(size: h * 0.05, weight: .bold)).foregroundStyle(Color(red: 1, green: 0.88, blue: 0.4))
                }
                .frame(minHeight: h * 0.09)
            }
            .padding(h * 0.024)
        }
        .background(Self.background)
    }

    private func nextBlock(_ c: StageContent, _ h: CGFloat) -> some View {
        VStack(alignment: c.nextIsLarge ? .center : .leading, spacing: h * 0.004) {
            Rectangle().fill(Color(red: 0x24 / 255, green: 0x30 / 255, blue: 0x47 / 255)).frame(height: 1)
            Text("NEXT").font(.system(size: h * 0.022, weight: .bold)).kerning(h * 0.022 * 0.12)
                .foregroundStyle(Color(red: 0x4d / 255, green: 0x5d / 255, blue: 0x78 / 255))
            Text(frame.nextText)
                .font(.system(size: c.nextIsLarge ? h * 0.09 : h * 0.04, weight: c.nextIsLarge ? .bold : .regular))
                .foregroundStyle(c.nextIsLarge ? Self.bright : Self.nextText)
                .multilineTextAlignment(c.nextIsLarge ? .center : .leading)
                .lineLimit(c.nextIsLarge ? nil : 3)
        }
        .frame(maxWidth: .infinity, maxHeight: c.nextIsLarge ? .infinity : h * 0.22, alignment: .topLeading)
    }
}
