# Agentcraft 設計仕様書 (`docs/design.md`)

> 「君の言葉が、万の歯車を回す」 — WebMCP × SC2K 風 2:1 アイソメトリック × 実物質工場自動化シミュレーション

## 1. コンセプトと基本方針

- **タイトル**: **Agentcraft**
- **ジャンル**: ブラウザ動作・SC2K 風 2:1 アイソメトリック・完全タイルグリッド型工場自動化シミュレーション × WebMCP 協働ゲーム
- **UI 表示言語**: **日本語 UI**（施設名・物質名・HUD・ミッション・インスペクタ・操作ガイドは日本語で統一。WebMCP のツール名・JSON Schema・返却ペイロードは AI エージェント精度のため **英語** とする）
- **AI 連携方式**: **WebMCP（`document.modelContext` / `navigator.modelContext` フォールバック）のみ**
  - `window.ai` / `LanguageModel`（Prompt API）および BYOK（外部 LLM API キー設定 UI・サーバー通信）は**実装しない**。
  - 静的サイト（GitHub Pages）上で完結し、外部のブラウザ AI エージェントへ構造化ツール（全 13 ツール）を公開する。
- **手動 / WebMCP 対称性原則**:
  - 工場物理・建設/解体/修理/回転ルール・全 64×64 マップへのアクセス・工場テック研究（`unlock_tech`、初期状態から常時利用可能）は**プレイヤーと WebMCP で 100% 対称**。
  - **AI のツール能力拡張のみ（3 ブランチ / 8 ノード・計 1,135 RP）がプレイヤー手動専売**であり、HUD「研究」ドロワー内の **「AI ツール拡張（手動）」** タブから同一の RP・ハブ備蓄を消費して解放する。
  - AI 側の制約は電力消費（**0 kW**）ではなく **AP（Action Points）時間スロットル** と段階的ツール／情報スコープ解放によって表現される（wait/sleep ツールは持たず、AP 不足時は `INSUFFICIENT_AP` を返却して時間経過での自然回復を待つ）。

---

## 2. 技術スタックとリポジトリ構成

| 項目 | 選定技術 |
| :--- | :--- |
| ビルド / 言語 | Vite 6 + TypeScript 5.7（`strict: true`, `noUncheckedIndexedAccess: true`, `isolatedModules: true`） |
| 2D ゲームエンジン | Phaser 3（`pixelArt: true`, `roundPixels: true`, `antialias: false`） |
| テスト | Vitest 3（`48` テストファイル、`1,390+` テスト、非対話単発実行 `vitest run`） |
| デプロイ | GitHub Pages（Vite `base: '/factory-game/'` + `.github/workflows/deploy-pages.yml`） |

### アーキテクチャ境界（関心の厳密分離）

Phaser やブラウザ DOM に依存せずにシミュレーションと WebMCP ハンドラを高速・決定論的に検証するため、以下の 4 層へ分離する。`src/sim/` は `phaser`, `window`, `document`, `localStorage`, `src/webmcp/`, `src/game/`, `src/ui/` を一切参照せず、`src/webmcp/` は `manualUnlockToolNode` を一切インポートしない。

```text
src/
├── sim/                    # 純 TypeScript ヘッドレスシミュレーション（DOM / Phaser / Storage 完全非依存）
│   ├── types.ts            # Direction, MaterialId, BuildingType, BuildingVariantId, TechId(12種), ToolNodeId(8種), WorldState
│   ├── constants.ts        # 時間定数（TICKS_PER_SECOND=60, TICKS_PER_MINUTE=3600, QUEST_DURATION_TICKS=36000）
│   ├── catalog.ts          # 物質(14)・施設(11)・修理/熱維持費控除・レシピ(11)・工場テック(12)・クエスト定義
│   ├── variants.ts         # 10カテゴリ/23配置可能バリアント定義・2x2フットプリント/6入力2出力ポート・水辺/鉱床ヘルパー
│   ├── agentPolicy.ts      # 手動専売 3ブランチ/8ノード AIツール拡張・AP回復/消費・リーク防止スコープフィルタ
│   ├── utilization.ts      # 600ティック移動窓稼働率（40×30bit 循環ワード: utilizationPct/starvedPct/blockedPct/理論・実績毎分）
│   ├── buffers.ts          # 厳密ポート進入方向判定・バッファ上限・パラメータ化ベルトヘルパー・アイテム転送
│   ├── power.ts            # グローバル電力網計算（Hub/太陽光優先メリットオーダー電源）& 蒸気タービン/石炭火力
│   ├── reliability.ts      # 段階的熱負荷・確率故障・3x3/5x5 センサー保護・自己冷却クランプ・異種ブリッジ独立ペアリング
│   ├── progression.ts      # 単調増加 RP・12ノード/2,890 RP テック・エンドレス研究・5段階ハブ進化・チュートリアル Phase 1-4
│   ├── quests.ts           # 動的納品クエスト生成・進捗（上限 2.65x スケーリング・二重報酬防止）
│   ├── stats.ts            # IPM / 各種 SPM / EndgameRank（Bronze/Silver/Gold）算出
│   ├── worldResources.ts   # 3層 14クラスタ鉱脈配置（hubCenter 基準）& BFS 到達保証
│   ├── world.ts            # シード付き 64x64 タイルマップ・初期備蓄・2x2 ハブ生成・hubCenter 算出
│   ├── engine.ts           # 固定ティック更新（60 TPS、下流順トポロジカル物流・600t稼働率・AP同期・15%還元・精製分離）
│   ├── actions.ts          # プレイヤー/WebMCP 共通対称コマンド実行エンジン（2x2占有/4タイル解決/同サイズ置換/6種 batchActions）
│   ├── query.ts            # getFactorySummary, inspectRegion, findResources (hubCenter基準), listRecipes, getMetrics
│   └── save.ts             # バージョン付き決定論的シリアライズ / 厳格検証（SAVE_FORMAT_VERSION = 2 & V1→V2 自動マイグレーション）
├── webmcp/                 # Phaser・manualUnlockToolNode 非依存の WebMCP 層
│   ├── types.ts            # WebMCP 型定義（Read 5 / Mutate 8 / AbortSignal対応登録 / WebMcpHandle.syncTools）
│   ├── schemas.ts          # 動的 JSON Schema 生成（buildActiveToolSchemas：解放状態に応じツール・上限・variantId 説明を動的更新）
│   ├── readTools.ts        # 読み取り系 5 ツール実装（hubCenter 基準 find_resources 等）
│   ├── buildTools.ts       # 変更系 8 ツール実装（actions.ts 統一 batch_actions 委譲・variantId / outputSplit 対応）
│   └── bridge.ts           # 4段階検証/APゲート・情報リーク遮断・AbortController/unregisterTool 動的再登録・ログ履歴
├── game/                   # Phaser 3 2:1 アイソメトリック描画・カメラ・プロシージャル素材・入力/音響層
│   ├── config.ts           # Phaser GameConfig（pixelArt: true, roundPixels: true, antialias: false, Canvas 自動フォールバック）
│   ├── iso.ts              # 2:1 ダイヤ投影（64x32 床 / 64x64 1x1 / 128x128 2x2）& getMultiTileBuildingDepth / getHubDepth
│   ├── palette.ts          # クラシック昼光 SC2K カラーパレット & 315° NW 3面陰影トークン
│   ├── textures.ts         # 外部画像非依存の CanvasTexture 一括生成（全 897 種・128x128 は 144 種）
│   ├── sprites/
│   │   ├── isoPrimitives.ts# 3面陰影ボックス・円柱・傾斜屋根・テーパー煙突・ディザ・輪郭プリミティブ
│   │   ├── terrain.ts      # 草地 5種 / 掘込水面 3種 / 隆起岩場 4種 / 4種鉱床×4段階（ベベル/スペキュラ強調）
│   │   ├── terrainEdges.ts # 4方向ビットマスクによる水面護岸壁・岩盤段差エッジオーバーレイ
│   │   ├── buildingHelpers.ts # スプライト方向矢印・状態ランプ共通ヘルパー
│   │   ├── logistics.ts    # 標準 4f ベルト＆自動カーブ・4f 分配機/フィルター分配機・地下ベルト（in/out）
│   │   ├── logisticsVariants.ts # express_belt (4f)・buffer_belt (4f)・long_bridge (2f in/out)
│   │   ├── machines.ts     # 標準 1x1 採掘やぐら・煉瓦高炉・ノコギリ屋根組立機・破砕処理炉・ツイン煙突石炭火力
│   │   ├── machineVariants.ts # Wave 1/2 機械スプライト（128x128 2x2 重工業 4種 + 64x64 精密/広域 6種）
│   │   ├── hub.ts          # 128x128 アーコロジー風 2x2 中枢ハブ（5段階進化 Stage 0..4）
│   │   ├── buildings.ts    # 施設スプライト統合レジストリ・複合テクスチャキー（標準互換）・隣接カーブ判定
│   │   └── items.ts        # 16x16 斜め立体ピクセルアートアイテム（全 14 物質）
│   ├── statusRenderer.ts   # 多速度ベルト補間・item_shadow Sprite・powerRatio 連動 4f位相・2px炉心グロー・グレード別納品演出
│   ├── placementEffects.ts # 配置/AI一括構築ホログラム＆エフェクトコントローラ
│   ├── overlays.ts         # 1x1/2x2 配置ゴースト（6入力/2出力矢印・3x3/5x5センサー圏・4/8マス地下ガイド）・AIハイライト枠
│   ├── minimap.ts          # 45° 回転ダイヤミニマップ（128x128）& コンパス・オフスクリーン地形キャッシュ
│   ├── input.ts            # バリアント/outputSplit 状態・配置・L字ドラッグ・矩形解体・Qスポイト・Tab反転
│   ├── touchControls.ts    # マルチタッチ（中点ピボットピンチズーム・2本指パン・1本指タップ/ドラッグ）
│   ├── audio.ts            # Web Audio API プロシージャル効果音（配置・解体・回転・解放・納品・故障）& ミュート
│   └── FactoryScene.ts     # ジオラマ断面・depositCoordsキャッシュ・setTexture差分更新・水面リップル周期・カメラ操作（0.35〜2.5）
├── ui/                     # 日本語 HUD & オーバーレイ UI（container.ownerDocument のみ使用・Phaser 非依存）
│   ├── hud.ts              # スリム上部バー・研究ドロワー（「工場テック」12種+エンドレス / 「AI ツール拡張（手動）」8ノード）
│   ├── paletteBar.ts       # 下部10スロットパレット・バリアントサブトレイチップ・事前設定（レシピ/フィルター/地下/outputSplit）
│   ├── inspector.ts        # 詳細インスペクタ（2x2表示・600t稼働率・水辺/内陸判定・鉱脈残量・燃料残時間・修理・センサー監視）
│   ├── iconHelpers.ts      # バリアント対応 32x32 建築アイコン・物質アイコン・SVG ヘルパー
│   ├── tutorialCard.ts     # 折りたたみ可能なミッションガイドカード（Phase 1〜4 進捗・チェックリスト）
│   └── webmcpPanel.ts      # 常時バッジ付き WebMCP 連携ログパネル（最大 50 件・座標クリックジャンプ・サマリーコピー）
├── style.css               # PC・タブレット・モバイル 5 解像度完全対応レスポンシブスタイル（44x44px タッチターゲット）
└── main.ts                 # 固定ティックループ・10 Hz UI 間引き・localStorage オートセーブ（5s）& Save V2・syncTools 連動
```

### 必須検証コマンド契約（`package.json`）

- `"verify": "tsc --noEmit && vitest run && vite build"`
- `"test": "vitest run"`
- `"build": "vite build"`

---

## 3. 空間モデルとシミュレーション仕様（60 TPS 基準）

### 3.1 完全タイルグリッド（64×64）＆ 3 層 14 クラスタ資源マップ
- **座標系**: `(x, y)` (`0 <= x < 64`, `0 <= y < 64`)。ハブは `(31, 31)`〜`(32, 32)` の 2×2 占有（中心 `hubCenter = (31.5, 31.5)`）。全 64×64 マップはティック 0 からプレイヤー・WebMCP 双方に開放（エリアロックなし）。
- **向き（`Direction`）**: `"N" | "E" | "S" | "W"`（N=右上、E=右下、S=左下、W=左上）。
- **地形（`TerrainType`）**: `"grass" | "rock" | "water"`。建築・鉱床は `grass` 上のみ（`worldResources.ts` で鉱床生成時に整地）。
- **3 層 14 クラスタ鉱脈配置（`src/sim/worldResources.ts`）**:
  - `hubCenter (31.5, 31.5)` からの距離別に 3 層・計 **14 クラスタ**を生成。クラスタ間最小ユークリッド距離 `>= 4`、上書き禁止、Tier 1 鉄・銅は角度差 `>= 90°`、中心高密度（1.25×）→外縁（0.75×）勾配を適用。
  - 全 14 クラスタに対しハブ周囲からの草地経路を BFS 検証し、未到達時は岩・水を草地へ切り開いて到達を保証。

| 層 | ハブ距離 (タイル) | クラスタ構成 (計 14) | タイル数 / 塊 | 埋蔵量 / タイル | 役割 |
| :--- | :---: | :--- | :---: | :---: | :--- |
| **Tier 1** | 5.5 〜 10.0 | 鉄 1・銅 1 | 鉄 6–7 / 銅 5–6 | 2,000 〜 3,000 | 初期ライン用 |
| **Tier 2** | 11.0 〜 18.5 | **鉄 2・銅 1・石炭 1・珪砂 1** | 6 〜 8 | 鉄 3,500–5,500<br>銅・炭・砂 3,000–5,000 | 中盤拡張・鋼鉄・ウェハ・火力発電用 |
| **Tier 3** | 19.5 〜 29.0 | **鉄 2・銅 2・石炭 2・珪砂 1** | 8 〜 12 | 6,000 〜 9,500 | 30〜60 SPM 本格工場・エンドゲーム用 |

### 3.2 `2×2` マルチタイル建築と厳密ポート・物流制約
- **マルチタイル占有＆4 タイル解決（`src/sim/variants.ts`, `src/sim/actions.ts`）**:
  - `hub` および `2×2` 重工業バリアント 4 種（`strip_excavator`, `arc_smelter`, `press_assembler`, `steam_turbine`）はアンカー `(x, y)` を左上として 4 タイルを占領し、全占有タイルの `tile.buildingId` を双方向リンクする。
  - `resolveBuildingAt(world, x, y)` により 4 タイルのどこをクリック／指定しても同一建物へ解決され、`removeArea` は矩形と 1 マスでも交差する `2×2` 建物を 1 回だけ解体・返却する。`replace: true` による置換は同一フットプリント（かつ `2×2` は同一アンカー座標）のみ許可し、不一致時は `SIZE_MISMATCH_ON_REPLACE` を返す。
- **`2×2` 6 入力辺 & 2 正面出力ポート（`getBuildingFrontOutputPorts`）**:
  - 正面を除く 3 面（各面 2 辺＝計 **6 入力辺**）から搬入を受け入れ、正面 2 タイル（進行方向左を **Front-Left**、右を **Front-Right**）から搬出する。
  - **`outputSplit?: "balanced" | "slag_right"`**（`arc_smelter`, `press_assembler` 対応）:
    - `"balanced"`（既定）: `roundRobinIndex` 側から出力を試み、詰まり／未接続時は同一ティック内にもう一方の正面ポートへフォールバックする（単線接続でも半減しない）。
    - `"slag_right"`: 主産物を **Front-Left**、副産物 `slag` を **Front-Right** へ自動分離出力する。
- **ベルト帯域（`src/sim/buffers.ts`, `src/sim/engine.ts`）**:
  - パラメータ化された `getBeltMoveInterval` / `getBeltCapacity` と `lastSentTick`・下流順トポロジカル DFS により配置順非依存で搬送する：
    - `standard`: `6.0/s`（`360/min`, `10t`, 容量 `3`, `0 kW`）
    - `express_belt`: `10.0/s`（`600/min`, `6t`, 容量 `3`, 常時 `1 kW`）
    - `buffer_belt`: `4.0/s`（`240/min`, `15t`, 容量 `6`, `0 kW`）
  - `place_belt_line` は単一タイルの明示 `direction`、`variantId` 指定、および末端隣接消費者への自動向き合わせ（`resolveTerminalBeltDirection`）に対応。
- **交差ブリッジ（`underground_belt`）＆異種バリアント独立ペアリング**:
  - `standard`: 最大スパン **`4`** マス、`6.0/s`（`10t`）、容量 `3` / トンネル容量 `4`、通過時間 `max(10, step * 5)`、`0 kW`。
  - `long_bridge`: 最大スパン **`8`** マス、`10.0/s`（`6t`）、容量 `3` / トンネル容量 `8`、通過時間 `max(6, step * 3)`、両端各 **`3 kW`**（1 ペア `6 kW`）。
  - `findUndergroundPairs` は**同一バリアント同士（`standard ↔ standard` / `long_bridge ↔ long_bridge`）のみをペアリング**するため、標準ブリッジと長距離ブリッジが同一直線上で交差しても干渉しない。
- **ポート＆進入方向規則**:
  - `miner` / `sensor` / `coal_generator: solar_array` / `underground_belt (out)`: 外部入力を拒否。
  - `belt` / `splitter` / `filter_splitter` / `smelter` / `assembler` / `recycler` / `underground_belt (in)`: 正面出力辺からの逆流進入を拒否。
  - `splitter`: 接続可能出力辺へラウンドロビン均等分配。`filter_splitter`: `filterMaterial` 一致品を正面、それ以外を左右垂直辺へ分配（未設定/`null` で全辺均等）。
  - `recycler`: `slag` のみ受入。`coal_generator`（`standard`, `steam_turbine`）: 全周から `coal` のみ受入。`hub`: 全周から受入、`slag` は拒否。

### 3.3 実物質カタログ（全 14 種）＆ レシピ（全 11 種）（`src/sim/catalog.ts`）

| ID | 日本語名 | 区分 | 納品 RP | 入手・レシピ概要 |
| :--- | :--- | :--- | :---: | :--- |
| `iron_ore` | 鉄鉱石 | 原鉱 | — | 鉱脈から採掘（標準 60/分, 露天 90/分×鉱床, 深層 45/分） |
| `copper_ore` | 銅鉱石 | 原鉱 | — | 鉱脈から採掘 |
| `coal` | 石炭 | 原鉱・燃料 | — | 鉱脈から採掘／火力発電・蒸気タービン・鋼鉄・ウェハ原料 |
| `silica_sand` | 珪砂 | 原鉱 | — | 鉱脈から採掘またはスラグ処理 |
| `iron_plate` | 鉄板 | 中間材 | **1** | 基本 `2鉄鉱→1` (60t) / 高効 `3鉄鉱→2` (60t, スラグ 20%) |
| `copper_plate` | 銅板 | 中間材 | **1** | 基本 `2銅鉱→1` (60t) / 高効 `3銅鉱→2` (60t, スラグ 20%) |
| `iron_gear` | 鉄歯車 | 部品 | **4** | `2鉄板→1` (60t = 1.00/s) |
| `copper_wire` | 銅線 | 部品 | **1** | `1銅板→2` (60t = 2.00/s) |
| `steel_plate` | 鋼板 | 中間材 | **10** | `2鉄板+1石炭→1` (120t = 0.50/s, スラグ 25%) |
| `silicon_wafer` | シリコンウェハ | 中間材 | **8** | `2珪砂+1石炭→1` (120t = 0.50/s, スラグ 20%) |
| `circuit_board` | 電子基板 | 電子部品 | **20** | `1鉄板+3銅線→1` (120t = 0.50/s) |
| `microchip` | マイクロチップ | 高度部品 | **70** | `1基板+2ウェハ+2銅線→1` (240t = 0.25/s) |
| `automation_module` | 自動化モジュール | 最終研究品 | **320** | `2鋼板+4歯車+2チップ→1` (240t = 0.25/s) |
| `slag` | スラグ | 副産物 | **0** | 高効/鋼鉄/ウェハ/アーク炉で生成。処理炉 `120/分`、精製分離炉 `60/分` で処理 |

### 3.4 施設カタログ（全 10 配置カテゴリ / 23 バリアント + ハブ）＆ 電力網

人工的なシナジー倍率やバフ・ペナルティは持たず、建設コスト・待機電力・整数スループット比（`0.75× / 1.0× / 3.0×` 施設と `240 / 360 / 600 items/min` ベルト）のみで最適解が自然に分岐する。

| カテゴリ | `variantId` | サイズ | テックゲート | 建築コスト | 稼働 / 供給 | 待機消費 | 固有仕様・熱/物流特性 |
| :--- | :--- | :---: | :--- | :--- | :---: | :---: | :--- |
| `miner` | `standard` | 1×1 | *(初期)* | 鉄板6, 歯車2 | `60/分` / 10 kW | 3 kW | 停電時最低 25% 保証、鉱床消費 `1.0×`、発熱 0 |
| `miner` | `strip_excavator` | **2×2** | `heavy_industry` | 鉄板26, 歯車14 | `k×90/分` / `30+15k kW` | 22 kW | 1〜4 鉱床(`k`)同時採掘(最大360/分)、消費 `1.15×`、稼働時発熱 `+0.25/t`、2出力 |
| `miner` | `deep_bore` | 1×1 | `precision_engineering` | 鉄板8, 銅板8, 銅線10 | `45/分` / 8 kW | 2 kW | 鉱床消費 **`0.70×`**（寿命約 1.43×）、発熱 0 |
| `smelter` | `standard` | 1×1 | *(初期)* | 鉄板8 | `1.0×` / 20(基本)・30(上位) kW | 6 kW | スラグ `1.0×`、高負荷レシピ時のみ発熱 `1.0×` |
| `smelter` | `arc_smelter` | **2×2** | `heavy_industry` | 鉄板32, 歯車12, 銅線16 | **`3.0×`** / 110・160 kW | 35 kW | 6入力/2出力(`outputSplit`)、スラグ **`+0.10`**、全レシピ発熱 `1.6×` |
| `smelter` | `recuperative_kiln` | 1×1 | `precision_engineering` | 鉄板8, 銅板10, 銅線8 | `0.75×` / 13・20 kW | 3 kW | スラグ **`0.5×`**、**自己冷却平衡**（熱負荷 50% クランプ・無センサー無故障） |
| `assembler` | `standard` | 1×1 | *(初期)* | 鉄板8, 歯車4, 銅線4 | `1.0×` / 20(基本)・35(上位) kW | 6 kW | 高負荷レシピ時のみ発熱 `1.0×` |
| `assembler` | `press_assembler` | **2×2** | `heavy_industry` | 鉄板28, 歯車18, 銅板12 | **`3.0×`** / 105・175 kW | 35 kW | 6入力/2出力(`outputSplit`)、全レシピ発熱 `1.5×` |
| `assembler` | `cleanroom_fab` | 1×1 | `precision_engineering` | 鉄板10, 銅板10, 銅線16 | `0.75×` / 13・23 kW | 3 kW | **自己冷却平衡**（50% クランプ）、**素材 15% 還元**（`rebateAcc` で整数化し `stockpile` へ返還） |
| `belt` | `standard` | 1×1 | *(初期)* | 鉄板1 | `360/分` (`10t`) | 0 kW | 容量 `3` |
| `belt` | `express_belt` | 1×1 | `express_logistics` | 鉄板2, 歯車1, 銅線1 | `600/分` (`6t`) / 1 kW | 1 kW | 容量 `3`、常時 `1 kW/タイル` 消費 |
| `belt` | `buffer_belt` | 1×1 | `express_logistics` | 鉄板3, 歯車1 | `240/分` (`15t`) | 0 kW | 容量 **`6`**（2 倍蓄圧） |
| `splitter` | `standard` | 1×1 | *(初期)* | 鉄板4, 歯車2 | `360/分` | 0 kW | ラウンドロビン均等分配（4f アニメ） |
| `filter_splitter` | `standard` | 1×1 | `filter_splitter` | 鉄板4, 歯車2, 銅線4 | `360/分` | 0 kW | 全 14 物質選別（4f アニメ） |
| `underground_belt` | `standard` | 1×1 | `underground_belt` | 鉄板6, 歯車2 | `360/分` (`10t`) | 0 kW | 最大スパン `4`、トンネル容量 `4` |
| `underground_belt` | `long_bridge` | 1×1 | `express_logistics` | 鉄板10, 歯車6, 銅線4 | `600/分` (`6t`) / 3 kW | 3 kW | 最大スパン **`8`**、トンネル容量 `8`、同種ペア独立交差 |
| `recycler` | `standard` | 1×1 | `recycler` | 鉄板8, 歯車4, 銅板4 | `120/分` (`30t`) / 25 kW | 6 kW | `1 スラグ → 1 珪砂` |
| `recycler` | `refining_separator` | 1×1 | `precision_engineering` (+`recycler`) | 鉄板10, 歯車6, 銅板8, 銅線8 | `60/分` (`60t`) / 35 kW | 8 kW | `1 スラグ → 1 珪砂` ＋ **4 スラグ毎に鉄板/銅板を交互に 1 個 `stockpile` 抽出** |
| `sensor` | `standard` | 1×1 | `sensor` | 鉄板4, 銅線6 | 3×3 保護 / 5 kW | 5 kW | 熱速度 50% 軽減＋**55% クランプ保護** |
| `sensor` | `wide_radar` | 1×1 | `wide_telemetry` (+`sensor`) | 鋼板4, ウェハ4, 銅線10 | 5×5 監視 / 18 kW | 18 kW | 熱速度 -20%（クランプなし）・5×5 稼働率カバレッジ・`repair_all` 全域化シナジー |
| `coal_generator` | `standard` | 1×1 | *(初期)* | 鉄板10, 歯車4, 銅板4 | **+150 kW** (15炭/分) | 0 kW | `COAL_FUEL_TICKS = 240`、負荷連動燃焼 |
| `coal_generator` | `steam_turbine` | **2×2** | `heavy_industry` | 鉄板34, 歯車18, 銅板20 | **水辺 +720 kW / 内陸 +480 kW** | 0 kW | 外周 12 マスの水隣接判定、60炭/分（4×燃焼） |
| `coal_generator` | `solar_array` | 1×1 | `precision_engineering` | 鉄板6, 銅板6, 銅線10 | **+45 kW** (無燃料) | 0 kW | メリットオーダー最優先給電、石炭入力拒否 |
| `hub` | `standard` | 2×2 | *(配置不可)* | — (初期配置) | **+100 kW** (無燃料) | 0 kW | 解体不可、`slag` 搬入拒否、**5 段階進化（0..4）** |

- **備蓄経済（`stockpile`）＆初期備蓄**: `INITIAL_STOCKPILE = { iron_plate: 80, copper_plate: 30, iron_gear: 16, copper_wire: 16 }`。ハブ納品分（`slag` 除く）が `delivered` と `stockpile` に加算される。正常施設の解体時は 100% 返却、故障施設は修理費（各資材 25%、最低 1）、高負荷施設（`loadRatio >= 0.50`）は負荷率比例の熱維持費を返却から控除（`getDismantleDeduction`）。
- **グローバル電力網（`src/sim/power.ts`）**: メリットオーダー給電により、無燃料電源（ハブ `+100 kW` + `solar_array` `+45 kW`）を優先充当し、残余負荷 `fuelDemandKw = max(0, demandKw - fuelFreeSupplyKw)` に対して石炭火力・蒸気タービンが `burnRate = max(0.2, min(1, fuelDemandKw / fuelSupplyKw))` で燃焼する。

### 3.5 統合工場テックツリー（12 ノード / 計 2,890 RP）＆ ハブ 5 段階進化

| Tech ID | 日本語名 | RP コスト | 前提技術 | 納品ゲート | 解放内容 |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `filter_splitter` | フィルター分配機 | 80 | — | — | `filter_splitter` |
| `underground_belt` | 交差ブリッジ | 80 | — | — | `underground_belt` |
| `sensor` | 流量・異常センサー | 100 | — | — | `sensor` |
| `recycler` | 不純物処理炉 | 140 | `filter_splitter` | — | `recycler` |
| `high_efficiency` | 高効率製錬 | 200 | `filter_splitter`, `recycler` | — | `iron_plate_high`, `copper_plate_high` |
| `advanced_smelting` | 高度精錬技術 | 240 | `filter_splitter` | `iron_gear >= 20` | `steel_plate`, `silicon_wafer` |
| `heavy_industry` | 重工業機械化 | 180 | `sensor` | `iron_gear >= 15` | `strip_excavator`, `arc_smelter`, `press_assembler`, `steam_turbine` |
| `precision_engineering` | 精密省エネ工学 | 180 | `filter_splitter` | `copper_wire >= 24` | `deep_bore`, `recuperative_kiln`, `cleanroom_fab`, `solar_array`, `refining_separator` |
| `express_logistics` | 高速物流ネットワーク | 160 | `underground_belt` | — | `express_belt`, `buffer_belt`, `long_bridge` |
| `wide_telemetry` | 広域テレメトリ | 170 | `sensor`, `advanced_smelting` | — | `wide_radar` & WebMCP `repair_all` 全域化シナジー |
| `electronics` | 電子工業 | 460 | `advanced_smelting` | `steel_plate >= 10`, `silicon_wafer >= 10` | `circuit_board`, `microchip` |
| `automation` | 自動化研究 | 900 | `electronics` | `microchip >= 10` | `automation_module` |

- **エンドレス効率研究（`automation` 解放後）**: `endless_mining`・`endless_crafting`（コスト `300 * (level + 1)` RP、+10%/Lv）。
- **5 段階ハブ進化（`getHubEvolutionStage`）**: `unlockedTechs.length + unlockedToolNodes.length` の累計解放数 **`0 / 3 / 6 / 10 / 15`** に応じて **Stage 0〜4** へ外観が段階進化する。
- **チュートリアル Phase 1〜4（計 640 RP）・動的クエスト（最大 3 件、36,000t、最大 2.65×）・ランク**: **Bronze (15+ SPM) / Silver (30+ SPM) / Gold (60+ SPM)**。

### 3.6 段階的信頼性工学＆600 ティック稼働率テレメトリ

- **熱負荷・センサー優先順位（`src/sim/reliability.ts`）**:
  - `OVERLOAD_THRESHOLD = 7200`（120s）、警告 `0.60`、センサー警報 `0.65`、通常センサー上限 `0.55`（`3,960`）、確率故障開始 `0.80`（60t 毎抽選）。
  - `standard` センサー（3×3）は発熱 50% 軽減＋**55% クランプ保護**、`wide_radar`（5×5）は発熱 **-20%**（クランプなし）。両者の保護圏が重複した場合は `standard` の 55% クランプが優先される。
  - `recuperative_kiln` / `cleanroom_fab` は `selfCoolingClampRatio = 0.50` によりセンサーなしでも 50%（`3,600`）で熱平衡し故障しない。
- **600 ティック移動窓稼働率（`src/sim/utilization.ts`）**:
  - 対象：機械・発電・物流（`sensor` と `hub` は対象外）。各施設に 40 個の 30bit 整数ワード（600 ティック分の 2bit 状態：`0=中立/故障`, `1=稼働`, `2=原料不足(starved)`, `3=出力詰まり(blocked)`）を保持。
  - `BuildingUtilization`：`windowTicks`（最大 `600`）、`utilizationPct`、`starvedPct`、`blockedPct`、`theoreticalPerMin`、`actualPerMin` を算出し、インスペクタおよび WebMCP（`tool_telemetry` 以降）へ提供する。

### 3.7 決定論的セーブ／ロード（`SAVE_FORMAT_VERSION = 2`）

- **`src/sim/save.ts`**: `SAVE_FORMAT_VERSION = 2`。V1 セーブデータも自動受理し、`migrateV1ToV2` により既存の決定論的状態を維持したまま `agentPolicy`・`variantId`・`utilizationHistory` を補完移行する。
- `deserializeWorld` は `agentPolicy`（`unlockedToolNodes`, `ap`, `maxAp`, `apRegenPerMinute`, `lastApTick`）、`variantId`、`outputSplit`、`depositConsumeAcc`、`rebateAcc`、`recycleExtractCounter`、`utilizationHistory`、および `2×2` 双方向リンクを厳格検証する。
- **`src/main.ts`**: `localStorage` キー `agentcraft_autosave_v1`（5 秒毎・`beforeunload`/`pagehide`）、`agentcraft_best_spm_v1`、手動セーブ／JSON 入出力に対応。

---

## 4. SC2K 風 2:1 アイソメトリック・グラフィック＆UI 仕様

### 4.1 2:1 ダイヤ投影・深度バンド（`src/game/iso.ts`）
- **規格サイズ**: 床ダイヤ `64×32`（隆起岩/護岸 `64×48`）、1×1 施設 `64×64`、2×2 施設・ハブ `128×128`、アイテム `16×16`、マップ `4096×2240`。
- **深度バンド**: ジオラマ(`0`) → 地形/縁(`100+tx+ty/+0.5`) → 鉱床(`300+tx+ty`) → 物流/影/アイテム/1×1施設/パーティクル(`500+(tx+ty)*10+sub`) → オーバーレイ(`2000`) → ゴースト(`2100`) → ステータス(`2500`) → AI ハイライト(`2800`)。
- **2×2 深度ヘルパー**: `getMultiTileBuildingDepth(ox, oy, width, height)`（`2×2` は `500 + (ox + oy + 1.5) * 10 + 5`、`getHubDepth` は後方互換ラッパーとして委譲）。

### 4.2 プロシージャル素材（全 897 種）・VFX・UI
- **テクスチャ総数 `897` 種（`src/game/textures.ts`）**: 地形 `12`（草5・岩4・水3）・護岸/段差縁 `30`・鉱床 `16`・施設 **`824`**（標準 `304` + Wave 1 `408` + Wave 2/ハブ進化 `112`；うち **`128×128` は `144` 種**）・物質 `14`・楕円影 `item_shadow` `1`。
- **アニメーション＆ホットパス最適化**:
  - ベルト全 3 種・分配機 2 種・全 Wave 1/2 生産/サポートバリアントが **4 フレーム** アニメーション対応。`visualAnimPhase` が有効 `powerRatio` に比例して滑らかに進行し、多速度ベルト（`6t / 10t / 15t`）補間は 4× 倍速時でも 5t クランプにより逆戻りなし。
  - 共有 `Graphics` レイヤーによる **2px レシピ炉心グロー**（鉄=橙 `#E86F1A`、銅=青緑 `#34B89A`、鋼=白橙 `#FFE8B3`、ウェハ=淡シアン `#9EE6EB`、追加テクスチャ 0）、高負荷(`>=0.60`)黒煙＋赤熱ティント、故障時スパーク、水面タイル 3 種の 450ms 位相差リップル循環、**グレード別ハブ納品スパークル**（基本=白/青、電子部品=シアン `#7FD4FF`、最終品=ゴールド `#FFD166`＋リング）を搭載。
  - `depositCoords[]` キャッシュ、`setTexture` 差分更新、`item_shadow` Sprite プール、`crossedInterval` による倍速対応エフェクトを備える。
- **UI 構成**（詳細なトークン・用語統一・実装情報遮断・パネル設計規約は [`docs/ui-design-guidelines.md`](./ui-design-guidelines.md) を単一信頼源とする）:
  - **下部 10 スロットパレット（`1`〜`0`）＋バリアントサブトレイ**: バリアントが複数ある施設選択時に `.palette-variant-chips` に `32×32` アイコン付きチップと `outputSplit`（`均等` / `右口スラグ`）チップを表示。
  - **インスペクタ**: `2×2` フットプリント表示、`600t` 稼働率（`稼働率 / 不足 / 詰まり / 理論・実績毎分`）、`steam_turbine` 水辺/内陸判定、X-Ray（`V`、フラット系バリアントは透過対象外・背の高い施設は半透明 `0.42`）に対応。
  - **5 解像度完全対応**: `375×667`, `390×844`, `768×1024`, `1280×720`, `1920×1080` で重なり/クリップゼロ・44×44px タッチターゲットを保証。

---

## 5. WebMCP 公開ツール・手動専売 AI ツール拡張仕様

起動時に `document.modelContext ?? navigator.modelContext` を検出し、**最大 13 ツール（Read 5 + Mutate 8）** を `AbortController` (`{ signal }`) ＋ `unregisterTool` フォールバックで動的登録する。

### 5.1 初期公開（7 ツール）と手動専売拡張ツリー（3 ブランチ / 8 ノード・計 1,135 RP）

- **初期公開 7 ツール**: `get_factory_summary` (`0 AP`), `inspect_region` (`1 AP`, 最大 `7×7`, 鉱床残量/内部バッファ非開示), `list_recipes` (`0 AP`, `onlyUnlocked: true` 強制・レート非開示), `place_building` (機械 `2 AP`/ベルト `1 AP`, `replace: false`, オプション不可), `remove_area` (`1 AP`, `1×1` のみ), `set_recipe` (`1 AP`, `recipeId` のみ), `unlock_tech` (`1 AP`, 常時利用可・工場テック専用)。
- **AP 回復**: 初期 `maxAp = 12`・`20 AP/分`（`180t/AP`） → `tool_belt_line` (`20` / `35/分`) → `tool_batch_small` (`36` / `60/分`) → `tool_batch_atomic` (`64` / `100/分` = `36t/AP`)。

| ブランチ | Node ID | RP | 資材コスト | 前提 | 解放・拡張内容 |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **偵察・計測** | `tool_survey` | 60 | 鉄板20, 銅板10 | — | `find_resources` (`2 AP`, 上限12件) 解放、`inspect_region` `11×11` ＆鉱床残量開示 |
| **偵察・計測** | `tool_telemetry` | 120 | 歯車12, 銅線18 | `tool_survey` | `get_metrics` (`1 AP`, ハブ半径8＋センサー圏) 解放、バッファ/負荷/600t稼働率/レシピレート開示 |
| **偵察・計測** | `tool_wide_scan` | 220 | 鋼板12, 基板8 | `tool_telemetry` | `find_resources` クラスタ/無制限 (`1 AP`)、`inspect_region` `24×24` (`0 AP`)、`get_metrics` 全域/任意窓 `60..36000` (`0 AP`) |
| **施工・展開** | `tool_belt_line` | 70 | 鉄板24, 歯車8 | — | `place_belt_line` (長12) 解放、`place_building(replace: true)`・一律 `1 AP`、`remove_area` `3×3`、AP `20 / 35/分` |
| **施工・展開** | `tool_batch_small` | 150 | 鉄板35, 歯車16, 銅線16 | `tool_belt_line` | `batch_actions` (最大8件, `atomic: false`) 解放、`place_belt_line` 長24 (`2 AP`)、`remove_area` `8×8`、AP `36 / 60/分` |
| **施工・展開** | `tool_batch_atomic` | 300 | 鋼板20, 基板12 | `tool_batch_small` | `batch_actions` 最大32件・`atomic: true`・**AP 20% 割引**、`place_belt_line` 無制限 (`1 AP`)、`remove_area` `16×16`、AP `64 / 100/分` |
| **精密運用** | `tool_ops_control` | 55 | 鉄板16, 銅線12 | — | `rotate_building` (`1 AP`) 解放、`filterMaterial` / `undergroundMode` / `outputSplit` / `set_recipe({ repair: true })` 解放 |
| **精密運用** | `tool_auto_repair` | 160 | 歯車16, 銅線20, 鋼板8 | `tool_ops_control` | `repair_all` (`2 AP`, センサー圏最大4棟 / `wide_radar`+`wide_telemetry` 時全域) 解放、回転・設定専用 `set_recipe` が毎ティック 10 回まで `0 AP` |

### 5.2 4 段階検証パイプライン（`src/webmcp/bridge.ts`）
1. **Stage 1 — 構文・型・列挙検証（0 AP）**: 不正入力は `INVALID_INPUT` / `INVALID_TECH` / `HUB_PROTECTED`。
2. **Stage 2 — ツール/オプション/バリアント解放検証（0 AP）**: 未解放ツール・オプション・上限超過は `TOOL_LOCKED`、未解放バリアントは `VARIANT_LOCKED`。
3. **Stage 3 — AP 残高確認（0 AP）**: `syncAgentAp` 後、不足時は `INSUFFICIENT_AP`（`apRequired`, `apAvailable`, `nextApInTicks`, `hint`）を返却。
4. **Stage 4 — 実行・スコープフィルタ・AP 精算**: タイル依存の配置失敗や `atomic: true` 失敗時は `1 AP` 探索/計画手数料、`atomic: false` 部分成功時は成功分の AP＋手数料を精算。

---

## 6. GitHub Pages 公開要件

- `vite.config.ts` で `base: '/factory-game/'` を設定。
- `.github/workflows/deploy-pages.yml` により、`main` ブランチへのプッシュ時に `npm ci` → `npm run verify` → `actions/upload-pages-artifact` → `actions/deploy-pages` を自動実行して GitHub Pages へ公開する。
