import AppKit

// 메뉴 막대 아이콘. 한 가지 색(template image)이라 모양과 개수로 상태를 나눈다(docs/05-menu-bar-app.md 2.1절).
// 좌표는 docs/design/menu-bar-app.html 의 SVG(viewBox 26 × 20)와 같다
enum BridgeIcon {
    enum State: Hashable {
        case normal, lost, off
        case waiting(Int)
    }

    private static let size = NSSize(width: 22, height: 17)
    private static let scale = 22.0 / 26

    static func label(_ state: State) -> String {
        switch state {
        case .normal: String(localized: "peer-bridge: running")
        case .lost: String(localized: "peer-bridge: a computer is disconnected")
        case .off: String(localized: "peer-bridge: pbridged is stopped")
        case let .waiting(count): String(localized: "peer-bridge: \(count) waiting for you")
        }
    }

    static func image(_ state: State) -> NSImage {
        let count = if case let .waiting(count) = state { NSAttributedString(string: "\(count)", attributes: [.font: NSFont.menuBarFont(ofSize: 0)]) } else { NSAttributedString() }
        let countWidth = count.length == 0 ? 0 : ceil(count.size().width) + 3
        let image = NSImage(size: NSSize(width: size.width + countWidth, height: size.height), flipped: true) { _ in
            NSColor.black.set()
            NSGraphicsContext.saveGraphicsState()
            let transform = NSAffineTransform()
            transform.scale(by: scale)
            transform.concat()
            draw(state)
            NSGraphicsContext.restoreGraphicsState()
            count.draw(at: NSPoint(x: size.width + 3, y: (size.height - count.size().height) / 2))
            return true
        }
        image.isTemplate = true
        return image
    }

    private static func draw(_ state: State) {
        if state == .lost {
            stroke { path in
                path.move(to: point(3.5, 13))
                path.curve(to: point(8.6, 6.4), controlPoint1: point(4.3, 9.6), controlPoint2: point(6, 7.6))
                path.line(to: point(8.6, 13))
                path.move(to: point(22.5, 13))
                path.curve(to: point(17.4, 6.4), controlPoint1: point(21.7, 9.6), controlPoint2: point(20, 7.6))
                path.line(to: point(17.4, 13))
                line(path, 1, 13, 8.6, 13)
                line(path, 17.4, 13, 25, 13)
            }
            return drawEnds()
        }
        if state == .off { NSColor.black.withAlphaComponent(0.55).set() }
        stroke { path in
            path.move(to: point(4, 13))
            path.curve(to: point(22, 13), controlPoint1: point(7, 3.5), controlPoint2: point(19, 3.5))
            line(path, 1.5, 13, 24.5, 13)
            line(path, 9, 7.6, 9, 13)
            line(path, 13, 6.2, 13, 13)
            line(path, 17, 7.6, 17, 13)
        }
        guard state == .off else { return drawEnds() }
        NSColor.black.set()
        stroke { line($0, 5, 18.5, 21, 1.5) }
    }

    private static func drawEnds() {
        for x in [4.0, 22] { NSBezierPath(ovalIn: NSRect(x: x - 1.7, y: 14.7, width: 3.4, height: 3.4)).fill() }
    }

    private static func point(_ x: Double, _ y: Double) -> NSPoint { NSPoint(x: x, y: y) }

    private static func line(_ path: NSBezierPath, _ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) {
        path.move(to: point(x1, y1))
        path.line(to: point(x2, y2))
    }

    private static func stroke(_ build: (NSBezierPath) -> Void) {
        let path = NSBezierPath()
        path.lineWidth = 1.7
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        build(path)
        path.stroke()
    }
}
