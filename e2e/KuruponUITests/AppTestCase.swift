import SQLite3
import XCTest

/// 画面の操作の土台。要素は画面の言葉（読み上げの名前）で探す。
/// 3D の場面は WebView の中で、その中のボタンと文字も同じ名前で見つかる。押すのは要素の中心の座標にする
/// （WebView の中の要素は、isHittable が当てにならないため）。絵（alt が空の画像）は要素として見えない。
class AppTestCase: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.yjn279.kurupon")

    /// tap で押した回数。
    private(set) var taps = 0

    override func setUpWithError() throws {
        continueAfterFailure = false
        app.launchArguments = ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
    }

    override func tearDown() { app.terminate() }

    /// 失敗したときの画面を failed-<テスト名>.png に残す。
    override func record(_ issue: XCTIssue) {
        shot("failed-" + testName)
        super.record(issue)
    }

    var testName: String {
        String(name.filter { $0.isLetter || $0.isNumber || $0 == " " }.split(separator: " ").last!)
    }

    // MARK: 起動

    /// アプリを止め、端末に残した物をすべて消して起動し、機械の一覧が出るまでを測る。
    func launchFresh() throws {
        app.terminate()
        try wipe()
        launch("起動 → 機械の一覧（初めて）")
    }

    /// 回して出る品は毎回変わるので、決まった品は、手元にある形で端末の控えに書いてから起動する。
    /// sets には、自分の機械を控えの形（JSON）で書く。
    func launchOwning(_ items: [String], sets: String = "") throws {
        app.terminate()
        try wipe()
        let capsules = items.map {
            #"{"id":"\#($0)","itemId":"\#($0)","owner":"me","pulled":false,"freeOn":null,"yen":0,"createdAt":"2027-01-01T00:00:00Z","opened":true}"#
        }.joined(separator: ",")
        let state = #"{"anonymous":true,"sets":[\#(sets)],"capsules":[\#(capsules)],"purchases":[],"trades":[],"makes":{},"payouts":{},"blocked":false,"wants":[],"friend":true,"made":0}"#
        let folder = ProcessInfo.processInfo.environment["APP_DATA"]! + "/Documents/SQLite"
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        var database: OpaquePointer?
        XCTAssertEqual(sqlite3_open(folder + "/ExpoSQLiteStorage", &database), SQLITE_OK)
        let sql = "CREATE TABLE storage (key TEXT PRIMARY KEY NOT NULL, value TEXT);"
            + "INSERT INTO storage VALUES ('kurupon-demo', '\(state)'); PRAGMA user_version = 1;"
        XCTAssertEqual(sqlite3_exec(database, sql, nil, nil, nil), SQLITE_OK)
        sqlite3_close(database)
        launch("起動 → 機械の一覧（品を持って）")
    }

    func launch(_ step: String) {
        timed(step, { app.launch() }, until: button("このアプリについて"))
        wait(button(containing: "いろいろなカエル"))
    }

    /// 端末の控えに残っている値。
    func stored(_ key: String) throws -> String {
        var database: OpaquePointer?
        var statement: OpaquePointer?
        defer {
            sqlite3_finalize(statement)
            sqlite3_close(database)
        }
        let file = ProcessInfo.processInfo.environment["APP_DATA"]! + "/Documents/SQLite/ExpoSQLiteStorage"
        XCTAssertEqual(sqlite3_open(file, &database), SQLITE_OK)
        XCTAssertEqual(sqlite3_prepare_v2(database, "SELECT value FROM storage WHERE key = '\(key)'", -1, &statement, nil), SQLITE_OK)
        XCTAssertEqual(sqlite3_step(statement), SQLITE_ROW, "控えに \(key) がありません")
        return String(cString: try XCTUnwrap(sqlite3_column_text(statement, 0)))
    }

    private func wipe() throws {
        let data = ProcessInfo.processInfo.environment["APP_DATA"]!
        precondition(data.contains("/CoreSimulator/Devices/"), "シミュレータの外は消しません: \(data)")
        let files = FileManager.default
        for folder in ["Documents", "Library", "tmp"] {
            let path = data + "/" + folder
            for child in (try? files.contentsOfDirectory(atPath: path)) ?? [] {
                try files.removeItem(atPath: path + "/" + child)
            }
        }
    }

    // MARK: 要素

    private func query(_ query: XCUIElementQuery, _ format: String, _ value: String) -> XCUIElement {
        query.matching(NSPredicate(format: format, value)).firstMatch
    }

    func button(_ label: String) -> XCUIElement { query(app.buttons, "label == %@", label) }

    func button(containing text: String) -> XCUIElement { query(app.buttons, "label CONTAINS %@", text) }

    /// 種類を問わず、名前が同じ要素。色の丸のように、ボタンに見えない物に使う。
    func element(_ label: String) -> XCUIElement { query(app.descendants(matching: .any), "label == %@", label) }

    func text(_ text: String) -> XCUIElement { query(app.descendants(matching: .any), "label CONTAINS %@", text) }

    /// 下のタブ。iPhone では「まわす, tab, 1 of 4」のように読み上げる。
    func tab(_ label: String) -> XCUIElement { query(app.descendants(matching: .any), "label BEGINSWITH %@", label + ", ") }

    func field(_ label: String) -> XCUIElement {
        let types = [XCUIElement.ElementType.textField, .textView].map(\.rawValue)
        return app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@ AND elementType IN %@", label, types)).firstMatch
    }

    // MARK: 待つ

    func waitUntil(_ what: String, timeout: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() {
            if Date() > deadline { return XCTFail("\(what)、になりません", file: file, line: line) }
            Thread.sleep(forTimeInterval: 0.1)
        }
    }

    /// 要素が出て、押せる状態になるまで待つ。
    func wait(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        waitUntil("\(element) が出て押せる", file: file, line: line) { element.exists && element.isEnabled }
    }

    // MARK: 操作

    /// 動きが止まるのを待ってから、要素の中心を押す。画面より下にあれば送る。
    func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        wait(element, file: file, line: line)
        var last = CGRect.null
        waitUntil("\(element) が止まる", file: file, line: line) {
            let frame = element.frame
            if frame.midY > app.frame.maxY {
                app.swipeUp()
                return false
            }
            defer { last = frame }
            return frame == last
        }
        taps += 1
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// action をしてから next が押せる状態で出るまでの時間を残す。
    func timed(_ step: String, _ action: () -> Void, until next: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let start = Date()
        action()
        wait(next, file: file, line: line)
        note(step, seconds: Date().timeIntervalSince(start))
    }

    /// 押してから next が出るまでを測る。時間には、押す前の待ちを含めない。
    func tap(_ element: XCUIElement, then next: XCUIElement, _ step: String, file: StaticString = #filePath, line: UInt = #line) {
        wait(element, file: file, line: line)
        Thread.sleep(forTimeInterval: 0.3)
        taps += 1
        timed(step, {
            element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }, until: next, file: file, line: line)
    }

    /// 絵がそろうまでの時間を残す。絵は要素として見えないので、画面の画像が 3 秒変わらなくなるまで待ち、
    /// 呼んでから最後に変わるまでを測る。
    func measurePictures(_ step: String) {
        let start = Date()
        var changed = start
        var last = pixels()
        while Date().timeIntervalSince(changed) < 3 {
            if Date().timeIntervalSince(start) > 40 { return XCTFail("\(step)、の画面が止まりません") }
            Thread.sleep(forTimeInterval: 0.2)
            let now = pixels()
            if now != last {
                last = now
                changed = Date()
            }
        }
        note(step, seconds: changed.timeIntervalSince(start))
    }

    /// 時計の出る上端を除いた、画面の小さな写し。
    func pixels() -> [UInt8] {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        let top = image.height / 12
        let body = image.cropping(to: CGRect(x: 0, y: top, width: image.width, height: image.height - top))!
        var buffer = [UInt8](repeating: 0, count: 98 * 196)
        buffer.withUnsafeMutableBytes { bytes in
            CGContext(data: bytes.baseAddress, width: 98, height: 196, bitsPerComponent: 8, bytesPerRow: 98,
                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
                .draw(body, in: CGRect(x: 0, y: 0, width: 98, height: 196))
        }
        return buffer
    }

    // MARK: 残す

    private var shots: URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["SHOTS"]!) }

    /// 画面の画像を <名前>.png に残す。
    func shot(_ name: String) {
        try! XCUIScreen.main.screenshot().pngRepresentation.write(to: shots.appendingPathComponent(name + ".png"))
    }

    /// before から後に押した回数を残す。
    func noteTaps(_ step: String, since before: Int) {
        note(step, "\(taps - before)回")
    }

    private func note(_ step: String, seconds: TimeInterval) {
        note(step, String(format: "%.1f秒", seconds))
    }

    private func note(_ step: String, _ value: String) {
        let file = shots.deletingLastPathComponent().appendingPathComponent("timings.tsv")
        let line = "\(value)\t\(step)\t\(testName)\n"
        if !FileManager.default.fileExists(atPath: file.path) { FileManager.default.createFile(atPath: file.path, contents: nil) }
        let handle = try! FileHandle(forWritingTo: file)
        handle.seekToEndOfFile()
        handle.write(Data(line.utf8))
        handle.closeFile()
    }
}
