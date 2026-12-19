// 生成应用图标：深色圆角背景 + 红色竖屏 + 播放三角。
import AppKit
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let S: CGFloat = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"

let cs = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
                          bytesPerRow: 0, space: cs,
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
    fatalError("无法创建画布")
}

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: cs, components: [r / 255, g / 255, b / 255, a])!
}

let full = CGRect(x: 0, y: 0, width: S, height: S)
let radius: CGFloat = 224

// 背景：圆角矩形裁剪 + 斜向渐变
ctx.saveGState()
ctx.addPath(CGPath(roundedRect: full, cornerWidth: radius, cornerHeight: radius, transform: nil))
ctx.clip()
let bg = CGGradient(colorsSpace: cs,
                    colors: [rgb(30, 14, 22), rgb(13, 13, 16), rgb(9, 9, 11)] as CFArray,
                    locations: [0, 0.55, 1])!
ctx.drawLinearGradient(bg, start: CGPoint(x: 0, y: S), end: CGPoint(x: S, y: 0), options: [])

// 背景红光
let glow = CGGradient(colorsSpace: cs,
                      colors: [rgb(255, 44, 85, 0.42), rgb(255, 44, 85, 0)] as CFArray,
                      locations: [0, 1])!
ctx.drawRadialGradient(glow, startCenter: CGPoint(x: 512, y: 470), startRadius: 60,
                       endCenter: CGPoint(x: 512, y: 470), endRadius: 520, options: [])

// 手机外框
let phone = CGRect(x: 336, y: 176, width: 352, height: 672)
let phonePath = CGPath(roundedRect: phone, cornerWidth: 86, cornerHeight: 86, transform: nil)
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 70, color: rgb(255, 44, 85, 0.55))
ctx.addPath(phonePath)
ctx.setFillColor(rgb(214, 26, 58))
ctx.fillPath()
ctx.restoreGState()

// 手机屏幕渐变
ctx.saveGState()
ctx.addPath(phonePath)
ctx.clip()
let screen = CGGradient(colorsSpace: cs,
                        colors: [rgb(255, 76, 108), rgb(196, 20, 52)] as CFArray,
                        locations: [0, 1])!
ctx.drawLinearGradient(screen, start: CGPoint(x: 336, y: 848), end: CGPoint(x: 688, y: 176), options: [])
// 顶部高光
let sheen = CGGradient(colorsSpace: cs,
                       colors: [rgb(255, 255, 255, 0.16), rgb(255, 255, 255, 0)] as CFArray,
                       locations: [0, 1])!
ctx.drawLinearGradient(sheen, start: CGPoint(x: 336, y: 848), end: CGPoint(x: 688, y: 560), options: [])
ctx.restoreGState()

// 刘海
let notch = CGRect(x: 462, y: 800, width: 100, height: 22)
ctx.addPath(CGPath(roundedRect: notch, cornerWidth: 11, cornerHeight: 11, transform: nil))
ctx.setFillColor(rgb(150, 14, 40))
ctx.fillPath()

// 播放三角
let tri = CGMutablePath()
tri.move(to: CGPoint(x: 452, y: 396))
tri.addLine(to: CGPoint(x: 452, y: 628))
tri.addLine(to: CGPoint(x: 636, y: 512))
tri.closeSubpath()
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -6), blur: 24, color: rgb(120, 0, 20, 0.45))
ctx.addPath(tri)
ctx.setFillColor(rgb(255, 255, 255))
ctx.fillPath()
ctx.restoreGState()

ctx.restoreGState()

guard let image = ctx.makeImage() else { fatalError("渲染失败") }
let url = URL(fileURLWithPath: out) as CFURL
guard let dest = CGImageDestinationCreateWithURL(url, UTType.png.identifier as CFString, 1, nil) else {
    fatalError("无法写出")
}
CGImageDestinationAddImage(dest, image, nil)
guard CGImageDestinationFinalize(dest) else { fatalError("写出失败") }
print("已生成 \(out)")
