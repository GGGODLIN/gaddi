import ActivityKit
import SwiftUI
import WidgetKit

@main
struct IslandWidgetBundle: WidgetBundle {
  var body: some Widget {
    IslandLiveActivity()
    RestartIslandControl()
  }
}

struct RestartIslandControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    // A kind only has to be unique inside this app, so any build can keep it. Renaming it would
    // drop the button from every Control Center it has already been added to.
    StaticControlConfiguration(kind: "com.gggodlin.collieisland.restart") {
      ControlWidgetButton(action: RestartIslandIntent()) {
        Label("Restart island", systemImage: "pawprint.fill")
      }
    }
    .displayName("Restart Gaddi island")
  }
}

struct IslandLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: IslandAttributes.self) { context in
      LockScreenView(state: context.state, stale: context.isStale)
        .padding(14)
        .widgetURL(tapURL(context.state))
    } dynamicIsland: { context in
      let s = context.state
      let status = IslandStatus(s, stale: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          StatusMark(status: status, size: 30).padding(.leading, 8)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if status.isLive { CountGlyphs(state: s).padding(.trailing, 8) }
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 2) {
            Text(s.headline).font(.headline).lineLimit(1)
            StatusLine(state: s, status: status)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          // The island's round corners cut into the first letter of the last line without this.
          .padding(.horizontal, 8)
          .padding(.bottom, 4)
        }
      } compactLeading: {
        StatusMark(status: status, size: 18)
      } compactTrailing: {
        CompactStatus(status: status)
      } minimal: {
        HStack(spacing: 2) {
          StatusMark(status: status, size: 15)
          Image(systemName: status.symbol).font(.system(size: 10, weight: .bold))
            .foregroundStyle(status.color)
        }
        .accessibilityElement()
        .accessibilityLabel(status.short)
      }
      .keylineTint(status.color)
      .widgetURL(tapURL(s))
    }
  }
}

// A pairing problem sends the tap to the pair form: a pane cannot be read until it is fixed.
private func tapURL(_ s: IslandAttributes.ContentState) -> URL {
  s.pairing == nil ? Deeplink.url(paneId: s.paneId) : Deeplink.pairURL
}

struct LockScreenView: View {
  let state: IslandAttributes.ContentState
  let stale: Bool

  var body: some View {
    let status = IslandStatus(state, stale: stale)
    HStack(alignment: .top, spacing: 10) {
      StatusMark(status: status, size: 30)
      VStack(alignment: .leading, spacing: 2) {
        Text(state.headline).font(.headline).lineLimit(1)
        StatusLine(state: state, status: status)
        if status.isLive {
          Text(countsLine(state)).font(.caption).foregroundStyle(.secondary)
        }
      }
      Spacer(minLength: 0)
    }
  }
}

/// How the most urgent thing reads, once for every presentation. The symbol is what tells the states
/// apart for someone who cannot tell the colours apart, so no two states share one.
struct IslandStatus {
  let color: Color
  let symbol: String
  /// The compact island's words.
  let short: String
  /// The line under the headline when there is no detail to show; empty when nothing is going on.
  let line: String
  /// The number beside the symbol where the words do not fit.
  var count: Int?
  /// False when the counts are old or were never read.
  var isLive = true

  static let needsSymbol = "hand.raised.fill"
  static let readySymbol = "checkmark"
  static let workingSymbol = "ellipsis"

  init(_ s: IslandAttributes.ContentState, stale: Bool) {
    if stale {
      (color, symbol, isLive) = (.gray, "pause.fill", false)
      short = String(localized: "Stopped")
      line = String(localized: "Gaddi app stopped updating")
    } else if let pairing = s.pairing {
      (color, symbol, isLive) = (.orange, "key.fill", false)
      switch pairing {
      case .unpaired: short = String(localized: "Unpaired")
      case .revoked: short = String(localized: "Revoked")
      case .expired: short = String(localized: "Expired")
      }
      line = s.detail
    } else if s.offline {
      (color, symbol, isLive) = (.gray, "wifi.slash", false)
      short = String(localized: "Offline")
      line = String(localized: "Can't reach Gaddi")
    } else {
      switch s.bucket {
      case .needs:
        (color, symbol, count) = (.red, Self.needsSymbol, s.needs)
        short = String(localized: "\(s.needs) waiting")
        line = String(localized: "Waiting for you")
      case .ready:
        (color, symbol, count) = (.green, Self.readySymbol, s.ready)
        short = String(localized: "\(s.ready) done")
        line = String(localized: "Done")
      case .working:
        (color, symbol, count) = (.blue, Self.workingSymbol, s.working)
        short = String(localized: "\(s.working) working")
        line = String(localized: "Working")
      case .recent:
        (color, symbol) = (.gray, "moon.zzz.fill")
        short = "—"
        line = ""
      }
    }
  }
}

// Collie's own mark, tinted by the most urgent bucket, so the island reads as Collie at a glance.
// Hidden from VoiceOver: the words or the label beside it say the same.
struct StatusMark: View {
  let status: IslandStatus
  let size: CGFloat

  var body: some View {
    Image("CollieMark")
      .resizable()
      .renderingMode(.template)
      .scaledToFit()
      .foregroundStyle(status.color)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

/// The compact island's words, or the symbol and number where each side narrows to 28pt: in
/// landscape, or beside another app's island. Only iOS 27 has those, and there the words broke in two.
private struct CompactStatus: View {
  let status: IslandStatus

  var body: some View {
    // The release .ipa may be built with an older Xcode, whose SDK does not know the value.
    #if compiler(>=6.4)
      if #available(iOS 27.0, *) {
        LimitedWidth(limited: { StatusGlyph(status: status) }, regular: { words })
      } else {
        words
      }
    #else
      words
    #endif
  }

  private var words: some View {
    Text(status.short).font(.caption2.weight(.medium)).monospacedDigit()
      .lineLimit(1).minimumScaleFactor(0.5)
  }
}

#if compiler(>=6.4)
  @available(iOS 27.0, *)
  private struct LimitedWidth<Limited: View, Regular: View>: View {
    @Environment(\.isDynamicIslandLimitedInWidth) private var isLimited
    @ViewBuilder let limited: Limited
    @ViewBuilder let regular: Regular

    var body: some View {
      if isLimited { limited } else { regular }
    }
  }
#endif

/// The status in 28pt: the symbol and, where there is one, the number.
private struct StatusGlyph: View {
  let status: IslandStatus

  var body: some View {
    HStack(spacing: 1) {
      Image(systemName: status.symbol).font(.system(size: 10, weight: .bold))
        .foregroundStyle(status.color)
      if let count = status.count {
        Text("\(count)").font(.caption.weight(.semibold)).monospacedDigit()
      }
    }
    .fixedSize()
    .accessibilityElement()
    .accessibilityLabel(status.short)
  }
}

/// The three counts beside the camera, where the words wrapped onto a second line.
private struct CountGlyphs: View {
  let state: IslandAttributes.ContentState

  var body: some View {
    HStack(spacing: 8) {
      count(state.needs, IslandStatus.needsSymbol)
      count(state.ready, IslandStatus.readySymbol)
      count(state.working, IslandStatus.workingSymbol)
    }
    .font(.caption.weight(.medium))
    .foregroundStyle(.secondary)
    .fixedSize()
    .accessibilityElement()
    .accessibilityLabel(countsLine(state))
  }

  private func count(_ n: Int, _ symbol: String) -> some View {
    HStack(spacing: 2) {
      Image(systemName: symbol).imageScale(.small)
      Text("\(n)").monospacedDigit()
    }
  }
}

/// The symbol and what the top pane is doing, or its status in words when the detail is off.
private struct StatusLine: View {
  let state: IslandAttributes.ContentState
  let status: IslandStatus

  var body: some View {
    let text = status.isLive && !state.detail.isEmpty ? state.detail : status.line
    if !text.isEmpty {
      HStack(alignment: .firstTextBaseline, spacing: 5) {
        Image(systemName: status.symbol).font(.caption.weight(.bold)).foregroundStyle(status.color)
          .accessibilityHidden(true)
        Text(text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
      }
    }
  }
}

private func countsLine(_ s: IslandAttributes.ContentState) -> String {
  String(localized: "Waiting \(s.needs) · Done \(s.ready) · Working \(s.working)")
}
