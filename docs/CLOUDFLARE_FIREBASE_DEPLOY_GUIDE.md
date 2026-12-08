# Cloudflare Workers ＋ Firebase Cloud Firestore デプロイ手順書（無料枠対応）

本アプリを **ホスティング＝Cloudflare Workers（無料プラン対応：gzip 1.43 MiB / 上限 3 MiB）**、**データ保存＝Firebase Cloud Firestore（無料 Spark プラン対応）** の構成でデプロイする手順です。

---

## 1. 事前準備：Firebase Cloud Firestore の作成（約3分・無料）

1. [Firebase Console](https://console.firebase.google.com/) を開き、プロジェクトを作成（**Spark 無料プランのままでOK**）。
2. 左メニュー **「構築」→「Firestore Database」→「データベースを作成」** をクリック。
   - ロケーション：**`asia-northeast1`（東京）**
   - セキュリティルール：**「本番環境モードで開始」**（ブラウザからの直接読み書きを禁止し、サーバー側認証のみ許可）
3. 左上の歯車アイコン **「プロジェクトの設定」→「サービスアカウント」** タブを開く。
4. **「新しい秘密鍵の生成」** ボタンを押し、ダウンロードされた JSON ファイルを開く（中身を後ほど Cloudflare の秘密変数に貼り付けます）。

---

## 2. Cloudflare Workers での GitHub 連携＆デプロイ（約3分・無料）

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) にログインし、左メニュー **「Compute (Workers)」→「Workers & Pages」** を開く。
2. **「Create（作成）」** → **「Continue with GitHub」**（または **Workers → Connect a Git repository**）をクリック。
3. GitHub リポジトリ **`shun05110511-cmyk/shift`**（ブランチ：**`main`**）を選択。
4. ビルド設定を以下にする：
   - **Build command（ビルドコマンド）**: `npm run cf:build`
   - **Deploy command（デプロイコマンド）**: `npx wrangler deploy`
   - **Root directory**: `/`（空のまま）
5. **Variables and Secrets（環境変数・シークレット）** に以下を設定する（**必ず Secret / 暗号化で保存**）：

   | 変数名 | 値 |
   | --- | --- |
   | `FIREBASE_SERVICE_ACCOUNT_JSON` | 手順1でダウンロードした Firebase サービスアカウント JSON の中身をそのまま貼り付け（改行あり／なし・Base64 のいずれでも自動認識） |
   | `SESSION_SECRET` | 32文字以上のランダムな英数字（例：パスワード生成ツールで作成） |

   - ※`COOKIE_SECURE=true` は [wrangler.jsonc](../wrangler.jsonc) に設定済みです。
   - ※JSON の貼り付けで改行エラーが出る場合は、代わりに以下の3つを個別設定することもできます：
     - `FIREBASE_PROJECT_ID`（JSON 内の `project_id`）
     - `FIREBASE_CLIENT_EMAIL`（JSON 内の `client_email`）
     - `FIREBASE_PRIVATE_KEY`（JSON 内の `private_key`）

6. **「Save and Deploy」** をクリック。ビルド完了後（2〜4分）に `https://shift-manager.<アカウント名>.workers.dev` の URL が発行されます。

---

## 3. 公開後の確認手順

1. 発行された `workers.dev` URL をブラウザで開く。
2. 初期管理者アカウント（`admin@example.local` / `Admin1234!`）でログインする。
3. ダッシュボード右上のバッジが **`DB: Firebase Firestore (29コレクション)`** になっていることを確認。
4. Firebase Console の **Firestore Database** 画面を開くと、全29コレクション（`staff`, `attendance_types`, `availability_requests`, `events`, `schedule_versions`, `daily_assignments`, `audit_logs` 等）が自動作成されていることを確認できます。

---

## 4. 補足：ローカル環境での開発・動作確認

- ローカル PC では `npm run dev` を実行するだけで起動します（Firebase 認証情報未設定時は自動で `./data/firestore-local.json` に保存されます）。
- ローカル PC から本番 Firestore へ直接繋いで確認したい場合は `.env.local` に `FIREBASE_SERVICE_ACCOUNT_JSON` を設定してください（`.env.local` は `.gitignore` 済み）。
- 本番運用開始前には、サンプルアカウントを実運用アカウントへ切り替えてご利用ください。
