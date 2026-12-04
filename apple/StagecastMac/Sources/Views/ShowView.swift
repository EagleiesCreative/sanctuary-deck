import StagecastCore
import SwiftUI

struct ShowView: View {
    @Environment(AppModel.self) private var app

    private var liveSong: Song? { app.ctx.liveSong(app.show) }
    private var cardsItem: Int { app.show.selected >= 0 ? app.show.selected : app.show.item }

    var body: some View {
        let fromLive = app.show.selected < 0          // nothing highlighted: the cards are the live song's own
        let song = app.selectedSong ?? (fromLive ? liveSong : nil)
        let cards = ShowCards.cards(for: song, item: cardsItem, show: app.show, liveHere: fromLive || app.ctx.liveOnShown(app.show))
        VStack(spacing: 8) {
            header
            if let offer = app.pendingResume { resumeBanner(offer) }
            controls
            preview
            Divider()
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 170), spacing: 8)], spacing: 8) {
                    ForEach(cards) { card in cardView(card, fromLive: fromLive) }
                }
                .padding(.bottom, 8)
            }
            .overlay { if cards.isEmpty { Text("Select a song in the playlist to see its slides.").font(.callout).foregroundStyle(.secondary) } }
        }
        .padding(10)
    }

    private var header: some View {
        HStack(spacing: 6) {
            Circle().fill(app.show.item >= 0 ? Color.red : .secondary.opacity(0.4)).frame(width: 8, height: 8)
            if let song = liveSong, app.show.item >= 0, song.slides.indices.contains(app.show.slide) {
                Text(song.title).font(.headline)
                Text("\(song.slides[app.show.slide].label) · slide \(app.show.slide + 1) of \(song.slides.count)").font(.caption).foregroundStyle(.secondary)
            } else {
                Text("Nothing live").font(.headline).foregroundStyle(.secondary)
            }
            Spacer()
        }
    }

    private func resumeBanner(_ offer: AppModel.ResumeOffer) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "arrow.counterclockwise")
            Text("Resume “\(offer.title)” at slide \(offer.slide + 1)?").font(.callout)
            Spacer()
            Button("Resume") { app.resume() }.keyboardShortcut(.defaultAction)
            Button("No thanks") { app.dismissResume() }
        }
        .buttonStyle(.bordered).controlSize(.small)
        .padding(6)
        .background(RoundedRectangle(cornerRadius: 5).fill(Color.accentColor.opacity(0.12)))
    }

    private var controls: some View {
        HStack(spacing: 6) {
            Button { app.prev() } label: { Label("Previous", systemImage: "chevron.left") }
            Button { app.next() } label: { Label("Next", systemImage: "chevron.right") }
            Divider().frame(height: 14)
            Button { app.toggleBlackout() } label: { Label("Blackout", systemImage: "moon.fill") }
                .tint(app.show.blackout ? .red : nil)
            Button { app.toggleClear() } label: { Label("Hide text", systemImage: "text.slash") }
                .tint(app.show.clearText ? .orange : nil)
            Button { app.clearSlide() } label: { Label("Clear", systemImage: "xmark") }
            Spacer()
        }
        .buttonStyle(.bordered).controlSize(.small)
        .disabled(app.shownItems.isEmpty && app.show.item < 0)
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 3) {
            SlideView(frame: app.frame)
                .aspectRatio(16 / 9, contentMode: .fit)
                .frame(maxHeight: 220)
                .clipShape(RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).stroke(.separator))
            let next = app.frame.nextText.split(separator: "\n").first.map(String.init) ?? ""
            Text(app.show.blackout ? "Blackout" : app.show.clearText ? "Text hidden" : next.isEmpty ? " " : "Next: \(next)")
                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
    }

    private func cardView(_ card: ShowCard, fromLive: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("\(card.number) · \(card.label)").font(.caption2.weight(.semibold)).foregroundStyle(.secondary).lineLimit(1)
            Text(card.text).font(.callout).lineLimit(4).frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .padding(7)
        .frame(minHeight: 70, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 5).fill(card.isLive ? Color.red.opacity(0.14) : Color(nsColor: .controlBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 5).stroke(card.isLive ? Color.red : Color(nsColor: .separatorColor), lineWidth: card.isLive ? 1.5 : 1))
        .contentShape(Rectangle())
        .onTapGesture { app.openSlide(card.id, item: cardsItem, fromLive: fromLive) }
    }
}
