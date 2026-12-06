# 月間シフト自動作成・管理アプリ 画面構成・UI設計書

- 文書ID: `UI_SCREEN_MAP`
- バージョン: `1.0.0`
- 作成日: 2026-12-06

---

## 1. 画面一覧（全16主要画面＋3補助画面）

仕様書第16章の16画面をすべて独立したルートとして配置し，認証・権限管理・スタッフ向け公開シフト閲覧画面を加えて計19画面を構成する。

| No. | 画面名 | URLパス | 主対象ロール | 優先デバイス | 実装フェーズ |
| :-: | --- | --- | --- | --- | :---: |
| 0 | ログイン | `/login` | 全ロール | PC / スマホ | Phase 1 |
| 1 | ダッシュボード | `/` | 管理者・担当者・スタッフ | PC / スマホ | Phase 1（拡張継続） |
| 2 | スタッフ管理 | `/staff` | 管理者・担当者 | PC | Phase 1（閲覧/基礎）→ Phase 2（完全CRUD） |
| 3 | 勤務区分設定 | `/settings/attendance-types` | 管理者・担当者 | PC | Phase 2 |
| 4 | 勤務時間テンプレート設定 | `/settings/templates` | 管理者・担当者 | PC | Phase 2 |
| 5 | 共通ルール設定 | `/settings/common-rules` | 管理者・担当者 | PC | Phase 2 |
| 6 | 曜日・時間帯別ルール設定 | `/settings/day-time-rules` | 管理者・担当者 | PC | Phase 2 |
| 7 | スタッフ個別ルール設定 | `/settings/staff-rules` | 管理者・担当者 | PC | Phase 2 |
| 8 | 希望受付管理 | `/requests/windows` | 管理者・担当者 | PC | Phase 3 |
| 9 | スタッフ用希望申請画面 | `/my-requests` | スタッフ（全ロール） | **スマホ優先** | Phase 3 |
| 10 | 希望承認画面 | `/requests/approvals` | 管理者・担当者 | PC | Phase 3 |
| 11 | 講座・特別予定管理 | `/events` | 管理者・担当者 | PC | Phase 4 |
| 12 | シフト自動作成画面 | `/schedules/generate` | 管理者・担当者 | PC | Phase 6 |
| 13 | 月間シフト編集画面 | `/schedules/editor` | 管理者・担当者 | PC | Phase 5 |
| 14 | 日別配置人数確認画面 | `/schedules/staffing-check` | 管理者・担当者 | PC | Phase 5 |
| 15 | シフト確定・履歴画面 | `/schedules/history` | 管理者・担当者 | PC | Phase 5 |
| 16 | Excel出力画面 | `/schedules/export` | 管理者・担当者 | PC | Phase 7 |
| A1 | 権限・アカウント管理 | `/admin/roles` | 管理者 | PC | Phase 1 |
| A2 | 自分の公開シフト確認 | `/my-shift` | スタッフ（全ロール） | **スマホ優先** | Phase 5 |

---

## 2. 画面遷移・ナビゲーション構造

```mermaid
flowchart LR
    LOGIN["/login ログイン"] --> DASH["/ ダッシュボード"]
    DASH --> G1["スタッフ・マスタ管理"]
    DASH --> G2["ルール設定"]
    DASH --> G3["希望管理・特別予定"]
    DASH --> G4["シフト作成・運用"]
    DASH --> G5["スタッフ本人機能"]
    DASH --> G6["システム管理"]

    G1 --> S2["/staff スタッフ管理"]
    G1 --> S3["/settings/attendance-types 勤務区分"]
    G1 --> S4["/settings/templates 勤務時間テンプレート"]

    G2 --> S5["/settings/common-rules 共通ルール"]
    G2 --> S6["/settings/day-time-rules 曜日・時間帯・例外日"]
    G2 --> S7["/settings/staff-rules スタッフ個別ルール"]

    G3 --> S8["/requests/windows 希望受付管理"]
    G3 --> S10["/requests/approvals 希望承認"]
    G3 --> S11["/events 講座・特別予定"]

    G4 --> S12["/schedules/generate 自動作成"]
    G4 --> S13["/schedules/editor 月間シフト編集"]
    G4 --> S14["/schedules/staffing-check 日別配置確認"]
    G4 --> S15["/schedules/history 確定・履歴"]
    G4 --> S16["/schedules/export Excel出力"]

    G5 --> S9["/my-requests 希望申請(スマホ)"]
    G5 --> A2["/my-shift 自分のシフト(スマホ)"]

    G6 --> A1["/admin/roles 権限・アカウント管理"]
```

---

## 3. レイアウト・デザインガイドライン

### 3-1. PC（管理者・シフト担当者）レイアウト
- **左固定サイドバー（260px）**: 機能カテゴリ別にグループ化された16画面ナビゲーション。現在のロール権限に応じて許可されたメニューのみ表示（未権限URLへの直接アクセスもサーバー側で拒否）。
- **上部ヘッダーバー**: 拠点名表示，対象年月セレクタ，ログインユーザー名・ロールバッジ，ログアウトボタン。
- **テーブル・グリッド操作性**:
  - 月間シフト表（`/schedules/editor`）では，左端（日付・曜日）と上端（スタッフ名）および右端（AM/中行/PM/合計/不足人数）を `position: sticky` で固定し，スタッフ数増加時は中央エリアのみ横スクロールさせる。
  - 土曜（青系）・日曜／祝日（赤系）の行ハイライト，不足人数・ルール違反の赤バッジ強調表示。
  - 未保存変更インジケータおよび同時編集競合時のリロード／比較案内バナー。

### 3-2. スマートフォン（スタッフ本人）レイアウト
- 画面幅 `768px` 未満ではサイドバーをドロワー化し，下部タブバー（「ホーム」「希望申請」「マイシフト」）で片手操作可能にする。
- 希望申請画面（`/my-requests`）は月間カレンダー形式とし，日付タップで下部シートから希望区分（10種）・時間帯・任意備考を選択，下書き保存・一括提出・承認状況確認が完結する設計とする。

### 3-3. アクセシビリティ・視認性
- 日本語フォント: `Noto Sans JP` / `Hiragino Kaku Gothic ProN` / `Yu Gothic UI` / `Meiryo` 優先の読みやすいサンセリフ系。
- 色だけでなく記号・ラベル・アイコンを併用し，人数不足や違反状態を視覚的に誤認しない配色とする。
- 設定画面では「保存済み」「未保存」「適用開始日」「バージョン番号」を常に明示する。
