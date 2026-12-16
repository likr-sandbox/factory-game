# Agentcraft（factory-game）ゲーム性＆グラフィック刷新計画書

> 策定日: 2026-12-16
> 基準仕様: [`docs/design.md`](./design.md)

本ドキュメントは、[`docs/design.md`](./design.md) の理念である **「実物質工場自動化 × 段階的信頼性工学 × WebMCP 完全対称協働」** に沿って現在の実装（`src/` 全 36 ファイル・`tests/` 全 29 ファイル）を徹底監査し、ゲーム性の根幹とシムシティ 2000（SC2K）風の 2:1 アイソメトリック・グラフィックを全面刷新するための確定計画書です。

---

## 1. 目的と基本原則

1. **厳密な 4 層アーキテクチャ境界の維持**:
   - `src/sim/` — 純粋 TypeScript ヘッドレスシミュレーション。`phaser`, `window`, `document`, `localStorage` を一切参照しない（セーブ／ロードは純粋なシリアライズ／デシリアライズ関数のみを配置し、ストレージ I/O は `src/main.ts` に限定）。
   - `src/webmcp/` — 純粋 TypeScript の WebMCP ツール登録・スキーマ・ブリッジ層。Phaser 非依存。AI エージェント精度のためツール名・JSON Schema・返却ペイロードは**英語**で統一。
   - `src/game/` — Phaser 3（`pixelArt: true`, `roundPixels: true`, `antialias: false`）による SC2K 風 2:1 アイソメトリック描画、外部画像に依存しない Canvas2D プロシージャル生成ピクセルアート、入力／タッチ制御、Web Audio 効果音。
   - `src/ui/` — 日本語 HUD・ミッションガイドカード・パレットバー・インスペクタ・WebMCP パネル（`container.ownerDocument` のみ使用、Phaser 非依存）。
2. **`window.ai` / BYOK / バックエンド通信の非実装**:
   - WebMCP（`document.modelContext ?? navigator.modelContext`）のみを介した外部ブラウザ AI 連携を維持し、静的サイト（GitHub Pages、`vite.config.ts` の `base: '/factory-game/'`）上で完結させる。
3. **TypeScript 厳格型規約**:
   - `tsconfig.json` の `strict: true`, `noUncheckedIndexedAccess: true`, `isolatedModules: true` を全ファイルで遵守する。
4. **フェーズごとの検証ゲート**:
   - 各 Phase 完了時に必ず `npm run verify`（`tsc --noEmit && vitest run && vite build`）がエラー・警告ゼロで通過することを必須とする。

---

## 2. 確定した設計方針一覧（D1〜D11）

インタビューを通じて確定した 11 項目の設計決定を以下に固定する。

| ID | 領域 | 確定した方針 |
| :--- | :--- | :--- |
| **D1** | **経済・電力モデル** | 第 11 施設 `coal_generator`（石炭火力発電所・初期解放）＋ハブ備蓄 `stockpile` による建築コスト（解体時 **100% 返却**）＋グローバル電力網（電柱配線不要）。負荷連動燃焼 `max(0.2, demand / supply)` と採掘速度下限 `max(0.25, powerRatio)` により停電死の螺旋を数理上不可能にする。 |
| **D2** | **物流・交差ブリッジ** | 通常ベルトを厳密 **6.0 items/s（360/min）**（`lastSentTick` 10t ペーシング＋下流順更新・容量 3）へ正規化。交差ブリッジは単一施設 `underground_belt`（`undergroundMode: "in" \| "out"`、手動配置時は自動推定＋インスペクタ＆WebMCP で切替可）とし、最大 4 マス・全施設跨ぎ・6.0 items/s で遅延搬送する。 |
| **D3** | **信頼性工学＆センサー** | 段階的熱負荷（`OVERLOAD_THRESHOLD = 7200` = 120s @ 1x）。Phase 1–2 基本レシピは通常稼働で熱蓄積 0。上位／高効率レシピ稼働（`+0.25/t`）および出力・スラグ詰まり放置（`+1.0/t`）で熱が蓄積し、80% 超から毎秒シード PRNG で確率故障（100% で確定）。`sensor` は周囲 3×3 の熱蓄積を 50% 軽減し、通常高負荷稼働時の熱上限を **55%（3,960）** でクランプ（警告バー 60%・`high_load` アラート 65% 未満のため誤報ゼロ＆正常稼働は無故障）。修理は無料。 |
| **D4** | **進行・テックツリー** | 原鉱あたりの RP を**単調増加**へ再設計し、上位テックに**製品納品ゲート**（`advanced_smelting`: 鉄歯車 20、`electronics`: 鋼板 10＆ウェハ 10、`automation`: チップ 10）を設ける。チュートリアル Phase 2 は WebMCP 構築／手動並列構築の**デュアルルート**対応。 |
| **D5** | **エンドゲーム** | Phase 4 達成後に目標 SPM ランク（Bronze 15 / Silver 30 / Gold 60 `automation_module`/min）＋繰り返し可能なエンドレス効率研究（`endless_mining`, `endless_crafting`、WebMCP `unlock_tech` 対称対応）＋シード別ベスト SPM 記録を導入。 |
| **D6** | **SC2K 昼光アート** | クラシック昼光シムシティ 2000 調の配色・空気感（陽光オリーブ草地・クリア青水・煉瓦＆鉄骨、左上 315° 統一光源の 3 面陰影、`#1E222A` 輪郭、南東落ち影、マップ南西・南東外周の表土＋岩盤カット断面ジオラマ）。 |
| **D7** | **地形の高低差** | 建築可能な草地は `src/sim/` 上フラットを維持し、見た目のみ立体段差を演出（水面 `-4px` 掘込＋護岸壁、岩場 `+6px` 多面体露頭、外周ジオラマ断面）。 |
| **D8** | **アイソメカメラ＆X-Ray** | 固定アイソメ視角（`N`=右上, `E`=右下, `S`=左下, `W`=左上）＋45° 方位一致ダイヤミニマップ＆コンパス＋建物半透明（X-Ray）トグル（`V` キー＆ボタン）で裏側ベルトを視認可能にする。 |
| **D9** | **UX・セーブ・演出** | パレットでのレシピ／フィルター／地下モード事前選択、ドラッグ矩形解体、`Q` スポイト、`Tab` L 字コーナー反転、`localStorage` オートセーブ＆JSON エクスポート／インポート、煙・蒸気・納品パーティクル、ミュート付プロシージャル Web Audio 効果音。 |
| **D10** | **PC＆モバイル完全同等** | 375×667 / 390×844 / 768×1024 / 1280×720 / 1920×1080 の 5 解像度完全対応。正確なアイソメタッチ拾得、中点ピボットのピンチズーム、44×44px タッチターゲット、モバイル浮動クイックピル、スタイル済み情報ドロワー＆ボトムシート型インスペクタ、重なり・バッジ切れゼロ。 |
| **D11** | **進行方式** | 今回は本計画書の記録で一旦停止する。実装再開時は **Phase 0 → 1 → 2 → 3 → 4A → 4B → 5** の順で段階実装し、各フェーズ完了時に `npm run verify` を通過させる。 |

---

## 3. 現状実装の徹底監査（不具合インベントリ）

### 3.1 シミュレーション層（`src/sim/`）の不具合
1. **ベルト帯域破綻＆配置順依存**（`src/sim/engine.ts` L210–253）:
   - スロット容量 3 に対して送出間隔制御がなく 10 ticks ごとに 3 個連続送出可能（上流順 16.5/s・下流順 18.0/s＝採掘機 18 基相当）。並列化・分配機の必要性が消滅している。
2. **不純物処理炉（`recycler`）の生排出バグ**（`src/sim/reliability.ts` L234, L357–361）:
   - `processRecyclers` が呼ぶ `pushOutputToBuilding` が `source.type !== "underground_belt"` の場合に `inputBuffer` ごと前方施設へ転送するため、前方ベルト接続時は搬入された `slag` が 1 ティック目に未処理のまま排出され、`silica_sand` を一生生成しない。
3. **フィルター分配機（`filter_splitter`）の破綻**（`src/sim/reliability.ts` L43–70）:
   - `roundRobinIndex` の剰余計算がなく増加し続け `>= perpDirs.length * 2`（4）で途中終了するうえ、送信失敗時も `remaining--` が実行されるため片側出力運用時に未選別品が詰まる。`filterMaterial` 未設定時は処理自体をスキップして詰まり、側面からの逆流も許す。
4. **分配機（`splitter`）解体墜落バグ**（`src/sim/engine.ts` L192）:
   - `outputs[building.roundRobinIndex]` に `% outputs.length` がなく、3 出力運用から 1 出力先を解体して `outputs.length` が減少すると `undefined` 参照で `stepTick` が毎ティック `TypeError` で墜落する。
5. **停滞判定破綻＆`idleTicks` 未実装**（`src/sim/reliability.ts` L285–330）:
   - `isFirstItemStagnant` が `movedAtTick === world.tick - 1` 判定のため、ベルトへ到着した直後だけ誤って詰まり扱いになり、2 ティック目以降は永遠に `blockedTicks` が 0 へ戻る。`idleTicks` もコード全体で一度も加算されていない。
6. **地下ベルト（`underground_belt`）の制約破綻とアイテム消失**（`src/sim/reliability.ts` L73–176）:
   - `belt` 以外の施設を跨げず、瞬間転送・3 台目への連鎖が起き、さらに未ペア時の前方ベルト満杯チェックで押し出し失敗しても無条件に `building.beltItems = []` としてアイテムを消滅させる。
7. **バッファ進入方向・受け入れ制限の欠如**（`src/sim/buffers.ts` L51–72, L125–197）:
   - `canAcceptItem` / `transferItem` が `miner` と `sensor` への搬入を拒否せずアイテムが吸い込まれて消失する。`hub` が `slag` を無条件受け入れして消去する。全施設で進入方向チェックがなく正面出力辺からの逆流やベルト正面衝突が可能。
8. **複数出力レシピのバッファ超過＆故障採掘機の排出漏れ**（`src/sim/engine.ts` L20, L93–94, L356–359）:
   - `copper_wire`（出力 2）などで `outputBuffer` が上限 `MAX_OUTPUT_BUFFER`（10）を超過する。`processMiners` は `faulted` 時に残余 `outputBuffer` を前方へ排出しない。`pruneDeliveryHistory` が常に 3,600 ticks で刈り込むため、`get_metrics({ windowTicks: 7200 })` 等でレートが半減する。
9. **クエスト二重報酬バグ**（`src/sim/quests.ts` L206–208, L222–223, L240–255）:
   - `updateQuestProgress` と同ティック内の `processQuests` の双方で `completeQuest` が呼ばれ、報酬 RP が毎回 2 倍加算される。
10. **テック二重課金バグ**（`src/sim/progression.ts` L43–59）:
    - `unlockTech` に解放済みチェックがなく、同一 `techId` を再度呼ぶと RP を二重に減算して `true` を返す。また `advanced_smelting` の前提が無く、Phase 3 の `p3_circuit_board_line` が `assembler` 設置のみで達成扱いになる（`物料` の誤字あり）。
11. **`actions.ts` の未捕捉例外・部分変更バグ**（`src/sim/actions.ts` L77–87, L345–387）:
    - `placeBuilding` に未知の `recipeId` を渡すと `isRecipeUnlocked` が未捕捉 `Error` をスローする。`setRecipe` は `repair: true` を検証前に適用するため後続エラーでも修理だけ反映され、`filterMaterial` もカタログ未検証かつ `null` 解除不可、レシピ変更時の旧入力・進捗も残留する。
12. **資源到達保証 `carveGrassPath` の完全死コード＆鉱床配置不備**（`src/sim/worldResources.ts` L66–79, L221）:
    - `bfsFindPath` が `allowRockWater === true` 時に `tile.deposit === null` を要求するため目標鉱床タイルへ絶対到達できず、`carveGrassPath` が一度も実行されない。加えて `bfsFindPath` は展開数でなく `queue.length < maxSteps` を条件にしており、クラスタ同士の重なり（200 シード検証で鉄・銅侵食 21 件、初期鉄 <4 タイル 19 件）も発生する。
13. **`isHubTile` の `hubOrigin` 無視**（`src/sim/world.ts` L53–56）:
    - 引数 `world.hubOrigin` を使わず定数 `HUB_ORIGIN` を参照している。
14. **SPM 指標とメトリクス・アラート不整合**（`src/sim/stats.ts` L58–61, `src/sim/query.ts` L41–70, L328–369）:
    - `calculateSpm` が電子・最終品のみを返すため Phase 1–2 で `deliveriesPerMinute` が空・HUD が `SPM:0` のまま。`query.ts` は `sensor` の `jam` を `faulted` へ潰し、重複排除で `alertType` を見ず `buildingId` のみを見るため枯渇警報を揉み消す。`inspectRegion` に `beltItems`/`load`/`blockedTicks`/`idleTicks` がなく、`listRecipes` に `slagChance` が欠落。

### 3.2 描画・操作・UI・WebMCP 層（`src/game/`, `src/ui/`, `src/webmcp/`, `src/style.css`）の不具合
15. **全ステータス表示が建物の裏に隠れる致命的バグ**（`src/game/statusRenderer.ts` L186–398）:
    - `faultOverlays` / `depletedOverlays` / `statusOverlays` が `setDepth` を一切呼ばず深度 `0` のままのため、マップの 63/64 行（`y >= 1`）で建物（`depth = y`）や鉱床（`0.5`）の背後に完全に隠れる。
16. **ベルトアイテムのはみ出し＆E/S 順序逆転＆2 フレーム点滅**（`src/game/statusRenderer.ts` L94–151, `src/game/sprites/logistics.ts` L53–81）:
    - `slotSpacing = TILE_SIZE * 0.9`（28.8px）で 3 個並ぶと隣タイルへはみ出し、E/S 方向で先頭順序が逆転。ベルト描画も周期 8px に対し `scrollX = frame * 4` の 2 値しかなく全 4 方向とも方向性のない点滅になっている。
17. **配置ゴーストの Missing Texture バグ**（`src/game/overlays.ts` L30–37）:
    - `textures.ts` が `${baseKey}_ok` / `_faulted` で登録しているのに `_ok` なしのキーを指定し、常に緑の欠損四角が表示される。
18. **ミニマップのクリック破綻・トグル空振り・毎フレーム全描画**（`src/game/minimap.ts` L285–287, L367–373, L415–424, L516–519）:
    - `scaleCoordinates` 後に `handleClick` が `rect.left/top` を二重減算し実画面では常に `(0, 0)` へ飛ぶ。`visible: true, initialCollapsed: true` の組合せで初回クリックが空振りし、表記も英語 `"Minimap"` のまま。さらに 60 FPS 毎フレーム全タイルを再走査描画している。
19. **O(N⁴) 地形配列確保・ズームズレ・不要 Physics**（`src/game/FactoryScene.ts` L129–147, L248, L580–599, `src/game/config.ts` L33–38）:
    - 64×64 ループ内で毎回 4,096 要素配列 `terrainTypesGrid` を再生成。`getCameraViewport` と `ModeOverlay` が `worldView` を使わず `scrollX` を使うため `zoom !== 1` でズレる。`pointermove` ごとにグリッドを多重再描画。未使用の Arcade Physics が有効化されている。
20. **タッチ・手動入力・ループ制御の不備**（`src/game/touchControls.ts` L83–97, L232–248, `src/game/input.ts` L49–61, L129–143, `src/main.ts` L86–102, L167–178, L403–428）:
    - `touchControls.disable()` でリスナー未解除、ピンチズームの式反転＆0 除算リスク。`input.ts` は単マスベルト配置が常に `"E"` 固定、`rotateBuildingAt` が `actions.ts` を迂回。`main.ts` は `deltaTimeMs` 無制限（タブ復帰フリーズ）、60 FPS ごとに全 DOM を書き換え、ワールドリセット時に `inspectedCoord` と HUD 速度表示を同期せず、`formatActionErrorJa` に複数エラーコードが欠落。
21. **インスペクタ＆WebMCP パネル＆CSS・HTML の不具合**（`src/ui/inspector.ts` L134–225, `src/ui/webmcpPanel.ts` L39–54, L137–175, `src/style.css`, `index.html` L6, `README.md`）:
    - `inspector.ts` は `byproduct`/`electronic`/`final` をフィルター候補から除外して `slag` が選べず、`main.ts` L260 経由の解除も不可、さらにテック解放後も `<option>` の `disabled` を更新しない。`webmcpPanel` はコンパクトバッジが折りたたみ領域内に隠れ `<li>` が無制限増加。`style.css` はパレット高さ 58px vs 64px クリップ、右下 `#inspector-container` と `.minimap-container` の座標衝突、`.info-toggle-btn` 等の未スタイル・常時表示・バッジクリップを抱える。`index.html` タイトルは `ファクトリーゲーム` のまま、`README.md` には `ハウダークontrol` の誤字と旧 RP/コスト表記が残存。
22. **WebMCP 対称性・スキーマ・ブリッジの不具合**（`src/webmcp/buildTools.ts`, `src/webmcp/schemas.ts`, `src/webmcp/bridge.ts`）:
    - `repairAllBuildings`・`rotateBuilding` が WebMCP に非公開、`batch_actions` 対象も限定的、`batch_actions(atomic: false)` の部分成功時に `onWorldMutated()` が呼ばれない。`schemas.ts` は `place_building.type` に配置不可の `"hub"` を含み、`find_resources.material` に全 14 物質を含み、列挙値を各所にハードコード。`bridge.ts` にデッド三項演算子、失敗時 `entry.error` 欠落、`registerTool` 関数チェック欠落がある。

---

## 4. ゲーム性刷新の数値バランス設計（60 TPS 基準）

目標スループットは **Phase 4 完了 = 15 SPM（0.25 `automation_module`/s）**、**エンドゲーム = 30〜60 SPM（0.50〜1.00 `automation_module`/s）** に設定する。

### 4.1 物流帯域とポート制約
- **コンベアベルト（`belt`）**: スロット容量 3、`BELT_MOVE_INTERVAL = 10` ticks、`lastSentTick` ペーシング＋下流順更新により **厳密 6.0 items/s（360/min）**。採掘ドリル 6 基（1.0/s × 6）でちょうど 1 レーン満杯になる。
- **交差ブリッジ（`underground_belt`）**: 最大スパン **4 マス**（中間にある建物・地形の種類を問わず横断可能）。単一タイプに `undergroundMode: "in" | "out"` を持たせ、通過時間 `Math.max(10, step * 5)` ticks・最大 **6.0 items/s** で搬送（3 連連鎖・瞬間ワープ・満杯時消滅を禁止）。
- **ポート＆進入方向規則**:
  - `miner`: 出力＝正面のみ、入力＝**全拒否**。
  - `sensor`: 出力＝なし、入力＝**全拒否**。
  - `smelter` / `assembler` / `recycler`: 出力＝正面のみ、入力＝背面および左右の **3 辺**（正面出力辺からの逆流を禁止。3 入力レシピ `microchip`/`automation_module` が 1×1 施設の 3 入力辺に収まる）。
  - `belt`: 正面出力のみ。対向ベルト同士の正面衝突（`source.direction === oppositeDirection(target.direction)`）を禁止。
  - `splitter` / `filter_splitter`: 入力元方向（自分側を向いている隣接施設）を出力候補から除外し、`% outputs.length` で均等／選別分配。`filter_splitter` は全 14 物質および未設定（通常均等分配・解除可）に対応。
  - `coal_generator`: 全 4 方向から `coal` のみ受入。
  - `hub`: 全 4 方向から受入、`slag` の搬入は拒否。

### 4.2 生産チェーン比率・スラグ循環（`src/sim/catalog.ts`）
高効率精錬を `craftTicks: 75 → 60`, `slagChance: 0.15 → 0.20`、`circuit_board` を `craftTicks: 90 → 120` へ調整する。

| 施設 / レシピ | 入力 → 出力 | 時間 (ticks) | 出力速度 (/s) | スラグ確率 | 15 SPM 必要台数<br>[基本 / 高効] | 30 SPM 必要台数<br>[基本 / 高効] |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| `miner`（採掘ドリル） | 鉱床 1 → 原鉱 1 | 60 | 1.00 | — | 鉄 7.0 / 5.25<br>銅 2.5 / 1.88<br>炭 2.25 / 2.25<br>砂 1.68 / 1.20 | 鉄 14.0 / 10.5<br>銅 5.0 / 3.75<br>炭 4.75 / 4.50<br>砂 3.35 / 2.40 |
| `iron_plate` / 高効率 | `2鉄鉱→1鉄板` / `3鉄鉱→2鉄板` | 60 / 60 | 1.00 / 2.00 | 0 / 0.20 | 3.5 (4) / 1.75 (2) | 7.0 / 3.5 (4) |
| `copper_plate` / 高効率 | `2銅鉱→1銅板` / `3銅鉱→2銅板` | 60 / 60 | 1.00 / 2.00 | 0 / 0.20 | 1.25 (2) / 0.63 (1) | 2.5 (3) / 1.25 (2) |
| `iron_gear` | `2鉄板 → 1鉄歯車` | 60 | 1.00 | 0 | **1** | **2** |
| `copper_wire` | `1銅板 → 2銅線` | 60 | 2.00 | 0 | 1.25 (2) | 2.5 (3) |
| `steel_plate` | `2鉄板 + 1石炭 → 1鋼板` | 120 | 0.50 | 0.25 | **1** | **2** |
| `silicon_wafer` | `2珪砂 + 1石炭 → 1ウェハ` | 120 | 0.50 | 0.20 | **2** | **4** |
| `circuit_board` | `1鉄板 + 3銅線 → 1基板` | 120 | 0.50 | 0 | **1** | **2** |
| `microchip` | `1基板 + 2ウェハ + 2銅線 → 1チップ` | 240 | 0.25 | 0 | **2** | **4** |
| `automation_module` | `2鋼板 + 4歯車 + 2チップ → 1モジュール` | 240 | 0.25 | 0 | **1** | **2** |
| `recycler`（処理炉） | `1スラグ → 1珪砂` | 30 | 2.00 | — | 0.16〜0.40 (1) | 0.33〜0.80 (1) |

- **戦略的意味**: 高効率精錬込みの 30 SPM ラインでは総スラグ排出が **1.60/s** となり、`recycler` 1 基で珪砂需要（4.00/s）の **40%（1.60/s）** を回収・還流できる。

### 4.3 3 層 14 クラスタ資源マップ（`src/sim/worldResources.ts`）
ハブ中心 `(31.5, 31.5)` からの距離別に 3 層・計 **14 クラスタ**を生成し、クラスタ同士の最小間隔 ≥ 4、上書き禁止、Tier 1 鉄・銅の角度差 ≥ 90°、中心高密度（1.25×）→外縁（0.75×）勾配、全 14 クラスタへの `targetSet` 許可 BFS 到達保証を適用する。

| 層 | ハブ距離 (タイル) | クラスタ構成 (計 14) | タイル数/塊 | 埋蔵量/タイル | 役割 |
| :--- | :---: | :--- | :---: | :---: | :--- |
| **Tier 1** | 5.5 〜 10.0 | 鉄 1・銅 1 | 鉄 6–7 / 銅 5–6 | 450 〜 750 | 初期ライン用（約 7.5 分で枯渇→拡張動機） |
| **Tier 2** | 11.0 〜 18.5 | **鉄 2・銅 1・石炭 1・珪砂 1** | 6 〜 8 | 鉄 1,000–1,500<br>炭 900–1,400<br>銅・砂 800–1,300 | 中盤拡張・鋼鉄・ウェハ・火力発電増設用 |
| **Tier 3** | 19.5 〜 29.0 | **鉄 2・銅 2・石炭 2・珪砂 1** | 8 〜 12 | 2,000 〜 3,500 | 30〜60 SPM 本格工場・エンドゲーム用 |

- **全マップ総埋蔵量（概算）**: 鉄 ≈ 76,400 / 銅 ≈ 65,700 / 石炭 ≈ 63,100 / 珪砂 ≈ 34,900。火力発電消費込み 30 SPM で **約 2,728〜3,638 モジュール分（90〜120 分連続稼働）** を賄える。

### 4.4 建築コスト（`stockpile`）＆電力網（`coal_generator`）
- **ハブ備蓄ルール**: ハブ納品で `world.delivered` と `world.stockpile` の双方に加算し、建設で `stockpile` から消費、解体時に**建設コストのみ 100% 返却**（修理は無料）。
- **初期備蓄**: `{ iron_plate: 80, copper_plate: 30, iron_gear: 16, copper_wire: 16 }`（序盤の初期ライン建設・手戻りに対してソフトロック不能）。

| 施設 | 建築コスト | 稼働消費 (kW) | 待機消費 (kW) | 備考 |
| :--- | :--- | :---: | :---: | :--- |
| `belt` | 鉄板 1 | 0 | 0 | 物流は電力不要 |
| `splitter` | 鉄板 4, 歯車 2 | 0 | 0 | |
| `underground_belt` | 鉄板 6, 歯車 2 | 0 | 0 | 最大スパン 4 |
| `filter_splitter` | 鉄板 4, 歯車 2, 銅線 4 | 0 | 0 | 全 14 物質選別 |
| `miner` | 鉄板 6, 歯車 2 | 10 | 2 | 停電時も最低 25% 稼働保証 |
| `smelter` | 鉄板 8 | 基本 20 / 上位・高効 30 | 4 | |
| `assembler` | 鉄板 8, 歯車 4, 銅線 4 | 基本 20 / 電子・最終 35 | 4 | |
| `recycler` | 鉄板 8, 歯車 4, 銅板 4 | 25 | 4 | `1 slag → 1 silica_sand` |
| `sensor` | 鉄板 4, 銅線 6 | 5 | 5 | 無電力時は 3×3 保護・監視停止 |
| `coal_generator` | 鉄板 10, 歯車 4, 銅板 4 | **+150 kW 供給** | 0 | 石炭 1 / 240t、負荷連動燃焼 `max(0.2, demand/supply)` |
| `hub` | 初期配置（建築不可） | **+100 kW 供給** | 0 | 初期〜Phase 1 を 100 kW で賄う |

- **規模別電力目安**: 15 SPM ≈ 462〜585 kW（火力 3〜4 基・石炭 0.25〜0.50/s）、30 SPM ≈ 924〜1,065 kW（火力 6〜7 基）。

### 4.5 単調増加 RP・テック・チュートリアル・クエスト・エンドゲーム
- **納品 RP（原鉱あたり単調増加）**:
  - `iron_plate`: **1** (0.50/ore), `copper_plate`: **1** (0.50/ore), `copper_wire`: **1** (1.00/ore), `iron_gear`: **4** (1.00/ore), `steel_plate`: **10** (2.00/ore), `silicon_wafer`: **8** (2.67/ore), `circuit_board`: **20** (4.00/ore), `microchip`: **70** (5.38/ore), `automation_module`: **320** (6.15/ore), `slag`: **0**（ハブ拒否）。
- **テックツリー（8 種・合計 2,200 RP ＋ 納品ゲート）**:
  - `underground_belt` (80 RP, 前提なし)
  - `filter_splitter` (80 RP, 前提なし)
  - `sensor` (100 RP, 前提なし)
  - `recycler` (140 RP, 前提: `filter_splitter`)
  - `high_efficiency` (200 RP, 前提: `filter_splitter`, `recycler`)
  - `advanced_smelting` (240 RP, 前提: `filter_splitter`, **納品ゲート: `iron_gear >= 20`**)
  - `electronics` (460 RP, 前提: `advanced_smelting`, **納品ゲート: `steel_plate >= 10, silicon_wafer >= 10`**)
  - `automation` (900 RP, 前提: `electronics`, **納品ゲート: `microchip >= 10`**)
- **エンドレス効率研究（`automation` 解放後・無制限段階強化）**:
  - `endless_mining` / `endless_crafting`: コスト `300 * (level + 1)` RP、1 レベルごとに採掘／加工速度 +10%。
- **チュートリアル Phase 1〜4（計 640 RP = テック総コストの 29%）**:
  - **Phase 1 (50 RP)**: 採掘機設置 / 溶鉱炉設置 / 鉄板 10 納品 / 銅板 10 納品
  - **Phase 2 (90 RP)**: デュアルルート（WebMCP 構築操作 ≥ 1 回 **または** ドリル 4＋溶鉱炉 2＋分配機 1）/ 鉄板 50 & 銅板 50 納品 / 交差ブリッジまたは石炭火力設置
  - **Phase 3 (200 RP)**: `advanced_smelting`＆`electronics` 解放 / 交差ブリッジ実通過（`undergroundMovedTotal > 0`）またはフィルター分配機設定 / 銅線 20 & 電子基板 5 納品
  - **Phase 4 (300 RP)**: `automation` 解放 / 不純物処理炉でスラグ 10 個実処理（`recycledSlagTotal >= 10`）/ 稼働施設隣接センサー設置 / マイクロチップ 10 & 自動化モジュール 5 納品
- **動的納品クエスト**: 1 回限りの報酬付与へ修正、進行スケーリング上限 `2.65×`。目標／基礎報酬：`iron_plate` 20/30、`copper_plate` 20/30、`iron_gear` 12/55、`copper_wire` 24/40、`steel_plate` 12/110、`silicon_wafer` 12/95、`circuit_board` 10/180、`microchip` 6/300、`automation_module` 4/600。

### 4.6 信頼性工学＆センサー（`src/sim/reliability.ts`）
- **定数**: `OVERLOAD_THRESHOLD = 7200`（120s @ 1x）、`HIGH_LOAD_WARNING_RATIO = 0.60`、`SENSOR_HIGH_LOAD_ALERT_RATIO = 0.65`、`SENSOR_NORMAL_CLAMP_RATIO = 0.55`（`3960`）、`FAULT_PROB_START_RATIO = 0.80`。
- **高負荷レシピ**: `iron_plate_high`, `copper_plate_high`, `steel_plate`, `silicon_wafer`, `circuit_board`, `microchip`, `automation_module`（Phase 1–2 基本レシピは通常稼働時 `+0/t`）。
- **熱増減＆センサー効果**:
  - 出力詰まり接続時: `+1.0/t`（センサー保護範囲 3×3 内は `+0.5/t`）。
  - 高負荷レシピ稼働時: `+0.25/t`（保護範囲内は `+0.125/t` かつ通常稼働時の熱上限を **55% = 3,960** でクランプ → 警告バー 60%・`high_load` アラート 65% を下回るため誤警告ゼロ・無故障）。
  - 冷却: `-3.0/t`（出力未接続時 `-4.0/t`）。
- **確率故障**: 60 ticks ごとに判定。`load / OVERLOAD_THRESHOLD < 0.80` は 0%、`0.80〜1.00` は `p = 0.01 + 0.09 * ((r - 0.8) / 0.2)^2` でシード PRNG 抽選、`>= 1.00` で確定 `faulted = true`。2 基並列（稼働率 50%）なら無故障、単機 100% 無保護では期待 7.1 分で故障。
- **センサー監視**: 無故障・通電中の `sensor` が毎ティック周囲 3×3 を監視し、`high_load (>= 65%)`, `jam (>= 180t)`, `low_deposit (< 15%)`, `depleted`, `overload` を構造化 `SensorEvent` リングバッファ（最大 64 件）へ記録する。

---

## 5. シムシティ 2000 風 2:1 アイソメトリック描画＆UX 仕様

### 5.1 2:1 ダイヤ投影仕様（`src/game/iso.ts`）
- **規格サイズ**:
  - 床ダイヤ（地形・鉱床）: **`64 × 32 px`**（`HALF_W = 32`, `HALF_H = 16`）
  - 1×1 施設キャンバス: **`64 × 64 px`**（底面ダイヤ `y = 32..63` + 高さ `32 px`）
  - 2×2 中枢ハブ（`hub`）: **`128 × 128 px`**（底面 `128 × 64` + 高さ `64 px`）
  - ベルト上アイテム: **`16 × 16 px`**（斜め立体ピクセルアート）
  - マップ全体: `4096 × 2240 px`（`ISO_ORIGIN_X = 2048`, `ISO_ORIGIN_Y = 96`）
- **投影式・逆ピック式**:
  - `tileToScreen(tx, ty)`: `cx = ORIGIN_X + (tx - ty) * 32`, `cy = ORIGIN_Y + (tx + ty + 1) * 16`、底面アンカー `(cx, cy + 16)`。
  - `screenToTile(wx, wy)`: `dx = wx - ORIGIN_X`, `dy = wy - ORIGIN_Y`, `u = (dx / 32 + dy / 16) / 2`, `v = (dy / 16 - dx / 32) / 2` → `{ x: Math.floor(u), y: Math.floor(v) }`。
  - `directionToIsoDelta(dir)`: `N → (+32, -16)`, `E → (+32, +16)`, `S → (-32, +16)`, `W → (-32, -16)`。
- **ペインター法深度バンド**:
  1. `0`: マップ南西（`y = 63`）・南東（`x = 63`）の表土＋岩盤カット断面ジオラマ（背景 `#141923`）
  2. `100 + (tx + ty)`: 地形ダイヤ（草地・掘込水面・隆起岩場）
  3. `300 + (tx + ty)`: 立体鉱床アウトクロップ
  4. `500 + (tx + ty) * 10 + sub`: 床物流(`0`) → アイテム影(`2`) → アイテム(`3`) → 立体施設(`5`) → 煙／蒸気パーティクル(`7`)。**2×2 ハブの深度キーは `500 + (ox + oy + 1.5) * 10 + 5`** とし全隣接タイルとの遮蔽整合性を保証。
  5. `2000`: ダイヤグリッド／ホバー枠／ドラッグ L 字＆範囲解体プレビュー、`2100`: 配置ゴースト
  6. `2500`: ステータスオーバーレイ（進捗バー・レシピミニアイコン・過負荷バー・故障 `!`・枯渇 `×`）
  7. `2800`: WebMCP AI スキャン枠＆建築パルス

### 5.2 グラフィック・演出・操作の全面刷新
- **クラシック昼光 SC2K パレット＆立体プリミティブ**（`src/game/palette.ts`, 新規 `src/game/sprites/isoPrimitives.ts`）:
  - 左上 315° 統一光源による 3 面陰影（上面・南西日向面・南東影面）、濃紺スレート輪郭 `#1E222A`、南東落ち影、ディザリング、立体ボックス・円柱・傾斜屋根・テーパー煙突プリミティブを整備。
- **全スプライトの立体ピクセルアート化**:
  - **地形＆鉱脈**: 草地（5 バリアント）、掘込水面（`-4px`＋15 マスク護岸壁＋きらめき 3 バリアント）、隆起岩盤（`+6px` 多面体露頭 4 バリアント）、4 種鉱床×4 段階（`depleted` は採掘跡クレーター）。
  - **コンベア＆物流**: 4 フレーム方向別スクロール矢印＋隣接接続に応じた **自動カーブベルト**（`straight / curve_left / curve_right`）。`underground_belt` は入口（下降トンネル）／出口（上昇スロープ）を描き分け。
  - **11 施設**: 採掘やぐら、煉瓦高炉（炎＋煙突）、ノコギリ屋根組立工場、回転破砕ドラム＋サイクロン処理炉、レーダー鉄塔センサー、ツイン煙突の石炭火力発電所（SC2K 風）、2×2 アーコロジー風中枢ハブ。
- **可視性・パーティクル・音響・操作**:
  - 溶鉱炉の煙・石炭火力の蒸気・ハブ納品スパークルを軽量パーティクルプールで描画。
  - **X-Ray（建物半透明）トグル**（`V` キー＆ボタン）で高い建物の裏にあるベルトやポートを透過表示。
  - **45° 回転ダイヤミニマップ**＋N/E/S/W コンパス＋オフスクリーン地形キャッシュ（60 FPS 再描画撤廃）。
  - `camera.worldView` 準拠のグリッド＆ミニマップ視界枠、ズーム `0.35〜2.5`、ドラッグ範囲解体、`Q` スポイト、`Tab` コーナー反転、ショートカット `1–9`/`0`/`R`/`X`/`I`/`Space`/`H`/`Esc`、`src/game/audio.ts` によるミュート付効果音。
- **デスクトップ＆モバイル完全同等 UX**:
  - `src/ui/tutorialCard.ts`（ミッションガイドカード）、パレットのアイソメアイコン＆事前レシピ／フィルター／地下モード選択、鉱脈対応詳細インスペクタ、HUD 電力・備蓄・IPM/SPM・エンドレス研究・セーブ/JSON ポップオーバー、`index.html` タイトル修正、右下 CSS 重なり＆モバイル崩れ解消、10 Hz DOM 更新間引き。

---

## 6. WebMCP 13 ツール完全対称化仕様

| 区分 | ツール名 | 主な刷新・対称化内容 |
| :--- | :--- | :--- |
| **Read (5)** | `get_factory_summary` | `stockpile`, `power`, `endlessResearch`, `endgameRank`, `tutorialProgress`, `activeQuests` を返却 |
| | `inspect_region` | `beltItems`, `inputBuffer`, `outputBuffer`, `load`, `loadRatio`, `blockedTicks`, `idleTicks`, `undergroundMode`, `fuelTicksRemaining`, `sensorProtected`, 枯渇鉱脈を含める |
| | `find_resources` | `material` enum を原鉱 4 種のみに厳格化＋`groupByCluster` 集約オプション対応 |
| | `list_recipes` | `slagChance`, `inputsPerMin`, `outputsPerMin`, `highLoad` を追加 |
| | `get_metrics` | 全 14 物質の `deliveriesPerMinute`, `totalIpm`, `spm`, `electronicSpm`, 閾値付き `bottlenecks` (`blocked>=30\|\|idle>=60`), `sensorEvents`, `power`, 重複修正済み `alerts` |
| **Mutate (8)** | `place_building` | スキーマ enum から `"hub"` を除外、`"coal_generator"` と `undergroundMode` を追加 |
| | `place_belt_line` | 備蓄コスト事前検証＋ロールバック対応 |
| | `remove_area` | ハブ保護＋解体時 100% 備蓄返却 |
| | `set_recipe` | 全検証先出し（部分変更防止）、`filterMaterial: null` 解除、`undergroundMode` 変更対応 |
| | **`rotate_building`** *(新規)* | `{ x, y, direction? }` — `src/sim/actions.ts` 経由で手動回転と完全共通化 |
| | **`repair_all`** *(新規)* | `{}` — HUD「一括修理」と完全対称化 |
| | `batch_actions` | `rotate_building` と `unlock_tech` を追加、原子スナップショットに `stockpile`/`researchPoints`/`unlockedTechs`/`endlessResearch` を含め、`atomic: false` 部分成功時も `onWorldMutated()` を発火 |
| | `unlock_tech` | `endless_mining` / `endless_crafting` 対応、既解放・納品ゲート不足の構造化エラー返却 |

- 全ツールスキーマの enum を `src/sim/catalog.ts` から動的生成（単一信頼源）し、座標・件数は `type: "integer"` で定義する。ツール実行時はキャンバス上に対象座標・矩形のハイライトアニメーションを表示し、WebMCP パネルにはヘッダー常時バッジ・50 件上限刈り込み・クリック座標ジャンプ・「工場状況サマリーをコピー」を搭載する。

---

## 7. 段階的実装ロードマップとテスト移行方針

### 7.1 実装フェーズ（Phase 0 → 5）
| Phase | テーマ | 主な対象ファイル | 完了ゲート（`npm run verify` 必須） |
| :--- | :--- | :--- | :--- |
| **Phase 0** | 環境初期化・P0 バグ根絶・テスト健全化 | `src/sim/{buffers,engine,reliability,quests,progression,actions,world}.ts`, `src/main.ts`, `src/ui/inspector.ts`, `src/game/{statusRenderer,overlays,FactoryScene,minimap,touchControls,input}.ts` | `npm ci && npm run verify` 通過、スラグ精製 E2E ＆方向ポート規則テスト通過 |
| **Phase 1** | 物流物理 6.0/s・比率・3 層 14 鉱脈 | `src/sim/{types,catalog,engine,reliability,worldResources}.ts`, `src/game/input.ts` | 600t=60 個（順不同）、地下 4 マス跨ぎ、15/30 SPM ライン、50 シード全到達・非侵食検証 |
| **Phase 2** | 備蓄コスト・電力網・単調 RP・進行刷新 | `src/sim/{types,catalog,actions,engine,buffers,progression,quests,stats,query}.ts`, 新規 `src/sim/power.ts`, 仮スプライト/UI/スキーマ | `power`/`stockpile` テスト通過、鉄板連打スキップ不可・停電死の螺旋不可・100% 返却検証 |
| **Phase 3** | 信頼性工学（熱/確率故障）＆センサー | `src/sim/{reliability,engine,query}.ts` | 並列無故障、センサー 3×3 55% クランプ（誤警告ゼロ）、詰まり超過検知、詳細 `query` 検証 |
| **Phase 4A** | SC2K 風アイソメ描画＆グラフィック刷新 | 新規 `src/game/{iso,audio}.ts`, `src/game/sprites/isoPrimitives.ts`, `src/game/{palette,textures,FactoryScene,statusRenderer,overlays,minimap,config}.ts`, `src/game/sprites/*.ts` | `tests/game/iso.test.ts` 通過（投影往復・2×2 ハブ深度整合・遮蔽テスト）、4 解像度確認 |
| **Phase 4B** | WebMCP 13 ツール・UI/UX・モバイル完全対応 | `src/webmcp/{types,schemas,readTools,buildTools,bridge}.ts`, 新規 `src/ui/tutorialCard.ts`, `src/ui/{hud,paletteBar,inspector,webmcpPanel}.ts`, `src/game/touchControls.ts`, `src/style.css`, `src/main.ts`, `index.html` | 13 ツール対称＆`atomic: false` テスト、UI 刷新テスト、PC・モバイル 5 解像度崩れゼロ検証 |
| **Phase 5** | セーブ／ロード・仕様書同期・最終 QA | 新規 `src/sim/save.ts`, `docs/design.md`, `README.md`, `tests/sim/save.test.ts` | セーブ往復決定論テスト、`npm ci && npm run verify`、実ブラウザ手動＆WebMCP E2E、Pages ビルド確認 |

### 7.2 全 29 テストファイルの移行分類＆新設テスト
- **区分 A（外部契約を保持）**: `actions`（基本）・`world`（基本）・`engine`（基本）・`stats`・`bridge`・`readTools`・`buildTools`（基本）・`config`・`input`・`terrain`・`terrainEdges`（無料前提箇所のみテスト用 `grantTestStockpile` ヘルパーを併用し、決定論・4 層分離・原子ロールバック・英語スキーマ規約を厳守）。
- **区分 B（新仕様・新数値へ更新）**: `catalog`・`progression`・`quests`・`query`・`schemas`（13 ツール・`hub` 除外）・`palette`・`buildings`・`textures`・`world`（50 シード到達・非侵食）・`reliability`（逆向きベルト修正）・`actions`（テック前提）。
- **区分 C（内部結合・アイソメ仕様へ刷新）**: `hud`・`paletteBar`（`children[idx]` 固定をクラス/`data-testid` 化）・`panel`・`overlays`・`statusRenderer`・`FactoryScene`。
- **区分 D（破綻・空洞テスト書換 6＋新設 7）**:
  - 書換 6 件：`touchControls`, `minimap`, `main`, `reliability`, `quests`, `engine` の該当箇所。
  - 新設 7 件：`tests/sim/buffers.test.ts`, `tests/sim/power.test.ts`, `tests/sim/stockpile.test.ts`, `tests/sim/e2e.test.ts`, `tests/sim/save.test.ts`, `tests/game/iso.test.ts`, `tests/ui/inspector.test.ts`。

### 7.3 最終ブラウザ QA チェックリスト
1. デスクトップ（1920×1080, 1280×720）・タブレット（768×1024）・モバイル（390×844, 375×667）の 5 解像度でコンソールエラーゼロ・UI 重なりゼロ・バッジ切れゼロ。
2. SC2K 風アイソメマップ（草地・掘込水面・隆起岩場・外周ジオラマ断面・2×2 ハブ・4 フレーム＆カーブベルト・アイテム・煙/蒸気・X-Ray 半透明・45° ダイヤミニマップ）の視覚検証。
3. 手動操作（採掘→精錬→分配→フィルター＆処理炉→交差ブリッジ→発電所→電子工業→モジュール納品・ドラッグ解体・`Q`/`Tab`/`V`/`R`）およびセーブ／ロード復元。
4. WebMCP モック／対応ブラウザでの全 13 ツール実行、AI ハイライト演出、Phase 2 協働検知、`npm run verify`＆`dist/` 出力確認。
