import XCTest

/// 主な流れ。1 つずつが端末のデータを消して始まるので、1 つが落ちても後ろは流れる。
/// 大きなボタンは、機械と品の画面と交換の確認が WebView の中、そのほかが iPhone の部品。
final class KuruponUITests: AppTestCase {
    /// サインインの案内で、Apple のボタンを押す。
    func signIn(then next: XCUIElement) {
        let apple = button(containing: "Apple")
        wait(apple)
        shot(testName + "-signin")
        tap(apple, then: next, "サインイン → 次の表示")
    }

    /// 画面の中ほどに出るカプセルや品を、画面に対する割合の位置でなぞる。
    func stroke(from: CGVector, to: CGVector) {
        app.coordinate(withNormalizedOffset: from)
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: to))
    }

    /// 名前に machine を含む機械を無料で 1 回まわして開け、品の画面まで。shots を渡すと各段を撮る。
    func rollFree(_ machine: String = "いろいろなカエル", shots: Bool) {
        let insert = button("無料コインを入れる")
        tap(button(containing: machine), then: insert, "機械を選ぶ → 品ぞろえの絵がそろう")
        if shots { shot("1-02-machine") }
        let turn = button("取っ手をまわす")
        tap(insert, then: turn, "コインを入れる → 取っ手が使える")
        if shots { shot("1-03-inserted") }
        let take = button("カプセルを取り出す")
        tap(turn, then: take, "取っ手をまわす → カプセルが出る")
        if shots { shot("1-04-dropped") }
        let twist = button("ひねってあける")
        tap(take, then: twist, "取り出す → ひねれる")
        if shots { shot("1-05-capsule") }
        wait(twist)
        Thread.sleep(forTimeInterval: 0.3)
        // カプセルの上側を、左へひねる
        timed("なぞってひねる → 品が出る", {
            stroke(from: CGVector(dx: 0.65, dy: 0.5), to: CGVector(dx: 0.2, dy: 0.5))
        }, until: button("さわる"))
    }

    /// テーマの欄は、開いた時から入力できる。
    func writeTheme(_ theme: String) {
        wait(app.keyboards.firstMatch)
        app.typeText(theme)
    }

    /// 審査に出して、並ぶまで。確認の画面に出る数も確かめる。
    func submit(_ counts: String, shot name: String) {
        let submit = button("審査に出す")
        tap(submit, then: text("これで、いい"), "審査に出す → 確認")
        wait(text(counts))
        shot(name)
        let buttons = app.buttons.matching(NSPredicate(format: "label == %@", "審査に出す"))
        // 下の画面にも同じ名前のボタンがある。確認の側は、上にあるほう
        let confirm = buttons.allElementsBoundByIndex.min { $0.frame.minY < $1.frame.minY }!
        tap(confirm, then: text("並んでいます"), "審査に出す → 並ぶ")
    }

    func test1Roll() throws {
        try launchFresh()
        measurePictures("一覧が出た後、機械の絵がそろう（初めて）")
        shot("1-01-machines")
        rollFree(shots: true)
        shot("1-06-prize")
        wait(button("回して見る"))
        stroke(from: CGVector(dx: 0.3, dy: 0.55), to: CGVector(dx: 0.6, dy: 0.55))
        Thread.sleep(forTimeInterval: 0.5)
        shot("1-07-turning")
        wait(button("さわる"))
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.52)).tap()
        Thread.sleep(forTimeInterval: 0.3)
        shot("1-08-touched")
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る")
        measurePictures("たなが出た後、絵がそろう")
        shot("1-09-shelf")
        tap(button(containing: "手元に"), then: button("さわる"), "たなの品を押す → 品の画面")
        shot("1-10-item")
        app.terminate()
        launch("起動 → 機械の一覧（2回目）")
        measurePictures("一覧が出た後、機械の絵がそろう（2回目）")
        shot("1-11-relaunch")
    }

    func test2Create() throws {
        try launchFresh()
        let start = button("無料ではじめる")
        tap(tab("つくる"), then: start, "つくるのタブ → 色と形を選ぶ画面")
        tap(element("緑"))
        tap(element("水色"))
        measurePictures("色を選んだ後、機械の絵が変わる")
        shot("2-01-color")
        tap(button(containing: "なおす"))
        let name = field("機械の名前は？")
        wait(name)
        // 中央そろえの欄は、右端を押すと文字の後ろにカーソルが来る
        name.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        let old = name.value as? String ?? ""
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count) + "雨やどり商店")
        shot("2-02-name")
        tap(button("これにする"))
        tap(start)
        signIn(then: text("どんな1台に"))
        // テーマを1つ書くと、1台分ができる
        writeTheme("お風呂セット")
        shot("2-03-theme")
        let agree = button("同意して、つくる")
        tap(button("まとめてつくる"), then: agree, "まとめてつくる → 同意の画面")
        shot("2-04-consent")
        tap(agree, then: text("考えています"), "同意して、つくる → 題材を考える画面")
        shot("2-05-planning")

        // 題材を考えている途中でアプリを閉じて開き直しても、続きから進む
        app.terminate()
        XCTAssertTrue(try stored("makes").contains(#""plan""#), "閉じた時に、題材を考えている途中でない")
        launch("起動 → 機械の一覧（作っている途中）")
        let machine = button(containing: "雨やどり商店")
        tap(tab("つくる"), then: machine, "つくるのタブ → うちの機械")
        // 作っている画面は数秒で終わるので、開いた時にできそろっていてもよい
        let opened = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label MATCHES %@", "(?s).*(あと[1-7]品|そろいました).*")).firstMatch
        tap(machine, then: opened, "機械を開く → 作っている画面か、そろった画面")
        if !text("そろいました").exists { shot("2-06-making") }
        // 作っている間に離れて戻る
        tap(button("もどる"), then: text("うちの機械"), "もどる → うちの機械（作っている途中）")
        shot("2-07-away")
        tap(machine, then: text("そろいました"), "機械を開く → そろう")
        // 7品で7回。二重に作っていない
        wait(element("あと13回つくれます"))
        measurePictures("まとめて作った後、絵がそろう")
        shot("2-08-lineup")

        // 空いた席から、言葉で1品足す
        let draw = button("言葉をまわす")
        tap(button("空いた席"), then: draw, "空いた席 → 言葉を書く画面")
        // 短い言葉ほど、画面の中身が縮むと大きく左へ寄る
        app.typeText("ねこの傘")
        shot("2-09-words")
        let put = button("機械に入れる")
        tap(button("つくる"), then: button("さわる"), "つくる → 品ができる")
        wait(put)
        shot("2-10-born")
        XCTAssertEqual(element("見本の品8").frame.midX, app.frame.midX, accuracy: 2, "品の名前が画面の中心にありません")
        tap(put, then: button("審査に出す"), "機械に入れる → ならび")
        measurePictures("1品足した後、絵がそろう")
        shot("2-11-ready")
        submit("定番7種と、シークレット1種", shot: "2-12-submit")
        wait(button("この機械をまわす"))
        measurePictures("並んだ後、絵がそろう")
        shot("2-13-live")
        tap(button("もどる"), then: text("うちの機械"), "もどる → うちの機械")
        measurePictures("うちの機械の絵がそろう")
        shot("2-14-mine")
        tap(tab("まわす"), then: button("このアプリについて"), "まわすのタブ → 一覧")
        wait(button(containing: "雨やどり商店"))
        measurePictures("自分の機械が並んだ一覧の絵がそろう")
        shot("2-15-mawasu")
        rollFree("雨やどり商店", shots: false)
        shot("2-16-prize")
    }

    func test3Coins() throws {
        try launchFresh()
        tap(button("コイン 0枚"))
        let ten = button(containing: "1,000円")
        signIn(then: ten)
        shot("3-01-shop")
        let alert = app.alerts.firstMatch
        tap(ten, then: alert, "10枚を押す → 見本の確認")
        shot("3-02-confirm")
        tap(alert.buttons["やめる"], then: text("買うのをやめました"), "やめる → 知らせ")
        shot("3-03-cancelled")
        tap(ten, then: alert, "10枚を押す → 見本の確認（2回目）")
        tap(alert.buttons["受け取る"])
        waitForShopToClose()
        wait(button("コイン 10枚"))
        shot("3-04-bought")
    }

    /// 購入の画面がひとりでに閉じる。
    func waitForShopToClose() {
        waitUntil("購入の画面が閉じる") { !self.button("閉じる").exists }
    }

    func test4Trade() throws {
        try launchFresh()
        rollFree(shots: false)
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る（2）")
        tap(tab("こうかん"), then: text("どれ、とりかえる"), "こうかんのタブ → 一覧")
        measurePictures("こうかんが出た後、絵がそろう")
        shot("4-01-trades")
        tap(tab("たな"))
        let offer = button("交換に出す")
        tap(button(containing: "手元に"), then: offer, "たなの品を押す → 品の画面（2）")
        tap(offer)
        let want = button(containing: "はじめまして")
        signIn(then: want)
        measurePictures("ほしい品を選ぶ画面の絵がそろう")
        shot("4-02-want")
        tap(want, then: text("これで、いい"), "ほしい品を押す → 確認")
        shot("4-03-ask")
        tap(offer, then: text("お相手を待っています"), "交換に出す → 一覧")
        measurePictures("出した後の一覧の絵がそろう")
        shot("4-04-offered")
    }

    /// 機械の画面と「つくる」でコインを買うと、元の画面にもどる。
    func test6Shop() throws {
        try launchFresh()
        rollFree(shots: false)
        tap(button("もう一度まわす"))
        let buy = button("コインを買う")
        tap(buy)
        let one = button(containing: "100円")
        signIn(then: one)
        tap(one)
        tap(app.alerts.firstMatch.buttons["受け取る"])
        waitForShopToClose()
        let insert = button("コインを1枚入れる")
        wait(insert)
        Thread.sleep(forTimeInterval: 1)
        shot("6-01-machine-bought")
        let turn = button("取っ手をまわす")
        tap(insert, then: turn, "コインを入れる → 取っ手が使える（買った後）")
        shot("6-03-machine-inserted")
        tap(turn, then: button("カプセルを取り出す"), "取っ手をまわす → カプセルが出る（買った後）")
        shot("6-04-machine-dropped")
        tap(button("もどる"))
        tap(tab("つくる"), then: button("無料ではじめる"), "つくるのタブ → 色を選ぶ画面（買った後）")
        tap(button("無料ではじめる"))
        tap(button("もどる"))
        tap(button("もどる"))
        tap(button("もう1台つくる"))
        tap(buy)
        let ten = button(containing: "1,000円")
        tap(ten)
        tap(app.alerts.firstMatch.buttons["受け取る"])
        waitForShopToClose()
        wait(button("コイン3枚ではじめる"))
        measurePictures("買った後、色を選ぶ画面の絵がそろう")
        shot("6-02-create-bought")
    }

    func test5Documents() throws {
        try launchFresh()
        let terms = button("利用規約")
        tap(button("このアプリについて"), then: terms, "このアプリについて → 開く")
        shot("5-01-about")
        for (number, title, words) in [
            (2, "利用規約", "実物は届きません"),
            (3, "プライバシー", "Anthropic"),
            (4, "特定商取引法に基づく表示", "見本版（運営者は未定）"),
            (5, "問い合わせ先", "mihon@example.com"),
        ] {
            tap(button(title), then: text(words), "\(title) → 本文")
            shot("5-0\(number)-document")
            tap(button("もどる"))
            wait(button(title))
        }
    }

    /// たなの品を開き、出た時の仕掛けの一度の動きが終わるまで待つ。
    func openItem(_ name: String) {
        tap(button(containing: name), then: element("さわる"), "たなの品を押す → \(name)")
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// 品の仕掛けに触れて、前、途中、後を撮る。
    func touch(_ x: CGFloat, _ y: CGFloat, _ name: String) {
        shot(name + "-1-before")
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
        shot(name + "-2-during")
        Thread.sleep(forTimeInterval: 1.5)
        shot(name + "-3-after")
    }

    /// 替わった姿のままか。読み上げには、押した状態で伝わる。
    func isPressed(_ label: String) -> Bool { element(label).value as? String == "1" }

    /// 2か所の仕掛けを持つ品の両方に触れ、仕掛けの上からなぞった時は、回るだけで仕掛けは動かないことを確かめる。
    func test7Spots() throws {
        try launchOwning(["00000000-0000-4000-8000-000000002001", "00000000-0000-4000-8000-000000002005"])
        tap(tab("たな"))
        openItem("追いケチャップ")
        touch(0.52, 0.45, "7-01-flag")
        XCTAssertFalse(isPressed("さわる"))
        touch(0.5, 0.62, "7-02-ketchup")
        XCTAssertTrue(isPressed("さわる"))
        stroke(from: CGVector(dx: 0.45, dy: 0.62), to: CGVector(dx: 0.75, dy: 0.62))
        Thread.sleep(forTimeInterval: 1.5)
        shot("7-03-turned")
        XCTAssertTrue(isPressed("さわる"))
        tap(button("もどる"))
        openItem("なると増し")
        touch(0.36, 0.59, "7-04-naruto")
        XCTAssertFalse(isPressed("もうひとつ、さわる"))
        touch(0.7, 0.56, "7-05-more")
        XCTAssertTrue(isPressed("もうひとつ、さわる"))
    }

    /// 画面の写しが同じ絵か。描画が作り直されると、同じ姿でも1段ほどの明るさの差が出る。
    func same(_ a: [UInt8], _ b: [UInt8]) -> Bool { zip(a, b).allSatisfy { abs(Int($0) - Int($1)) <= 8 } }

    /// やわらかい品を押し続けると、へこみ、離すと元に戻る。指を置いている間の画像は、別の列から撮る。
    func test8Squish() throws {
        try launchOwning(["00000000-0000-4000-8000-000000002004"])
        tap(tab("たな"))
        openItem("喫茶店の固めプリン")
        measurePictures("知らせの動きが止まる")
        shot("8-01-before")
        let before = pixels()
        var pressed = before
        let held = expectation(description: "押している間の画像")
        DispatchQueue.global().asyncAfter(deadline: .now() + 1.5) {
            self.shot("8-02-held")
            pressed = self.pixels()
            held.fulfill()
        }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.61)).press(forDuration: 3)
        shot("8-03-released")
        wait(for: [held], timeout: 10)
        Thread.sleep(forTimeInterval: 1.5)
        shot("8-04-after")
        // シミュレーターは音の出力の開始が固まると、描画も十数秒止まる。それより長く待つ
        XCTAssertFalse(same(pressed, before), "押している間の絵が変わりません。記録に「Start: RPC timeout」があれば、音の出力の固まりで描画が止まっています")
        waitUntil("離した後、へこみが戻った絵（音の出力の固まりより長く待っても戻らないので、アプリの不具合）") { same(pixels(), before) }
    }

    /// 個数を指定してまとめて作り、審査に出すまでの押した回数を残す。2台目は3枚かかる。
    func test9Counts() throws {
        try launchFresh()
        let start = button("無料ではじめる")
        tap(tab("つくる"), then: start, "つくるのタブ → 色を選ぶ画面")
        tap(start)
        signIn(then: text("どんな1台に"))
        writeTheme("文房具の7つ道具")
        let before = taps
        tap(button("定番 8"))
        tap(button("シークレット 2"))
        shot("9-01-counts")
        let agree = button("同意して、つくる")
        tap(button("まとめてつくる"), then: agree, "まとめてつくる → 同意の画面（個数を指定）")
        tap(agree, then: text("あと10品"), "同意して、つくる → 品を作る画面")
        shot("9-02-making")
        wait(text("そろいました"))
        wait(element("あと10回つくれます"))
        measurePictures("10品できた後、絵がそろう")
        shot("9-03-lineup")
        submit("定番8種と、シークレット2種", shot: "9-04-submit")
        noteTaps("テーマの画面から審査に出すまで（個数を指定し、同意を含む）", since: before)

        tap(button("もどる"), then: text("うちの機械"), "もどる → うちの機械（2台目の前）")
        tap(button("もう1台つくる"), then: button("コインを買う"), "もう1台つくる → 値段")
        wait(text("コイン3枚（300円）"))
        wait(text("あと3枚"))
        shot("9-05-second")
    }
}
