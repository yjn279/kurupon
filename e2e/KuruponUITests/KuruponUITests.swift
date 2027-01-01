import XCTest

/// iPhone でしか分からない流れ。1 つずつがアプリのデータを消して始まる。
/// 操作は指の動きで行い、結果は手元のサーバーの中身で確かめる。
final class KuruponUITests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.yjn279.kurupon")
    /// 機械の絵が置かれている枠（幅 390 × 高さ 368 の比）。
    var cabinet = CGRect.zero
    /// 開いた機械が、しかくい形か。寄り方が違う。
    var box = true
    /// 表示と返事を待つ長さの上限。混んだ Mac でのシミュレーターは、描くのに数十秒かかる。
    let patience: TimeInterval = 120

    override func setUp() {
        continueAfterFailure = false
        app.launchArguments = ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
    }

    override func tearDown() { app.terminate() }

    // MARK: 試験

    func test1Launch() throws {
        try launchFresh()
        XCTAssertEqual(try rows("SELECT id FROM users").count, 1, "起動した利用者がサーバーにいません")
        _ = still()
        shoot("machines")
    }

    func test2Touch() throws {
        try launchFresh()
        let user = try newestUser()
        try openMachine()
        try insertCoin(user, 1)
        try turnAndOpen(user, 1)
        // 回して見る。案内が消えた後の絵が変わる
        Thread.sleep(forTimeInterval: 7)
        let before = still()
        drag(screen(0.3, 0.45), to: screen(0.7, 0.45))
        Thread.sleep(forTimeInterval: 7)
        XCTAssertFalse(same(still(), before), "なぞっても、品の向きが変わりません")
        // 次の硬貨を上へはじくと、機械の画面へ戻る。硬貨はまだ入らない
        let again = element(containing: "もう一度", in: app.staticTexts).frame
        flick(point(again.midX, again.midY), to: point(again.midX, again.midY - 200))
        // 「無料 ×」と回数は、別の文字として読める
        XCTAssertTrue(app.staticTexts["9"].waitForExistence(timeout: patience), "はじいても、機械の画面へ戻りません")
        XCTAssertEqual(app.state, .runningForeground)
        XCTAssertEqual(try items(user).count, 1, "はじいただけで、硬貨が入りました")
        _ = still()
        try insertCoin(user, 2)
        try turnAndOpen(user, 2)
        // 下へ引くと、たなへ。指はホームバーの所まで下ろす
        let pull = element(containing: "下へ引いて", in: app.staticTexts).frame
        drag(point(pull.midX, pull.midY), to: point(pull.midX, app.frame.height - 2))
        let item = try items(user)[0]
        XCTAssertTrue(element(containing: "うちのみんな", in: app.staticTexts).waitForExistence(timeout: patience), "下へ引いても、たなに出ません")
        XCTAssertEqual(app.state, .runningForeground, "下へ引くと、アプリが隠れました")
        XCTAssertTrue(app.tabBars.buttons["たな"].isSelected)
        _ = still()
        shoot("shelf")
        // 持っている品を開き、端からなぞって戻る
        tap(element(containing: item, in: app.buttons))
        let trade = app.buttons["交換に出す"]
        XCTAssertTrue(trade.waitForExistence(timeout: patience), "持っている品の画面が出ません")
        _ = still()
        shoot("item")
        drag(screen(0, 0.5), to: screen(0.9, 0.5))
        XCTAssertTrue(trade.waitForNonExistence(timeout: patience), "端からなぞっても、戻りません")
    }

    func test3Keep() throws {
        try launchFresh()
        let user = try newestUser()
        signIn()
        waitUntil("サインインがサーバーに届く") { try number("SELECT count(*) AS n FROM users WHERE id = '\(user)' AND apple_sub IS NOT NULL") == 1 }
        XCTAssertTrue(element(containing: "手持ち", in: app.staticTexts).waitForExistence(timeout: patience), "買う画面が出ません")
        _ = still()
        shoot("shop")
        relaunch()
        try openMachine()
        try insertCoin(user, 1)
        try turnAndOpen(user, 1)
        let item = try items(user)[0]
        let users = try number("SELECT count(*) AS n FROM users")
        relaunch()
        openShelf(item)
        XCTAssertEqual(try number("SELECT count(*) AS n FROM users"), users, "起動し直すと、利用者が増えました")
        XCTAssertEqual(try items(user).count, 1)
    }

    func test4Return() throws {
        try launchFresh()
        let user = try newestUser()
        try openMachine()
        try insertCoin(user, 1)
        let before = still()
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        Thread.sleep(forTimeInterval: 3)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(same(still(), before), "戻ると、絵が変わりました")
        // コインは入れ直さずに、続きから回せる
        try turnAndOpen(user, 1)
        XCTAssertEqual(try items(user).count, 1)
    }

    // MARK: 起動

    func launchFresh() throws {
        app.terminate()
        try wipe()
        relaunch()
    }

    /// 起動して、一覧の絵がそろうまで待つ。
    func relaunch() {
        app.terminate()
        app.launch()
        waitUntil("一覧の絵がそろう") {
            let shown = try machineRows().filter { $0.frame.maxY < app.frame.height * 0.9 }
            let image = XCUIScreen.main.screenshot().image
            return !shown.isEmpty && shown.allSatisfy { colored(image, $0.frame) > 0.1 }
        }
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

    // MARK: 画面の操作

    /// 一覧に出ている機械。名前はサーバーから読む。
    func machineRows() throws -> [XCUIElement] {
        try rows("SELECT name FROM sets WHERE status = 'live'")
            .map { element(containing: $0["name"] as! String, in: app.buttons) }
            .filter(\.exists)
    }

    func openMachine() throws {
        let row = try machineRows().min { $0.frame.minY < $1.frame.minY }!
        let machine = try rows("SELECT name, shape FROM sets WHERE status = 'live'").first { row.label.contains($0["name"] as! String) }!
        box = machine["shape"] as! String == "box"
        row.tap()
        // 絵は、機械の画面の上端から、確率の面の上の余白までの中央にある
        let odds = element(containing: "定番", in: app.staticTexts)
        XCTAssertTrue(odds.waitForExistence(timeout: patience), "機械の画面が出ません")
        _ = still()
        shoot("machine-coin")
        let stage = app.webViews.allElementsBoundByIndex.last!.frame
        let bay = odds.frame.minY - 26 - stage.minY
        let width = min(stage.width * 1.06, bay * 390 / 368)
        let height = width * 368 / 390
        cabinet = CGRect(x: stage.midX - width / 2 + width * 0.015, y: stage.minY + (bay - height) / 2, width: width, height: height)
    }

    /// サインインの案内は、手持ちのコインから開く。
    func signIn() {
        tap(element(containing: "コイン ", in: app.buttons))
        tap(element(containing: "Apple", in: app.buttons))
    }

    /// たなを開き、サーバーが持たせた品が出るのを待つ。
    func openShelf(_ item: String) {
        tap(app.tabBars.buttons["たな"])
        XCTAssertTrue(element(containing: item, in: app.descendants(matching: .any)).waitForExistence(timeout: patience), "たなに \(item) がありません")
    }

    /// 投入口まで、コインを指で運ぶ。count 個目の品がサーバーにできるまで繰り返す。
    func insertCoin(_ user: String, _ count: Int) throws {
        waitUntil("コインが入る") {
            drag(machine(324, 216), to: machine(190, 238))
            return try waits(3) { try items(user).count == count }
        }
        _ = still()
        shoot("machine-handle")
    }

    /// 取っ手をまわし、受け口のカプセルをタップして、ひねる。
    func turnAndOpen(_ user: String, _ count: Int) throws {
        // 硬貨を入れた後は、操作する所へ寄る。[倍率、左上がずれる長さ]
        let handle: (CGFloat, CGFloat, CGFloat) = box ? (1.15, 32, -30) : (1.08, 39, -7)
        let outlet: (CGFloat, CGFloat, CGFloat) = box ? (1.1, 39, -29) : (1.05, 47, -7)
        let take = element(containing: "取り出す", in: app.staticTexts)
        waitUntil("カプセルが落ちる") {
            // 指はまっすぐにしか動かせないので、取っ手の中心の上を何度も横切る
            for _ in 0..<3 { drag(machine(69, 205, handle), to: machine(149, 205, handle)) }
            return take.waitForExistence(timeout: 5)
        }
        _ = still()
        shoot("machine-outlet")
        machine(135, 305, outlet).tap()
        XCTAssertTrue(element(containing: "ひねるか", in: app.staticTexts).waitForExistence(timeout: patience), "カプセルが手元に来ません")
        _ = still()
        shoot("capsule")
        let pull = element(containing: "下へ引いて", in: app.staticTexts)
        waitUntil("カプセルが開く") {
            drag(screen(0.65, 0.42), to: screen(0.2, 0.42))
            return try waits(4) { try number("SELECT count(*) AS n FROM capsules WHERE owner_id = '\(user)' AND opened_at IS NOT NULL") == count }
        }
        XCTAssertTrue(pull.waitForExistence(timeout: patience), "品が出ません")
        // 印と言葉が出ている間に撮る
        Thread.sleep(forTimeInterval: 3.5)
        shoot("prize")
    }

    /// 機械の絵（幅 390 の絵）の上の位置。zoom は、操作する所へ寄った後の見た目。
    func machine(_ x: CGFloat, _ y: CGFloat, _ zoom: (CGFloat, CGFloat, CGFloat) = (1, 0, 0)) -> XCUICoordinate {
        let scale = cabinet.width / 390
        return point(cabinet.minX + (x * zoom.0 + zoom.1) * scale, cabinet.minY + (y * zoom.0 + zoom.2) * scale)
    }

    func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    }

    func screen(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    func drag(_ from: XCUICoordinate, to: XCUICoordinate) {
        from.press(forDuration: 0.05, thenDragTo: to)
    }

    func flick(_ from: XCUICoordinate, to: XCUICoordinate) {
        from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .fast, thenHoldForDuration: 0)
    }

    func element(containing text: String, in query: XCUIElementQuery) -> XCUIElement {
        query.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    func tap(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: patience), "\(element) が出ません")
        Thread.sleep(forTimeInterval: 0.5)
        element.tap()
    }

    // MARK: 待つ

    /// seconds の間に成り立つか。
    func waits(_ seconds: TimeInterval, _ condition: () throws -> Bool) rethrows -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        repeat {
            if try condition() { return true }
            Thread.sleep(forTimeInterval: 0.2)
        } while Date() < deadline
        return false
    }

    func waitUntil(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ condition: () throws -> Bool) {
        do {
            XCTAssertTrue(try waits(patience, condition), "\(what)、になりません", file: file, line: line)
        } catch {
            XCTFail("\(what): \(error)", file: file, line: line)
        }
    }

    // MARK: 画面の写し

    /// 画面が 2 秒変わらなくなるまで待った時の写し。
    func still() -> [UInt8] {
        var last = pixels()
        var changed = Date()
        waitUntil("画面が止まる") {
            let now = pixels()
            if !same(now, last) {
                last = now
                changed = Date()
            }
            return Date().timeIntervalSince(changed) >= 2
        }
        return last
    }

    /// 画面の写しを、結果（result.xcresult）に残す。
    func shoot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// 時計の出る上端を除いた、画面の小さな写し。
    func pixels() -> [UInt8] {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        let top = image.height / 12
        return small(image.cropping(to: CGRect(x: 0, y: top, width: image.width, height: image.height - top))!, 98, 196)
    }

    /// 描画が作り直されると、同じ姿でも 1 段ほどの明るさの差が出る。
    func same(_ a: [UInt8], _ b: [UInt8]) -> Bool { zip(a, b).allSatisfy { abs(Int($0) - Int($1)) <= 8 } }

    /// frame の中の、色の付いた点の割合。文字と地は無彩色に近いので、絵が無ければ 0 に近い。
    func colored(_ image: UIImage, _ frame: CGRect) -> Double {
        let scale = image.scale
        let crop = image.cgImage!.cropping(to: frame.applying(CGAffineTransform(scaleX: scale, y: scale)))!
        let rgba = small(crop, 64, 64)
        let count = stride(from: 0, to: rgba.count, by: 4).filter { i in
            let point = rgba[i..<i + 3]
            return Int(point.max()!) - Int(point.min()!) > 40
        }.count
        return Double(count) / Double(64 * 64)
    }

    /// width × height の RGBA に縮めた写し。
    private func small(_ image: CGImage, _ width: Int, _ height: Int) -> [UInt8] {
        var buffer = [UInt8](repeating: 0, count: width * height * 4)
        buffer.withUnsafeMutableBytes { bytes in
            CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                .draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        return buffer
    }

    // MARK: サーバー

    /// 起動した利用者。
    func newestUser() throws -> String {
        try rows("SELECT id FROM users ORDER BY rowid DESC LIMIT 1")[0]["id"] as! String
    }

    /// 利用者が持つ品の名前。
    func items(_ user: String) throws -> [String] {
        try rows("SELECT i.name FROM capsules c JOIN items i ON i.id = c.item_id WHERE c.owner_id = '\(user)'")
            .map { $0["name"] as! String }
    }

    func number(_ query: String) throws -> Int {
        try rows(query)[0]["n"] as! Int
    }

    func rows(_ query: String) throws -> [[String: Any]] {
        var request = URLRequest(url: URL(string: ProcessInfo.processInfo.environment["SERVER_URL"]! + "/sql")!)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "values": [String]()])
        let answered = XCTestExpectation(description: query)
        var reply: Result<Data, Error> = .failure(URLError(.timedOut))
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error {
                reply = .failure(error)
            } else if (response as! HTTPURLResponse).statusCode != 200 {
                reply = .failure(NSError(domain: String(decoding: data!, as: UTF8.self), code: 0))
            } else {
                reply = .success(data!)
            }
            answered.fulfill()
        }.resume()
        _ = XCTWaiter.wait(for: [answered], timeout: patience)
        return try JSONSerialization.jsonObject(with: reply.get()) as! [[String: Any]]
    }
}
