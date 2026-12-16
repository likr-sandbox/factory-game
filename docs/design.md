# Agentcraft 設計仕様書 (`docs/design.md`)

> 「君の言葉が、万の歯車を回す」 — WebMCP × SC2K 風 2:1 アイソメトリック × 実物質工場自動化シミュレーション

## 1. コンセプトと基本方針

- **タイトル**: **Agentcraft**
- **ジャンル**: ブラウザ動作・SC2K 風 2:1 アイソメトリック・完全タイルグリッド型工場自動化シミュレーション × WebMCP 協働ゲーム
- **UI 表示言語**: **日本語 UI**（施設名・物質名・HUD・ミッション・インスペクタ・操作ガイドは日本語で統一。WebMCP のツール名・JSON Schema・返却ペイロードは AI エージェント精度のため **英語** とする）
- **AI 連携方式**: **WebMCP（`document.modelContext` / `navigator.modelContext` フォールバック）のみ**
  - `window.ai` / `LanguageModel`（Prompt API）および BYOK（外部 LLM API キー設定 UI・サーバー通信）は**実装しない**。
  - 静的サイト（GitHub Pages）上で完結し、外部のブラウザ AI エージェントへプレイヤー操作と完全対称な構造化ツール（全 13 ツール）を公開する。

---

## 2. 技術スタックとリポジトリ構成

| 項目 | 選定技術 |
| :--- | :--- |
| ビルド / 言語 | Vite 6 + TypeScript 5.7（`strict: true`, `noUncheckedIndexedAccess: true`, `isolatedModules: true`） |
| 2D ゲームエンジン | Phaser 3（`pixelArt: true`, `roundPixels: true`, `antialias: false`） |
| テスト | Vitest 3（非対話単発実行 `vitest run`） |
| デプロイ | GitHub Pages（Vite `base: '/factory-game/'` + `.github/workflows/deploy-pages.yml`） |

### アーキテクチャ境界（関心の厳密分離）

Phaser やブラウザ DOM に依存せずにシミュレーションと WebMCP ハンドラを高速・決定論的に検証するため、以下の 4 層へ分離する。`src/sim/` は `phaser`, `window`, `document`, `localStorage` を一切参照しない。

```text
src/
├── sim/                    # 純 TypeScript ヘッドレスシミュレーション（DOM / Phaser / Storage 完全非依存）
│   ├── types.ts            # Direction, MaterialId, BuildingType, RecipeId, TechId, EndlessTechId, WorldState
│   ├── constants.ts        # 時間定数（TICKS_PER_SECOND=60, TICKS_PER_MINUTE=3600, QUEST_DURATION_TICKS=36000）
│   ├── catalog.ts          # 物質・施設コスト/定数・レシピ・テックツリー（納品ゲート含む）・クエスト定義
│   ├── buffers.ts          # 厳密ポート進入方向判定・バッファ上限・アイテム転送（鉱脈/センサー/ハブスラグ拒否）
│   ├── power.ts            # グローバル電力網計算 & 石炭火力発電所（負荷連動燃焼・採掘下限 25%）
│   ├── reliability.ts      # 段階的熱負荷・確率故障・3x3 センサー保護（55% クランプ）& SensorEvent 記録・地下/処理炉
│   ├── progression.ts      # 単調増加 RP・テック/エンドレス研究・チュートリアル Phase 1-4
│   ├── quests.ts           # 動的納品クエスト生成・進捗（上限 2.65x スケーリング・二重報酬防止）
│   ├── stats.ts            # IPM / 各種 SPM / EndgameRank（Bronze/Silver/Gold）算出
│   ├── worldResources.ts   # 3 層 14 クラスタ鉱脈配置 & BFS 到達保証
│   ├── world.ts            # シード付き 64x64 タイルマップ・初期備蓄・2x2 ハブ生成
│   ├── engine.ts           # 固定ティック更新（60 TPS、下流順トポロジカル物流更新）
│   ├── actions.ts          # プレイヤーと WebMCP で完全共通の対称コマンド実行エンジン（100% 返却・自動地下判定）
│   ├── query.ts            # getFactorySummary, inspectRegion, findResources, listRecipes, getMetrics
│   └── save.ts             # バージョン付き決定論的シリアライズ / 厳格検証デシリアライズ（SAVE_FORMAT_VERSION = 1）
├── webmcp/                 # Phaser 非依存の WebMCP ツール登録・スキーマ・実行ログ記録層
│   ├── types.ts            # WebMCP 型定義（ReadToolName 5種 / MutateToolName 8種 / WebMcpHandle）
│   ├── schemas.ts          # catalog.ts 動的連動 JSON Schema 定義（全 13 ツール、hub 除外、整数型厳格化）
│   ├── readTools.ts        # 読み取り系 5 ツール実装（find_resources の cluster 集約、list_recipes レート拡張）
│   ├── buildTools.ts       # 変更系 8 ツール実装（rotate_building, repair_all, batch_actions 原子ロールバック）
│   └── bridge.ts           # feature detection 登録・呼び出しフック・リングバッファログ管理
├── game/                   # Phaser 3 2:1 アイソメトリック描画・カメラ・プロシージャル素材・入力/音響層
│   ├── config.ts           # Phaser GameConfig（pixelArt: true, roundPixels: true, antialias: false）
│   ├── iso.ts              # 2:1 ダイヤ投影（64x32 床 / 64x64 施設 / 128x128 ハブ / 16x16 アイテム）& ペインター深度計算
│   ├── palette.ts          # クラシック昼光 SC2K カラーパレット & 315° NW 3面陰影トークン
│   ├── textures.ts         # 外部画像非依存の CanvasTexture 一括生成（地形・縁・鉱床・建物 272種・物質 14種）
│   ├── sprites/
│   │   ├── isoPrimitives.ts# 3面陰影ボックス・円柱・傾斜屋根・テーパー煙突・ディザ・輪郭プリミティブ
│   │   ├── terrain.ts      # 草地 5種 / 掘込水面 / 隆起岩場 / 4種鉱床×4段階（枯渇クレーター含む）
│   │   ├── terrainEdges.ts # 4方向ビットマスクによる水面護岸壁・岩盤段差エッジオーバーレイ
│   │   ├── buildingHelpers.ts # スプライト方向矢印・状態ランプ共通ヘルパー
│   │   ├── logistics.ts    # 4フレーム方向スクロール & 自動カーブベルト・地下ベルト（in/out）・分配機・センサー
│   │   ├── machines.ts     # 採掘やぐら・煉瓦高炉・ノコギリ屋根組立機・破砕処理炉・ツイン煙突石炭火力
│   │   ├── hub.ts          # 128x128 アーコロジー風 2x2 中枢ハブ
│   │   ├── buildings.ts    # 施設スプライト統合レジストリ & 隣接カーブ判定
│   │   └── items.ts        # 16x16 斜め立体ピクセルアートアイテム（全 14 物質）
│   ├── statusRenderer.ts   # アイテム補間・落ち影・過負荷/故障/枯渇オーバーレイ・X-Ray 半透明・パーティクルプール
│   ├── overlays.ts         # 配置ゴースト・L字ベルト/矩形解体プレビュー・選択枠・WebMCP AI ハイライト枠
│   ├── minimap.ts          # 45° 回転ダイヤミニマップ（128x128）& N/E/S/W コンパス・オフスクリーン地形キャッシュ
│   ├── input.ts            # 配置・ベルトドラッグ・矩形解体ドラッグ・Qスポイト・Tabコーナー反転・検証ヘルパー
│   ├── touchControls.ts    # マルチタッチ（中点ピボットピンチズーム・2本指パン・1本指タップ/ドラッグ）
│   ├── audio.ts            # Web Audio API プロシージャル効果音（配置・解体・回転・解放・納品・故障）& ミュート
│   └── FactoryScene.ts     # ジオラマ断面描画・差分同期・ショートカット・カメラ操作（ズーム 0.35〜2.5）
├── ui/                     # 日本語 HUD & オーバーレイ UI（container.ownerDocument のみ使用・Phaser 非依存）
│   ├── hud.ts              # スリム上部バー（IPM/SPM・ランク・電力・資材備蓄・研究・シード・セーブ・X-Ray・音声・モバイル情報）
│   ├── paletteBar.ts       # 下部建築パレット（32x32 アイコン・事前レシピ/フィルター/地下モード選択・透過/スポイト/反転）
│   ├── inspector.ts        # 詳細インスペクタ（鉱脈残量・燃料残時間・レシピ/フィルター/地下モード変更・修理・3x3 センサー監視）
│   ├── tutorialCard.ts     # 折りたたみ可能なミッションガイドカード（Phase 1〜4 進捗・チェックリスト）
│   └── webmcpPanel.ts      # 常時バッジ付き WebMCP 連携ログパネル（最大 50 件・座標クリックジャンプ・サマリーコピー）
├── style.css               # PC・タブレット・モバイル 5 解像度完全対応レスポンシブスタイル（44x44px タッチターゲット）
└── main.ts                 # 固定ティックループ・10 Hz UI 間引き・localStorage オートセーブ（5s）& JSON 入出力・ベスト SPM
```

### 必須検証コマンド契約（`package.json`）

- `"verify": "tsc --noEmit && vitest run && vite build"`
- `"test": "vitest run"`
- `"build": "vite build"`

---

## 3. 空間モデルとシミュレーション仕様（60 TPS 基準）

### 3.1 完全タイルグリッド（64×64）＆ 3 層 14 クラスタ資源マップ
- **座標系**: `(x, y)` (`0 <= x < 64`, `0 <= y < 64`)。ハブは `(31, 31)`〜`(32, 32)` の 2×2 占有。
- **向き（`Direction`）**: `"N" | "E" | "S" | "W"`（N=上/画面右上、E=右/画面右下、S=下/画面左下、W=左/画面左上）。
- **地形（`TerrainType`）**: `"grass" | "rock" | "water"`。建築・鉱床は `grass` 上のみ（`worldResources.ts` で鉱床生成時に整地）。
- **3 層 14 クラスタ鉱脈配置（`src/sim/worldResources.ts`）**:
  - ハブ中心 `(31.5, 31.5)` からの距離別に 3 層・計 **14 クラスタ**を生成。クラスタ間最小ユークリッド距離 `>= 4`、上書き禁止、Tier 1 鉄・銅は角度差 `>= 90°`、中心高密度（1.25×）→外縁（0.75×）勾配を適用。
  - 全 14 クラスタに対し、ハブ周囲からの草地経路を BFS 検証し、未到達の場合は岩・水タイルを草地へ切り開いて到達を保証する。

| 層 | ハブ距離 (タイル) | クラスタ構成 (計 14) | タイル数 / 塊 | 埋蔵量 / タイル | 役割 |
| :--- | :---: | :--- | :---: | :---: | :--- |
| **Tier 1** | 5.5 〜 10.0 | 鉄 1・銅 1 | 鉄 6–7 / 銅 5–6 | 450 〜 750 | 初期ライン用 |
| **Tier 2** | 11.0 〜 18.5 | **鉄 2・銅 1・石炭 1・珪砂 1** | 6 〜 8 | 鉄 1,000–1,500<br>炭 900–1,400<br>銅・砂 800–1,300 | 中盤拡張・鋼鉄・ウェハ・火力発電用 |
| **Tier 3** | 19.5 〜 29.0 | **鉄 2・銅 2・石炭 2・珪砂 1** | 8 〜 12 | 2,000 〜 3,500 | 30〜60 SPM 本格工場・エンドゲーム用 |

### 3.2 物流帯域（6.0/s）と厳密ポート制約
- **コンベアベルト（`belt`）**: スロット容量 `3`、`BELT_MOVE_INTERVAL = 10` ticks、`lastSentTick` ペーシングおよび下流順トポロジカル post-order DFS 更新により、配置順に依存せず **厳密 6.0 items/s（360/min）** で搬送する（採掘機 6 基でちょうど 1 レーン飽和）。
- **交差ブリッジ（`underground_belt`）**:
  - 単一施設タイプに `undergroundMode: "in" | "out"` を持たせる（手動配置時は前後の同方向ブリッジから自動推定、インスペクタおよび WebMCP で変更可能）。
  - 最大スパン **`UNDERGROUND_RANGE = 4`** マス。間の非地下施設・直交/逆向き地下ベルト・鉱床・岩・水を透過して横断する（同方向 `"in"` または既接続 `"out"` に当たると探索停止し 3 台目連鎖を防止）。
  - `undergroundTransit` キュー（最大容量 `4`）へ `Math.max(10, step * 5)` ticks 後に到着予約し、最大 **6.0 items/s** で搬送する。満杯時のアイテム消滅は発生しない。
- **ポート＆進入方向規則（`src/sim/buffers.ts`）**:
  - `miner` / `sensor`: 入力を全方向拒否。
  - `underground_belt` (`out`): 外部からの入力を拒否（地下トンネルからのみ排出）。
  - `belt` / `splitter` / `filter_splitter` / `smelter` / `assembler` / `recycler` / `underground_belt` (`in`): 正面出力辺からの逆流進入（`moveDirection === oppositeDirection(target.direction)`）を拒否。3 入力レシピ（`microchip` / `automation_module`）は背面＋左右の 3 入力辺で受け入れる。
  - `splitter`: 入力元方向を除いた接続可能出力辺へ `% outputs.length` でラウンドロビン均等分配。
  - `filter_splitter`: `filterMaterial` 一致品を正面へ、それ以外を垂直左右辺へ均等分配。`filterMaterial` 未設定時（または `null` 解除時）は全出力辺へ均等分配。
  - `recycler`: `slag` のみ受入。`coal_generator`: 全 4 方向から `coal` のみ受入。
  - `hub`: 全 4 方向から受入、`slag` は搬入拒否。

### 3.3 実物質カタログ（全 14 種）＆ 生産チェーン比率（`src/sim/catalog.ts`）

| ID | 日本語名 | 区分 | 納品 RP | 入手・レシピ概要 |
| :--- | :--- | :--- | :---: | :--- |
| `iron_ore` | 鉄鉱石 | 原鉱 | — | 鉱脈から採掘（60t = 1.00/s） |
| `copper_ore` | 銅鉱石 | 原鉱 | — | 鉱脈から採掘（60t = 1.00/s） |
| `coal` | 石炭 | 原鉱・燃料 | — | 鉱脈から採掘（60t = 1.00/s）／火力発電・鋼鉄・ウェハ原料 |
| `silica_sand` | 珪砂 | 原鉱 | — | 鉱脈から採掘（60t = 1.00/s）またはスラグ還元 |
| `iron_plate` | 鉄板 | 中間材 | **1** | 基本 `2鉄鉱→1` (60t) / 高効 `3鉄鉱→2` (60t, スラグ 20%) |
| `copper_plate` | 銅板 | 中間材 | **1** | 基本 `2銅鉱→1` (60t) / 高効 `3銅鉱→2` (60t, スラグ 20%) |
| `iron_gear` | 鉄歯車 | 部品 | **4** | `2鉄板→1` (60t = 1.00/s) |
| `copper_wire` | 銅線 | 部品 | **1** | `1銅板→2` (60t = 2.00/s) |
| `steel_plate` | 鋼板 | 中間材 | **10** | `2鉄板+1石炭→1` (120t = 0.50/s, スラグ 25%) |
| `silicon_wafer` | シリコンウェハ | 中間材 | **8** | `2珪砂+1石炭→1` (120t = 0.50/s, スラグ 20%) |
| `circuit_board` | 電子基板 | 電子部品 | **20** | `1鉄板+3銅線→1` (120t = 0.50/s) |
| `microchip` | マイクロチップ | 高度部品 | **70** | `1基板+2ウェハ+2銅線→1` (240t = 0.25/s) |
| `automation_module` | 自動化モジュール | 最終研究品 | **320** | `2鋼板+4歯車+2チップ→1` (240t = 0.25/s) |
| `slag` | スラグ | 副産物 | **0** | 高効率・鋼板・ウェハで確率生成。`recycler` で `1スラグ→1珪砂` (30t = 2.00/s) |

- **目標スループット対比**: **15 SPM**（`0.25 automation_module/s`）達成には概算で基板 1・チップ 2・モジュール 1・歯車 1・銅線 2・鋼板 1・ウェハ 2・処理炉 1・鉄板 4（高効 2）・銅板 2（高効 1）を要し、**30 SPM** ではその倍規模となる（高効精錬込み 30 SPM 時、スラグ総排出 1.60/s を処理炉 1 基で全量回収し珪砂需要の 40% を還流可能）。

### 3.4 施設カタログ（全 11 施設）・備蓄経済・電力網

- **ハブ備蓄（`stockpile`）**: ハブへ納品した物質（`slag` 除く）は `delivered` と `stockpile` の双方に加算される。建設時に `stockpile` を消費し、解体時は**建設コストのみ 100% 返却**（修理は無料）。
- **初期備蓄（`INITIAL_STOCKPILE`）**: `{ iron_plate: 80, copper_plate: 30, iron_gear: 16, copper_wire: 16 }`。
- **グローバル電力網（`src/sim/power.ts`）**: 電柱配線不要の全マップ共有グリッド。`powerRatio = min(1, supplyKw / demandKw)`。
  - **停電死の螺旋防止**: 採掘ドリルは `max(0.25, powerRatio)` の最低 25% 稼働を保証。石炭火力発電所は負荷率 `max(0.2, min(1, demandKw / supplyKw))` に連動して石炭燃焼を抑制する（1 石炭 = `240` ticks = 4 秒フル負荷）。
  - **センサー電源閾値**: `powerRatio < 0.5` の間は 3×3 保護・イベント記録が停止する。

| BuildingType | 日本語名 | 初期解放 | 建築コスト | 稼働消費 / 供給 | 待機消費 | 備考 |
| :--- | :--- | :---: | :--- | :---: | :---: | :--- |
| `miner` | 採掘ドリル | ○ | 鉄板 6, 鉄歯車 2 | 10 kW | 2 kW | 停電時も最低 25% 稼働保証 |
| `belt` | コンベアベルト | ○ | 鉄板 1 | 0 kW | 0 kW | 6.0 items/s、容量 3 |
| `splitter` | 分配機 | ○ | 鉄板 4, 鉄歯車 2 | 0 kW | 0 kW | ラウンドロビン均等分配 |
| `filter_splitter` | フィルター分配機 | × | 鉄板 4, 鉄歯車 2, 銅線 4 | 0 kW | 0 kW | 全 14 物質選別（未設定時均等） |
| `underground_belt` | 交差ブリッジ | × | 鉄板 6, 鉄歯車 2 | 0 kW | 0 kW | `in`/`out`、最大スパン 4、6.0/s |
| `smelter` | 溶鉱炉 | ○ | 鉄板 8 | 基本 20 / 上位・高効 30 kW | 4 kW | 金属精錬・鋼鉄・ウェハ |
| `assembler` | 組立機 | ○ | 鉄板 8, 鉄歯車 4, 銅線 4 | 基本 20 / 電子・最終 35 kW | 4 kW | 部品・基板・チップ・モジュール |
| `recycler` | 不純物処理炉 | × | 鉄板 8, 鉄歯車 4, 銅板 4 | 25 kW | 4 kW | `1 slag → 1 silica_sand` (30t) |
| `sensor` | 流量・異常センサー | × | 鉄板 4, 銅線 6 | 5 kW | 5 kW | 周囲 3×3 監視＆熱負荷保護 |
| `coal_generator` | 石炭火力発電所 | ○ | 鉄板 10, 鉄歯車 4, 銅板 4 | **+150 kW 供給** | 0 kW | 負荷連動燃焼、全 4 方向石炭受入 |
| `hub` | 中枢納品ハブ | ○(配置不可) | — (2×2 初期配置) | **+100 kW 供給** | 0 kW | 解体不可、`slag` 搬入拒否 |

### 3.5 単調増加 RP・テックツリー・エンドレス研究・チュートリアル・クエスト・ランク

- **単調増加 RP**: 原鉱投入あたりの RP が上位製品ほど増加する設計（鉄板 1 / 銅板 1 / 銅線 1 / 鉄歯車 4 / 鋼板 10 / ウェハ 8 / 基板 20 / チップ 70 / モジュール 320 / スラグ 0）。
- **テックツリー（8 種・計 2,200 RP ＋ 納品ゲート）**:

| Tech ID | 日本語名 | RP コスト | 前提技術 | 納品ゲート | 解放内容 |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `filter_splitter` | フィルター分配機 | 80 | — | — | `filter_splitter` |
| `underground_belt` | 交差ブリッジ | 80 | — | — | `underground_belt` |
| `sensor` | 流量・異常センサー | 100 | — | — | `sensor` |
| `recycler` | 不純物処理炉 | 140 | `filter_splitter` | — | `recycler` |
| `high_efficiency` | 高効率製錬 | 200 | `filter_splitter`, `recycler` | — | `iron_plate_high`, `copper_plate_high` |
| `advanced_smelting` | 高度精錬技術 | 240 | `filter_splitter` | `iron_gear >= 20` | `steel_plate`, `silicon_wafer` |
| `electronics` | 電子工業 | 460 | `advanced_smelting` | `steel_plate >= 10`, `silicon_wafer >= 10` | `circuit_board`, `microchip` |
| `automation` | 自動化研究 | 900 | `electronics` | `microchip >= 10` | `automation_module` |

- **エンドレス効率研究（`automation` 解放後・無制限段階強化）**:
  - `endless_mining`（採掘効率強化）・`endless_crafting`（加工速度強化）：コスト `300 * (level + 1)` RP、1 レベルごとに採掘／加工速度 `+10%`。
- **チュートリアル Phase 1〜4（計 640 RP）**:
  - **Phase 1 (50 RP)**: 手動採掘(`miner`) / 手動製錬(`smelter`) / 鉄板 10 納品 / 銅板 10 納品
  - **Phase 2 (90 RP)**: バッチ建設（**WebMCP 構築操作 ≥ 1 回 または ドリル 4＋溶鉱炉 2＋分配機 1** のデュアルルート）/ 鉄板 50 & 銅板 50 納品 / 交差ブリッジまたは石炭火力設置
  - **Phase 3 (200 RP)**: `advanced_smelting` & `electronics` 解放 / 交差ブリッジ実通過（`undergroundMovedTotal > 0`）またはフィルター設定 / 銅線 20 & 電子基板 5 納品
  - **Phase 4 (300 RP)**: `automation` 解放 / スラグ 10 個実処理（`recycledSlagTotal >= 10`）/ 稼働施設周囲 3×3 に正常センサー配置 / マイクロチップ 10 & 自動化モジュール 5 納品
- **動的納品クエスト（`src/sim/quests.ts`）**: 最大 3 件同時、有効期限 `36,000` ticks（10 分 @ 1x）。進行倍率 `min(2.65, 1 + unlockedTechs * 0.25 + tutorialPhase * 0.25)`（最大 `2.65×`）。完了フラグチェックにより二重報酬を防止。
- **目標 SPM ランク（`src/sim/stats.ts`）**: `automation_module` の毎分納品数に基づき **Bronze (15+ SPM) / Silver (30+ SPM) / Gold (60+ SPM)** を判定し、シード別最高 SPM を永続化する。

### 3.6 段階的信頼性工学＆3×3 センサー監視（`src/sim/reliability.ts`）
- **定数**: `OVERLOAD_THRESHOLD = 7200`（120s @ 1x）、`HIGH_LOAD_WARNING_RATIO = 0.60`、`SENSOR_HIGH_LOAD_ALERT_RATIO = 0.65`、`SENSOR_NORMAL_CLAMP_RATIO = 0.55`（`3960`）、`FAULT_PROB_START_RATIO = 0.80`、`JAM_ALERT_THRESHOLD = 180`（3s）。
- **高負荷レシピ**: `iron_plate_high`, `copper_plate_high`, `steel_plate`, `silicon_wafer`, `circuit_board`, `microchip`, `automation_module`（Phase 1–2 基本レシピは通常稼働時熱蓄積 0）。
- **熱負荷増減**:
  - 出力接続あり＆詰まり中: `+1.0/t`（3×3 センサー保護下は `+0.5/t`）。
  - 高負荷レシピ通常稼働中: `+0.25/t`（3×3 センサー保護下は `+0.125/t` かつ上限 **55% = 3,960** でクランプ → 警告バー 60%・`high_load` アラート 65% を超えず誤警告ゼロ＆無故障）。
  - 冷却: `-3.0/t`（出力未接続時は `-4.0/t`）。
- **故障抽選**: 60 ticks ごとに判定。負荷率 `0.80` 未満は 0%、`0.80〜1.00` は `p = 0.01 + 0.09 * ((r - 0.8) / 0.2)^2` をシード PRNG で抽選、`>= 1.00` で確定 `faulted = true`。修理は無料（個別修理・一括修理・WebMCP `repair_all` / `set_recipe({ repair: true })`）。
- **センサー監視**: 通電中（`powerRatio >= 0.5`）かつ正常な `sensor` が周囲 3×3 の `high_load`, `jam`, `low_deposit (< 15%)`, `depleted`, `overload` を検知し、最大 64 件の `SensorEvent` リングバッファへクールダウン `300` ticks で記録する。

### 3.7 決定論的セーブ／ロード（`src/sim/save.ts` & `src/main.ts`）
- **`src/sim/save.ts`**: `SAVE_FORMAT_VERSION = 1`。`serializeWorldToData` / `serializeWorld` / `deserializeWorld` を純粋関数として提供。
  - `WorldState`・`Tile`・`BuildingState` 全フィールド（`rngState`, `undergroundTransit`, `fuelTicksRemaining`, `endlessResearch`, `sensorEvents`, `buildings` キー順序含む）を完全複製し、同一ティックからのビット同一な決定論的リプレイを保証する。
  - `deserializeWorld` は JSON 構文・プロトタイプ汚染キー（`__proto__`, `constructor`, `prototype`）・バージョン・マップ範囲・ハブ一意性・カタログ参照整合性・タイル↔建物双方向リンクを厳格検証し、例外を投げず `{ success: false, error }` を返す。
- **`src/main.ts` 永続化**: `localStorage` キー `agentcraft_autosave_v1`（5 秒間隔オートセーブ、`beforeunload`/`pagehide` 保存、起動時復元）、`agentcraft_best_spm_v1`（シード別ベスト SPM）、および HUD `セーブ` ポップオーバーからの手動セーブ・JSON 書き出し・JSON 読み込みに対応。

---

## 4. SC2K 風 2:1 アイソメトリック・グラフィック＆UX 仕様

### 4.1 2:1 ダイヤ投影仕様（`src/game/iso.ts`）
- **規格サイズ**:
  - 床ダイヤ（地形・鉱床）: **`64 × 32 px`**（`HALF_W = 32`, `HALF_H = 16`、隆起岩場・護岸壁マスクは `64 × 48 px`）
  - 1×1 施設キャンバス: **`64 × 64 px`**
  - 2×2 中枢ハブ（`hub`）: **`128 × 128 px`**
  - ベルト上アイテム: **`16 × 16 px`**（斜め立体ピクセルアート）
  - マップ全体: `4096 × 2240 px`（`ISO_ORIGIN_X = 2048`, `ISO_ORIGIN_Y = 96`）
- **投影式・逆ピック式**:
  - `tileToScreen(tx, ty)`: `cx = 2048 + (tx - ty) * 32`, `cy = 96 + (tx + ty + 1) * 16`
  - `screenToTile(wx, wy)`: `u = (dx / 32 + dy / 16) / 2`, `v = (dy / 16 - dx / 32) / 2` → `{ x: Math.floor(u), y: Math.floor(v) }`
  - `directionToIsoDelta(dir)`: `N → (+32, -16)`, `E → (+32, +16)`, `S → (-32, +16)`, `W → (-32, -16)`
- **ペインター法深度バンド**:
  1. `0` (`DIORAMA_DEPTH`): 南西・南東外周の表土＋岩盤カット断面ジオラマ（背景 `#141923`）
  2. `100 + (tx + ty)` / `+0.5`: 地形ダイヤ / 護岸壁・岩盤エッジオーバーレイ
  3. `300 + (tx + ty)`: 立体鉱床アウトクロップ（残量 4 段階、枯渇時は採掘クレーター）
  4. `500 + (tx + ty) * 10 + sub`: 床物流(`0`) → アイテム影(`2`) → アイテム(`3`) → 1×1 施設(`5`) → 煙/蒸気/納品パーティクル(`7`)。**2×2 ハブの深度キーは `500 + (ox + oy + 1.5) * 10 + 5`**。
  5. `2000`: モードオーバーレイ・ドラッグプレビュー、`2100`: 配置ゴースト、`2500`: ステータス/警告/故障/枯渇オーバーレイ、`2800`: WebMCP AI ハイライト枠。

### 4.2 プロシージャル立体アート・可視性・音響・モバイル UX
- **昼光 SC2K パレット＆立体表現**: 左上 315° 統一光源の 3 面陰影、`#1E222A` 濃紺スレート輪郭、南東落ち影。外部画像ゼロで起動時に 272 種の施設テクスチャ・地形・鉱床・14 種アイテムを Canvas2D 生成する。
- **ベルト＆施設**: 4 フレーム方向スクロール＋自動カーブ（`straight` / `curve_left` / `curve_right`）、地下ベルト入口/出口、煉瓦高炉の煙・石炭火力の蒸気・ハブ納品スパークルを軽量 `ParticlePool` で描画。
- **X-Ray 半透明表示**: `V` キーまたは HUD/パレットのボタンで背の高い施設を半透明（`alpha = 0.42`）にし、裏側のベルト・ポートを視認可能にする。
- **45° ダイヤミニマップ（`src/game/minimap.ts`）**: `N`=右上・`E`=右下・`S`=左下・`W`=左上の 45° 回転表示、コンパスラベル、`worldView` 準拠の視界枠、オフスクリーン地形キャッシュで 60 FPS 再描画負荷を削減。
- **プロシージャル Web Audio（`src/game/audio.ts`）**: 配置・解体・回転・テック解放・納品・故障の効果音を合成し、HUD 音声ボタンでミュート切替可能。
- **5 解像度完全対応＆操作性（`src/style.css`, `src/game/touchControls.ts`）**: 375×667 / 390×844 / 768×1024 / 1280×720 / 1920×1080 で重なり・クリップゼロ。中点ピボットのピンチズーム（`0.35〜2.5`）、44×44px タッチターゲット、モバイル情報ドロワー＆ボトムシート型インスペクタ、ドラッグ矩形解体、`Q` スポイト、`Tab` コーナー反転、10 Hz DOM 更新間引きを備える。

---

## 5. WebMCP 公開ツール仕様（全 13 ツール・完全対称操作）

起動時に `document.modelContext ?? navigator.modelContext` を検出し（未対応時は手動プレイモードとして安全に動作）、以下の **13 ツール（Read 5 + Mutate 8）** を登録する。全列挙型は `src/sim/catalog.ts` から動的生成され、全ミューテーションは `src/sim/actions.ts` を通じて手動操作と同一の検証・コスト消費・100% 返却・エラー返却を行う。ツール成功時は対象領域にハイライトアニメーションを表示する。

### 読み取りツール（Read — 5 ツール）
1. `get_factory_summary`: マップ寸法・ハブ位置・`delivered`・`stockpile`・`power`・`endlessResearch`・`endgameRank`・`totalIpm`/`electronicSpm`/`spm`・稼働/故障/枯渇数・`unlockedTechs`・`techTree`・`tutorialProgress`・`activeQuests`・`researchPoints`。
2. `inspect_region`: `{ x, y, width, height }`（最大 24×24、整数必須）内の地形・鉱床・施設（`beltItems`, `inputBuffer`, `outputBuffer`, `load`, `loadRatio`, `blockedTicks`, `idleTicks`, `sensorProtected`, `filterMaterial`, `undergroundMode`, `fuelTicksRemaining`）。
3. `find_resources`: `{ material?, onlyAvailable?, limit?, groupByCluster? }` — `material` は原鉱 4 種（`iron_ore`, `copper_ore`, `coal`, `silica_sand`）に厳格化。`groupByCluster: true` で連結クラスタ単位の座標・総埋蔵量を返却。
4. `list_recipes`: `{ onlyUnlocked? }` — 入出力、処理ティック、解放状況に加え `slagChance`, `inputsPerMin`, `outputsPerMin`, `highLoad` を返却。
5. `get_metrics`: `{ windowTicks? }` — 全 14 物質の `deliveriesPerMinute`, `totalIpm`, `electronicSpm`, `spm`, `endgameRank`, `power`, 閾値付き `bottlenecks`（`blockedTicks >= 30 || idleTicks >= 60`）, `alerts`, `sensorEvents`, `researchPoints`。

### 変更ツール（Mutate — 8 ツール）
6. `place_building`: `{ x, y, type, direction, recipeId?, filterMaterial?, undergroundMode? }` — `"hub"` を除く全 10 施設（`coal_generator` 含む）を配置し、`stockpile` コストを消費。
7. `place_belt_line`: `{ startX, startY, endX, endY, cornerFirst? }` — 2 点間を L 字または直線でベルト敷設（備蓄不足・衝突・範囲外時は変更をロールバック）。
8. `remove_area`: `{ x, y, width, height }` — 指定矩形内の施設・ベルトを解体撤去し、建設コストを 100% 返却（`hub` は保護）。
9. `set_recipe`: `{ x, y, recipeId?, filterMaterial?, undergroundMode?, repair? }` — 全検証を事前実行したうえでレシピ変更・フィルター設定/`null` 解除・地下モード（`in`/`out`）変更・無料修理を行う。
10. `rotate_building`: `{ x, y, direction? }` — 指定施設を目標方向または時計回り 90° 回転（`actions.ts` 経由で手動回転と完全共通）。
11. `repair_all`: `{}` — 工場内の全故障施設を一括修理（HUD「一括修理」と完全対称）。
12. `batch_actions`: `{ actions: Array<{ kind, input }>, atomic?: boolean }` — `place_building`, `place_belt_line`, `remove_area`, `set_recipe`, `rotate_building`, `unlock_tech` を一括実行。`atomic: true` 時は `tiles`/`buildings`/`stockpile`/`researchPoints`/`unlockedTechs`/`endlessResearch` を含めて完全ロールバック。`atomic: false` でも 1 件以上成功時は UI/シーン再同期を発火。
13. `unlock_tech`: `{ techId }` — 通常テック 8 種およびエンドレス研究（`endless_mining`, `endless_crafting`）をアンロックし、前提技術・納品ゲート・RP 不足時は構造化エラーを返す。

---

## 6. GitHub Pages 公開要件

- `vite.config.ts` で `base: '/factory-game/'` を設定。
- `.github/workflows/deploy-pages.yml` により、`main` ブランチへのプッシュ時に `npm ci` → `npm run verify` → `actions/upload-pages-artifact` → `actions/deploy-pages` を自動実行して GitHub Pages へ公開する。
