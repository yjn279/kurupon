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

    /// コインが無いので、買う画面でサインインして10枚を買ってから、機械を始める。
    func buyAndStart() {
        let ten = button(containing: "1,000円")
        tap(button("コインを買う"))
        signIn(then: ten)
        tap(ten)
        tap(app.alerts.firstMatch.buttons["受け取る"])
        waitForShopToClose()
        tap(button("コイン3枚ではじめる"), then: text("どんな1台に"), "コイン3枚ではじめる → テーマの画面")
    }

    /// 名前に machine を含む機械を無料で 1 回まわして開け、品の画面まで。shots を渡すと、その文字を頭に付けて各段を撮る。
    func rollFree(_ machine: String = "いろいろなカエル", shots: String? = nil) {
        func record(_ step: String) {
            if let shots { shot(shots + step) }
        }
        let insert = button("無料コインを入れる")
        tap(button(containing: machine), then: insert, "機械を選ぶ → 品ぞろえの絵がそろう")
        record("-02-machine")
        XCTAssertFalse(button("コインを買う").exists, "無料が残るのに、コインを勧めています")
        let turn = button("取っ手をまわす")
        tap(insert, then: turn, "コインを入れる → 取っ手が使える")
        record("-03-inserted")
        let take = button("カプセルを取り出す")
        tap(turn, then: take, "取っ手をまわす → カプセルが出る")
        record("-04-dropped")
        let twist = button("ひねってあける")
        tap(take, then: twist, "取り出す → ひねれる")
        record("-05-capsule")
        twistOpen(until: button("もう一度まわす"))
    }

    /// カプセルの上側を、左へひねる。
    func twistOpen(until prize: XCUIElement) {
        wait(button("ひねってあける"))
        Thread.sleep(forTimeInterval: 0.3)
        timed("なぞってひねる → 品が出る", {
            stroke(from: CGVector(dx: 0.65, dy: 0.5), to: CGVector(dx: 0.2, dy: 0.5))
        }, until: prize)
    }

    /// 読み上げに name を含む品が、押した状態か。
    func isWanted(_ name: String) -> Bool { text(name + "、ほしい").value as? String == "1" }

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
        rollFree(shots: "1")
        shot("1-06-prize")
        wait(button("回して見る"))
        stroke(from: CGVector(dx: 0.3, dy: 0.55), to: CGVector(dx: 0.6, dy: 0.55))
        Thread.sleep(forTimeInterval: 0.5)
        shot("1-07-turning")
        wait(element("さわる"))
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.52)).tap()
        Thread.sleep(forTimeInterval: 0.3)
        shot("1-08-touched")
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る")
        measurePictures("たなが出た後、絵がそろう")
        shot("1-09-shelf")
        tap(button(containing: "手元に"), then: element("さわる"), "たなの品を押す → 品の画面")
        shot("1-10-item")
        app.terminate()
        launch("起動 → 機械の一覧（2回目）")
        measurePictures("一覧が出た後、機械の絵がそろう（2回目）")
        shot("1-11-relaunch")
    }

    /// 自分の機械の控え。kurupon-demo の中の 1 台。
    func ownSet() throws -> [String: Any] {
        let state = try JSONSerialization.jsonObject(with: Data(try stored("kurupon-demo").utf8)) as! [String: Any]
        return try XCTUnwrap((state["sets"] as? [[String: Any]])?.first)
    }

    func assertLook(_ color: String, _ capsuleColor: String, _ shape: String) throws {
        let set = try ownSet()
        XCTAssertEqual([set["color"], set["capsuleColor"], set["shape"]].map { $0 as? String }, [color, capsuleColor, shape])
    }

    /// 自分の機械の品の設計図。
    func recipe(_ name: String) throws -> NSDictionary {
        let items = try XCTUnwrap(try ownSet()["items"] as? [[String: Any]])
        return try XCTUnwrap(items.first { $0["name"] as? String == name }?["recipe"] as? NSDictionary)
    }

    /// 40台の一覧を端まで送り、ラベルをたどって回し、戻っても札と送った位置が残ることを確かめる。
    func test12Labels() throws {
        try launchFresh()
        measurePictures("40台の一覧の絵がそろう")
        shot("12-01-all")
        let floor = tab("たな").frame.minY
        func scroll(to machine: XCUIElement) {
            waitUntil("\(machine) まで送る", timeout: 90) {
                if machine.exists && machine.frame.maxY < floor { return true }
                app.swipeUp()
                return false
            }
        }
        let last = button("こはくのなつかしの遊び")
        timed("一覧を端まで送る", { scroll(to: last) }, until: last)
        measurePictures("端で絵がそろう")
        shot("12-02-end")

        let big = button("たべもの")
        let small = button("おやつ")
        tap(big, then: button("ごはんと麺"), "大分類を押す → 小分類が出る")
        tap(small)
        measurePictures("小分類で絞った後、絵がそろう")
        shot("12-03-small")
        let machine = button("ゆうやけのちいさな食品サンプル")
        scroll(to: machine)
        measurePictures("絞った一覧を送った後、絵がそろう")
        shot("12-04-scrolled")
        let before = machine.frame.minY
        rollFree(machine.label)
        tap(button("もう一度まわす"))
        tap(button("もどる"), then: small, "もどる → 一覧")
        measurePictures("戻った後、絵がそろう")
        shot("12-05-back")
        XCTAssertTrue(big.isSelected && small.isSelected, "選んだ札が残っていません")
        XCTAssertEqual(machine.frame.minY, before, accuracy: 2, "送った位置が残っていません")
        note("戻った時の機械の上端", "\(Int(before))pt → \(Int(machine.frame.minY))pt")
    }

    func test2Create() throws {
        executionTimeAllowance = 600
        try launchFresh()
        tap(tab("つくる"), then: button("コインを買う"), "つくるのタブ → 色と形を選ぶ画面")
        // 緑と水色はカプセルの色にだけ、青緑は機械の色にだけある名前
        tap(element("まるやね"))
        tap(element("青緑"))
        tap(element("緑"))
        tap(element("水色"))
        measurePictures("形と色を選んだ後、機械の絵が変わる")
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
        buyAndStart()
        // テーマを1つ書くと、1台分ができる
        writeTheme("お風呂セット")
        shot("2-03-theme")
        try assertLook("#43df9d", "#31caff", "dome")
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

        // 「×」で消す。確認を閉じると残り、「はずす」で消える。先頭の「×」は定番の品で、回数は戻らない
        let first = app.buttons.matching(NSPredicate(format: "label ENDSWITH %@", "を消す")).firstMatch
        wait(first)
        let remove = button(first.label)
        let confirm = button("はずす")
        tap(remove, then: confirm, "「×」→ 確認")
        shot("2-09-remove")
        tap(button("閉じる"))
        tap(remove, then: confirm, "「×」→ 確認（2回目）")
        tap(confirm)
        waitUntil("消した品が無くなる") { !remove.exists && !confirm.exists }
        wait(element("あと13回つくれます"))
        measurePictures("消した後、絵がそろう")
        shot("2-10-removed")

        // 空いた席から、言葉で1品足す
        let draw = button("言葉をまわす")
        tap(button("空いた席"), then: draw, "空いた席 → 言葉を書く画面")
        // 短い言葉ほど、画面の中身が縮むと大きく左へ寄る
        app.typeText("ねこの傘")
        shot("2-11-words")
        let put = button("機械に入れる")
        tap(button("つくる"), then: element("さわる"), "つくる → 品ができる")
        wait(put)
        wait(element("あと12回つくれます"))
        measurePictures("知らせの動きが止まる")
        shot("2-12-born")
        XCTAssertEqual(element("見本の品8").frame.midX, app.frame.midX, accuracy: 2, "品の名前が画面の中心にありません")

        // できた品を、短い言葉で直す
        let before = try recipe("見本の品8")
        tap(button("ここを変える"), then: app.keyboards.firstMatch, "ここを変える → 直し方を書く画面")
        app.typeText("ふたを開く")
        shot("2-13-edit")
        tap(button("これで直す"), then: element("あと11回つくれます"), "これで直す → 直った品")
        wait(put)
        wait(element("さわる"))
        measurePictures("直した後、品の絵がそろう")
        shot("2-14-edited")
        let after = try recipe("見本の品8")
        XCTAssertNotEqual(after, before, "直しても品が変わりません")
        XCTAssertEqual(after["parts"] as? NSArray, before["parts"] as? NSArray, "見本版の直しは、形を変えない")
        tap(put, then: button("審査に出す"), "機械に入れる → ならび")
        wait(element("あと11回つくれます"))
        measurePictures("1品足して直した後、絵がそろう")
        shot("2-15-ready")

        // 後から、名前と色と形を変える
        let done = button("これにする")
        tap(button("名前と色と形"), then: done, "名前と色と形 → 選ぶ画面")
        tap(element("さんかく屋根"))
        tap(element("桃色"))
        measurePictures("後から形と色を選んだ後、機械の絵が変わる")
        shot("2-16-dress")
        tap(done, then: button("審査に出す"), "これにする → ならび")
        try assertLook("#43df9d", "#ff80b8", "gable")
        measurePictures("見た目を変えた後、絵がそろう")
        shot("2-17-dressed")
        submit("定番6種と、シークレット1種", shot: "2-18-submit")
        wait(button("この機械をまわす"))
        measurePictures("並んだ後、絵がそろう")
        shot("2-19-live")
        tap(button("もどる"), then: text("うちの機械"), "もどる → うちの機械")
        measurePictures("うちの機械の絵がそろう")
        shot("2-20-mine")
        tap(tab("まわす"), then: button("このアプリについて"), "まわすのタブ → 一覧")
        wait(button(containing: "雨やどり商店"))
        measurePictures("自分の機械が並んだ一覧の絵がそろう")
        shot("2-21-mawasu")
        rollFree("雨やどり商店")
        shot("2-22-prize")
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
        executionTimeAllowance = 480
        try launchFresh()
        rollFree()
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る（2）")
        tap(tab("こうかん"), then: text("どれ、とりかえる"), "こうかんのタブ → 一覧")
        measurePictures("こうかんが出た後、絵がそろう")
        shot("4-01-trades")
        // シークレットの募集（品の名前は「？？？」）が新しく、先に出ている
        XCTAssertLessThan(text("？？？").frame.minY, text("たこ舟").frame.minY)

        // 「ほしい」は、もう一度押すと外れ、開き直しても残る
        tap(tab("まわす"))
        let heart = text("たこ舟、ほしい")
        tap(button(containing: "まちかど雑貨"), then: heart, "機械を選ぶ → 品ぞろえ")
        tap(heart)
        waitUntil("「ほしい」が付く") { isWanted("たこ舟") }
        tap(heart)
        waitUntil("「ほしい」が外れる") { !isWanted("たこ舟") }
        tap(heart)
        waitUntil("「ほしい」が付き直す") { isWanted("たこ舟") }
        measurePictures("ハートを付けた後、絵がそろう")
        shot("4-01-wanted")
        app.terminate()
        launch("起動 → 機械の一覧（ほしいを付けた後）")
        tap(button(containing: "まちかど雑貨"), then: heart, "機械を選ぶ → 品ぞろえ（開き直し）")
        XCTAssertTrue(isWanted("たこ舟"), "開き直すと「ほしい」が消えます")
        tap(button("もどる"))
        tap(tab("こうかん"), then: text("どれ、とりかえる"), "こうかんのタブ → 一覧（ほしいの後）")
        waitUntil("ほしい品の募集が先頭に来る") { text("たこ舟").frame.minY < text("？？？").frame.minY }
        measurePictures("並びが替わった後、絵がそろう")
        shot("4-01-wanted-first")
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

        // サインインで届いたシークレットを開けて、シークレット同士を交換する
        tap(tab("たな"))
        tap(button(containing: "のカプセルをあける"), then: button("ひねってあける"), "たなのカプセルを押す → ひねれる")
        twistOpen(until: button("たなへ"))
        tap(button("たなへ"), then: text("うちのみんな"), "たなへ → たなが出る（3）")
        let swap = button(containing: "おうさまの休日を出して")
        tap(tab("こうかん"), then: swap, "こうかんのタブ → 応じられる募集")
        measurePictures("応じられる募集の絵がそろう")
        shot("4-05-secret")
        tap(swap, then: button("とりかえる"), "募集を押す → 確認")
        shot("4-06-secret-ask")
        tap(button("とりかえる"), then: text("入れ替わりました"), "とりかえる → 入れ替わる")
        measurePictures("入れ替わりの動きが止まる")
        shot("4-07-secret-swapped")
        XCTAssertTrue(text("お子さま特急").exists, "もらったシークレットの名前が出ません")
    }

    /// 呼び名を選び直し、友だちのたなを見て、やめ、合言葉で友だちに戻り、ブロックする。合言葉をわたす。
    func test11Friends() throws {
        try launchFresh()
        tap(tab("こうかん"), then: button("友だち"), "こうかんのタブ → 一覧（登録前）")
        tap(button("友だち"))
        signIn(then: text("あなたの合言葉"))
        let friend = button(containing: "のたなを見る")
        wait(friend)
        shot("11-01-friends")

        tap(button(containing: "選び直す"), then: button("のんびり"), "呼び名を押す → 言葉を選ぶ")
        tap(button("のんびり"))
        tap(button("カエル"))
        shot("11-02-nickname")
        tap(button("これにする"), then: button(containing: "のんびりカエル"), "これにする → 友だち")

        let menu = button("その他")
        tap(friend, then: menu, "友だちを押す → たな")
        let item = text("、ほしい")
        wait(item)
        measurePictures("友だちのたなの絵がそろう")
        shot("11-03-friend-shelf")
        tap(item)
        waitUntil("友だちのたなの品に「ほしい」が付く") { item.value as? String == "1" }
        shot("11-04-friend-wanted")
        tap(menu)
        tap(button("友だちをやめる"))
        let code = field("もらった合言葉")
        wait(code)
        waitUntil("友だちが一覧から消える") { !friend.exists }

        tap(code, then: app.keyboards.firstMatch, "合言葉の欄を押す → キーボード")
        code.typeText("KAERU234")
        XCTAssertEqual(code.value as? String, "KAERU234")
        Thread.sleep(forTimeInterval: 0.5)
        shot("11-05-keyboard")
        let add = button("友だちになる")
        let keyboard = app.keyboards.firstMatch.frame.minY
        XCTAssertLessThanOrEqual(code.frame.maxY, keyboard, "合言葉の欄がキーボードに隠れます")
        XCTAssertLessThanOrEqual(add.frame.maxY, keyboard, "「友だちになる」がキーボードに隠れます")
        tap(add, then: friend, "友だちになる → 一覧に出る")
        shot("11-06-added")

        tap(friend, then: menu, "友だちを押す → たな（2回目）")
        tap(menu)
        tap(button("ブロック"))
        shot("11-07-block")
        tap(button("ブロックする"))
        wait(code)
        waitUntil("ブロックした人が一覧から消える") { !friend.exists }

        tap(button("合言葉をわたす"))
        let sheet = app.otherElements["ActivityListView"]
        Thread.sleep(forTimeInterval: 3)
        shot("11-08-share")
        wait(sheet)
        sheet.swipeDown(velocity: .fast)
        waitUntil("共有の画面が閉じる") { !sheet.exists }
        tap(button("もどる"), then: text("いまは、だれも出していません"), "もどる → こうかん（ブロックの後）")
        shot("11-09-blocked-trades")
    }

    /// 無料を使い切ると、機械の画面と「つくる」でコインを買えて、元の画面にもどる。
    func test6Shop() throws {
        executionTimeAllowance = 600
        try launchFresh()
        let ticket = { (left: Int, days: Int) in self.element("きょうの無料、あと\(left)回。あと\(days)日で1回ふえます") }
        wait(ticket(10, 7))
        // 初めての日の無料は10回。回すごとに札の数が減り、たまった日数は1日ぶんだけ増える
        for left in (0...9).reversed() {
            if left < 9 {
                tap(button("もう一度まわす"))
                tap(button("もどる"))
            }
            rollFree()
            wait(ticket(left, 6))
            shot("6-00-ticket-\(left)")
        }
        tap(button("もう一度まわす"))
        let buy = button("コインを買う")
        wait(buy)
        wait(text("つぎは1枚100円"))
        shot("6-00-machine-none")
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
        tap(tab("つくる"), then: buy, "つくるのタブ → 色を選ぶ画面（買った後）")
        tap(buy)
        let ten = button(containing: "1,000円")
        tap(ten)
        tap(app.alerts.firstMatch.buttons["受け取る"])
        waitForShopToClose()
        wait(button("コイン3枚ではじめる"))
        measurePictures("買った後、色を選ぶ画面の絵がそろう")
        shot("6-02-create-bought")
        // 開き直しても、0回のまま
        app.terminate()
        launch("起動 → 無料を使い切った一覧")
        wait(ticket(0, 6))
        shot("6-00-list-none")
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

    /// 個数を指定してまとめて作り、審査に出すまでの押した回数を残す。もう1台も3枚かかる。
    func test9Counts() throws {
        try launchFresh()
        tap(tab("つくる"), then: button("コインを買う"), "つくるのタブ → 色を選ぶ画面")
        buyAndStart()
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
        // 定番8・シークレット2がそろうと、空いた席は無い。並びが出ていることは「×」で確かめる
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label ENDSWITH %@", "を消す")).firstMatch.exists)
        XCTAssertFalse(element("空いた席").exists)
        submit("定番8種と、シークレット2種", shot: "9-04-submit")
        noteTaps("テーマの画面から審査に出すまで（個数を指定し、同意を含む）", since: before)

        tap(button("もどる"), then: text("うちの機械"), "もどる → うちの機械（もう1台の前）")
        tap(button("もう1台つくる"), then: button("コイン3枚ではじめる"), "もう1台つくる → 値段")
        wait(text("コイン3枚（300円）"))
        wait(text("手持ち　7枚"))
        shot("9-05-second")
    }

    /// 4つの屋根の形の機械を回して、寄った時に屋根が切れないかを画像に残す。回す、取っ手、取り出すは、どの形も同じ操作。
    /// 回せるのは並んでいる機械だけなので、並んでいる自分の機械を控えに書いて起動する。
    func test10Shapes() throws {
        executionTimeAllowance = 600
        // 品は、まだ品の無い機械の窓に置く「？」と同じ形
        let recipe = #"{"v":3,"touch":"rock","paint":[{"id":"mark","ink":"ink","finish":"gloss"},{"id":"dot","ink":"red","finish":"gloss"}],"groups":[],"parts":[{"k":"tube","c":"mark","d":[8.5,-23,74,0,-15,91,0,3,97,0,20,88,0,21,69,0,7,54,0,1,46,0,0,33,0]},{"k":"ball","c":"dot","d":[21,21,21],"p":[0,10.5,0]}]}"#
        let items = (1...5).map {
            #"{"id":"shape-\#($0)","name":"品\#($0)","secret":false,"words":null,"recipe":\#(recipe)}"#
        }.joined(separator: ",")
        for (shape, name) in [("box", "しかく"), ("dome", "まるやね"), ("gable", "さんかく"), ("ears", "みみ付き")] {
            try launchOwning([], sets: ##"{"id":"shape","creator":"me","name":"\##(name)の店","color":"#193fff","capsuleColor":"#ffe51a","shape":"\##(shape)","status":"live","createdAt":"2027-01-01T00:00:00Z","paidCoins":0,"items":[\##(items)]}"##)
            measurePictures("\(name)の機械が並んだ一覧の絵がそろう")
            shot("10-\(shape)-01-list")
            rollFree(name + "の店", shots: "10-" + shape)
        }
    }
}
