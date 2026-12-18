# Agentcraft (Factory Game)

**Agentcraft** は、クラシックなシムシティ 2000（SC2K）風の **2:1 アイソメトリック・ピクセルアート** で描かれたブラウザ動作・完全タイルグリッド型の工場自動化シミュレーションゲームです。プレイヤーによる手動構築と、**WebMCP（`document.modelContext`）** を通じた AI エージェントによる自律構築・最適化が協働します。

- **公開 URL（GitHub Pages）**: https://likr-sandbox.github.io/factory-game/
- **設計仕様**: [docs/design.md](./docs/design.md)

## 主な特徴

- **SC2K 風 2:1 アイソメトリック × プロシージャル生成ピクセルアート（全 897 テクスチャ）**: 外部画像を使わず、315° 左上光源の 3 面陰影・掘込水面（450ms リップル循環＋護岸壁）・隆起岩盤・外周カット断面ジオラマ・4 フレーム＆自動カーブベルト・`128×128` 2×2 重工業施設（144 テクスチャ）・2px 炉心グロー・グレード別納品スパークル・5 段階進化ハブ・X-Ray 半透明表示・45° ダイヤミニマップ・Web Audio 効果音をすべてプログラム生成。
- **10 カテゴリ / 23 配置可能バリアント × 整数バランス生産チェーン**: 3 層 14 クラスタの有限鉱脈から採掘し、標準 1×1 施設・`2×2` 重工業（露天掘削機・アーク電気炉・重圧プレス・蒸気タービン、6 入力 / 2 出力 `balanced`・`slag_right`）・精密省エネ系（深層ボーリング `0.70×`・蓄熱炉・クリーンルーム `15%` 還元・太陽光・精製分離炉）・高速/大容量物流（`600/分` 高速ベルト・容量 `6` バッファベルト・`8` マス長距離ブリッジ）・5×5 広域レーダーを組み合わせて自動化モジュールまで生産。
- **統合 12 ノード / 2,890 RP テックツリー ＋ 600 ティック稼働率テレメトリ**: 全 48 テストファイル / 1,390+ テストで検証された決定論的シミュレーション。インスペクタや WebMCP で直近 600 ティックの `稼働率 / 原料不足 / 詰まり` および理論・実績毎分レートを可視化。
- **完全対称工場操作 ＋ 手動専売 AI ツール拡張（AP 時間スロットル）**: 工場の建設・解体・修理・回転・全 64×64 マップ・工場テック研究（`unlock_tech`）はプレイヤーと WebMCP で完全対称。**3 ブランチ / 8 ノード（計 1,135 RP）の AI ツール拡張のみ** HUD「研究」内「AI ツール拡張（手動）」タブからプレイヤーが手動解放し、AI は消費電力 0 kW のまま AP 時間回復で動作します。
- **Save Format V2 & オートセーブ / 5 解像度対応**: `SAVE_FORMAT_VERSION = 2`（V1 セーブの決定論的自動マイグレーション対応）、5 秒毎の `localStorage` オートセーブ、JSON 入出力、シード別ベスト SPM 記録、375×667〜1920×1080 のレスポンシブ表示・ピンチズーム対応。

## 操作方法

### 基本操作（HUD バー）

- **速度変更**: `一時停止` / `1x` / `2x` / `4x` ボタンでシミュレーション速度を制御
- **研究（テックツリー & AI ツール拡張）**: 上部「研究」ボタンから 2 タブにアクセス可能
  - **「工場テック」タブ（12 種・計 2,890 RP ＋ エンドレス研究、プレイヤー/WebMCP 共通）**:
    - Tier 1: `フィルター分配機` (80 RP) / `交差ブリッジ` (80 RP) / `流量・異常センサー` (100 RP)
    - Tier 2: `不純物処理炉` (140 RP) / `高効率製錬` (200 RP) / `高度精錬技術` (240 RP, 納品: 鉄歯車 20)
    - 専門ブランチ: `重工業機械化` (180 RP, 納品: 鉄歯車 15) / `精密省エネ工学` (180 RP, 納品: 銅線 24) / `高速物流ネットワーク` (160 RP) / `広域テレメトリ` (170 RP)
    - Tier 3: `電子工業` (460 RP, 納品: 鋼板 10 & ウェハ 10) / `自動化研究` (900 RP, 納品: チップ 10)
    - **エンドレス効率研究**（`自動化研究` 解放後）: `採掘効率強化`・`加工速度強化`（各レベル `300 × (Lv + 1)` RP で +10%/Lv）
  - **「AI ツール拡張（手動）」タブ（3 ブランチ / 8 ノード・計 1,135 RP、プレイヤー手動専売）**:
    - 偵察・計測: `広域資源偵察` (60 RP) → `稼働テレメトリ` (120 RP) → `全域スキャン` (220 RP)
    - 施工・展開: `ライン施工・置換` (70 RP) → `小規模バッチ施工` (150 RP) → `アトミック一括施工` (300 RP)
    - 精密運用: `精密設備制御` (55 RP) → `自動保全・一括修理` (160 RP)
- **シードリセット / セーブ / 一括修理 / X-Ray / 音声 / 情報**: シード再生成、手動セーブ・JSON 書き出し/読み込み（Save V2 / V1 自動移行）・シード別最高 SPM、故障時の「一括修理 (N)」、`X-Ray [V]`、音声ミュート切替、モバイル用「情報」ドロワー

### 建築・操作（パレットバー）

- **下部 10 スロット（ホットキー `1`〜`9`, `0`）＆ バリアントサブトレイ**:
  1. `採掘ドリル` (`1`: 標準 / 露天掘削機 2×2 / 深層ボーリング) / 2. `コンベアベルト` (`2`: 標準 360/分 / 高速 600/分 / バッファ 240/分・容量6) / 3. `分配機` (`3`) / 4. `フィルター分配機` (`4`) / 5. `交差ブリッジ` (`5`: 標準 4マス / 長距離 8マス) / 6. `溶鉱炉` (`6`: 標準 / アーク電気炉 2×2 / 蓄熱省エネ炉) / 7. `組立機` (`7`: 標準 / 重圧プレス 2×2 / クリーンルーム) / 8. `不純物処理炉` (`8`: 標準 / 精製分離炉) / 9. `センサー` (`9`: 3×3 / 広域レーダー 5×5) / 10. `石炭火力発電所` (`0`: 標準 +150kW / 蒸気タービン 2×2 水辺+720kW・内陸+480kW / 太陽光 +45kW)
- **事前設定バー**: バリアント切替チップ、溶鉱炉/組立機のレシピ選択、2×2 加工機の出力ポート分配（`均等` / `右口スラグ`）、フィルター選別物質、交差ブリッジの `自動 / 入口 (in) / 出口 (out)` を配置前に選択可能
- **基本操作**: `R`（回転）、`X`（単体/矩形ドラッグ解体）、`I`（調査モード：600t 稼働率・水辺判定・鉱脈・熱負荷表示）、`Tab`（L 字コーナー反転）、`Q`（バリアント含めスポイト複製）、`V`（X-Ray）、`WASD`/矢印/右ドラッグ/ピンチズーム（`0.35〜2.5`）、`H`（ハブ中央）、`Esc`（キャンセル）

## WebMCP ツール群（全 13 ツール）

WebMCP 対応ブラウザ環境（`document.modelContext` / `navigator.modelContext`）では、初期状態で **7 ツール** を登録し、プレイヤーが HUD「AI ツール拡張（手動）」タブでノードを解放するたびに `AbortController` / `unregisterTool` を用いてスキーマ・上限・公開ツール（最大 **13 ツール**: Read 5 + Mutate 8）を動的に再登録します。AI 電力は 0 kW、AP 時間スロットル（不足時は `INSUFFICIENT_AP` と回復ティック数を返却）で制御されます。

- **読み取りツール（5 種）**: `get_factory_summary`（`agentCapabilities` 含む）, `inspect_region`（`7×7` → `11×11` → `24×24`）, `find_resources`（`tool_survey` 以降）, `list_recipes`, `get_metrics`（`tool_telemetry` 以降）
- **変更ツール（8 種）**: `place_building`（`variantId`, `outputSplit`, `replace` 対応）, `place_belt_line`（`tool_belt_line` 以降、`direction`, `variantId` 対応）, `remove_area`（`1×1` → `3×3` → `8×8` → `16×16`）, `set_recipe`（レシピ/`filterMaterial`/`undergroundMode`/`outputSplit`/`repair`）, `rotate_building`（`tool_ops_control` 以降）, `repair_all`（`tool_auto_repair` 以降、センサー圏最大 4 棟 / `wide_radar`+`wide_telemetry` 時全域）, `batch_actions`（`tool_batch_small` 以降最大 8 件、`tool_batch_atomic` で最大 32 件・`atomic: true`・AP 20% 割引）, `unlock_tech`（常時公開、工場テック 12 種＋エンドレス研究用）

非対応環境でも手動プレイ・シミュレーション・セーブ/ロードはそのまま動作します。

### AI エージェントとの協働プレイ方法

1. **ブラウザ内蔵エージェント（Gemini in Chrome 等・正規ルート）**
   - GitHub Pages 公開版には **Chrome WebMCP Origin Trial トークン**（Chrome 149+ 対象）を組み込み済みのため、通常の Chrome で開くだけで `chrome://flags` 設定なしに WebMCP ツール公開が有効になります（対応環境・プランでそのまま指示可能）。
2. **外部 AI エージェント × 公式 [`chrome-devtools-mcp`](https://github.com/ChromeDevTools/chrome-devtools-mcp)（開発者・MCP クライアント向け）**
   - Claude Code / Gemini CLI / Cursor などの MCP クライアント設定に `--categoryExperimentalWebmcp` を追加すると、WebMCP ツール（`list_webmcp_tools` / `execute_webmcp_tool`）経由で工場操作を自律実行できます。
   ```json
   {
     "mcpServers": {
       "chrome-devtools": {
         "command": "npx",
         "args": ["chrome-devtools-mcp@latest", "--categoryExperimentalWebmcp"]
       }
     }
   }
   ```
3. **検証用ブラウザ拡張（お試し・代替ルート）**
   - Chrome Web Store の **[Model Context Tool Inspector](https://chromewebstore.google.com/detail/model-context-tool-inspec/gbpdfapgefenggkahomfgkhfehlcenpd)** や GoogleChromeLabs の **[Example Agentic Chrome Extension](https://github.com/GoogleChromeLabs/webmcp-extension/)** でも対話実行できます（ローカル開発サーバー等で試す場合は `chrome://flags/#enable-webmcp-testing` を有効化してください）。

**最初にエージェントへ渡すプロンプト例**:
> まず `get_factory_summary` と `list_recipes` で現在の工場と解放済みレシピを確認し、ハブ周辺の鉄鉱脈から鉄板の自動生産・納品ラインを構築してください。

## 開発・ビルド・検証コマンド

```sh
# 依存関係のインストール
npm install

# 開発サーバー起動（ホットリロード）
npm run dev

# 型チェック・テスト・ビルド実行
npm run verify   # tsc --noEmit && vitest run && vite build

# 単体テスト実行
npm test         # vitest run

# ビルドのみ
npm run build    # vite build
```

### ビルド出力

- ビルド出力先: `dist/` ディレクトリ
- GitHub Pages デプロイ用ベースパス: `/factory-game/`（`vite.config.ts` にて設定済み）

### ブラウザ要件

- WebMCP 機能利用時:
  - GitHub Pages 公開版: Chrome 149+（Chrome WebMCP Origin Trial トークン組み込み済みのため `chrome://flags` 設定不要）
  - ローカル開発時（`localhost` 等）: Chrome 146+ で `chrome://flags/#enable-webmcp-testing` を有効化
- 基本プレイ: ES Modules 対応のモダンブラウザ（PC / タブレット / モバイル対応）
