import XCTest

/// iPhone でしか分からない流れ。1 つずつがアプリのデータを消して始まる。
/// 操作は指の動きで行い、結果は手元のサーバーの中身で確かめる。
final class KuruponUITests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.yjn279.kurupon")
    /// 機械の絵が置かれている枠（幅 390 × 高さ 368 の比）。
    var cabinet = CGRect.zero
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
    }

    func test2Touch() throws {
        try launchFresh()
        let user = try newestUser()
        try openMachine()
        try insertCoin(user)
        try turnAndOpen(user)
        let item = try items(user)[0]
        // 回して見る。絵が変わる
        let before = still()
        drag(screen(0.3, 0.5), to: screen(0.7, 0.5))
        XCTAssertFalse(same(still(), before), "なぞっても、品の向きが変わりません")
        screen(0.5, 0.5).tap()
        _ = still()
        // 端からなぞって一覧へ戻り、たなを開く
        drag(screen(0, 0.5), to: screen(0.9, 0.5))
        openShelf(item)
        XCTAssertEqual(try items(user).count, 1)
    }

    func test3Keep() throws {
        try launchFresh()
        let user = try newestUser()
        signIn()
        waitUntil("サインインがサーバーに届く") { try number("SELECT count(*) AS n FROM users WHERE id = '\(user)' AND apple_sub IS NOT NULL") == 1 }
        relaunch()
        try openMachine()
        try insertCoin(user)
        try turnAndOpen(user)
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
        try insertCoin(user)
        let before = still()
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        Thread.sleep(forTimeInterval: 3)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(same(still(), before), "戻ると、絵が変わりました")
        // コインは入れ直さずに、続きから回せる
        try turnAndOpen(user)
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
            return shown.count >= 2 && shown.allSatisfy { colored(image, $0.frame) > 0.1 }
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
        try machineRows().min { $0.frame.minY < $1.frame.minY }!.tap()
        // 絵の枠は、画面の中身の上端から、確率の行の上の線まで
        let odds = element(containing: "定番", in: app.staticTexts)
        XCTAssertTrue(odds.waitForExistence(timeout: patience), "機械の画面が出ません")
        _ = still()
        let stage = app.webViews.allElementsBoundByIndex.last!.frame
        let height = odds.frame.minY - 13 - stage.minY
        let width = height * 390 / 368
        cabinet = CGRect(x: stage.midX - width / 2, y: stage.minY, width: width, height: height)
    }

    /// サインインの案内は、手持ちのコインから開く。
    func signIn() {
        tap(element(containing: "コイン ", in: app.buttons))
        tap(element(containing: "Apple", in: app.buttons))
    }

    /// たなを開き、サーバーが持たせた品が出るのを待つ。
    func openShelf(_ item: String) {
        tap(element(containing: "たな, ", in: app.descendants(matching: .any)))
        XCTAssertTrue(element(containing: item, in: app.descendants(matching: .any)).waitForExistence(timeout: patience), "たなに \(item) がありません")
    }

    /// 投入口まで、コインを指で運ぶ。回した 1 回がサーバーにできるまで繰り返す。
    func insertCoin(_ user: String) throws {
        waitUntil("コインが入る") {
            drag(machine(335, 217), to: machine(190, 241))
            return try waits(3) { try items(user).count == 1 }
        }
        _ = still()
    }

    /// 取っ手をまわし、カプセルを取り出して、ひねる。開けたことがサーバーに届くまで繰り返す。
    func turnAndOpen(_ user: String) throws {
        waitUntil("カプセルが開く") {
            // 指はまっすぐにしか動かせないので、取っ手の中心の上を何度も横切る
            for _ in 0..<4 { drag(machine(105, 228), to: machine(210, 228)) }
            Thread.sleep(forTimeInterval: 2)
            machine(188, 310).tap()
            Thread.sleep(forTimeInterval: 2)
            drag(screen(0.65, 0.45), to: screen(0.2, 0.45))
            return try waits(4) { try number("SELECT count(*) AS n FROM capsules WHERE owner_id = '\(user)' AND opened_at IS NOT NULL") == 1 }
        }
        _ = still()
    }

    /// 機械の絵（幅 390 の絵）の上の位置。操作する所へ寄った後の見た目で指定する。
    func machine(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        let scale = cabinet.width / 390
        return app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: cabinet.minX + x * scale, dy: cabinet.minY + y * scale))
    }

    func screen(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    func drag(_ from: XCUICoordinate, to: XCUICoordinate) {
        from.press(forDuration: 0.05, thenDragTo: to)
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
