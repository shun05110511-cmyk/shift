# Firebase デプロイ手順書（Cloud Firestore ＋ Firebase App Hosting）

本アプリを **データベース（Cloud Firestore）** と **ホスティング（Firebase App Hosting）** の両方を Firebase に統一して公開する手順です。

---

## 1. 仕組み（データの保存構造）

- アプリを起動すると、全29テーブル（`organizations`, `worksites`, `staff`, `attendance_types`, `availability_requests`, `events`, `schedule_versions`, `daily_assignments`, `assignment_segments`, `audit_logs` 等）が **Cloud Firestore の実コレクション** として自動作成・保存されます。
- 初回起動時に初期データ（架空サンプル・勤務区分14種・3ロール等）が自動で 1 回だけ投入されます。
- 複数インスタンス稼働時でも `_shift_sync/meta` のリビジョン同期により、同時編集の競合検知（HTTP 409）や最新データの整合性が保たれます。
- ブラウザから Firestore への直接読み書きは [firestore.rules](../firestore.rules) で全面禁止しており、すべての操作が Next.js サーバー側の認証・権限チェック（RBAC）を経由します。

---

## 2. Firebase Console での準備（初回のみ・約5分）

### Step 1. Firebase プロジェクトを作成
1. [Firebase Console](https://console.firebase.google.com/) を開き、**「プロジェクトを作成」** をクリック。
2. プロジェクト名（例：`clinic-shift-manager`）を入力して作成。
3. **Blaze（従量課金）プラン** にアップグレードする。
   - ※Firebase App Hosting の利用には Blaze プラン登録が必須です（小規模接骨院の利用量であれば Firestore・Cloud Run ともに無料枠内〜月数百円程度で収まります。念のため Google Cloud Console の「お支払い → 予算とアラート」で月額上限通知を設定しておくことをおすすめします）。

### Step 2. Cloud Firestore を有効化
1. 左メニュー **「構築」→「Firestore Database」** を開く。
2. **「データベースを作成」** をクリック。
3. データベースIDは `(default)` のまま、ロケーションは **`asia-northeast1`（東京）** を選択。
4. セキュリティルールは **「本番環境モードで開始」** を選択して作成（`allow read, write: if false;` が適用されます）。

### Step 3. Firebase App Hosting で GitHub リポジトリを連携・デプロイ
1. 左メニュー **「構築」→「App Hosting」** を開き、**「使ってみる」**（または **「バックエンドを作成」**）をクリック。
2. リージョンは **`asia-east1`** または **`asia-northeast1`**（利用可能な日本近郊リージョン）を選択。
3. **GitHub に接続** をクリックし、リポジトリ **`shun05110511-cmyk/shift`** を選択。
4. デプロイ設定：
   - **ルートディレクトリ**: `/`（そのまま）
   - **ライブブランチ**: `main`
   - **自動ロールアウト**: オン（`main` にプッシュするたびに自動デプロイ）
5. バックエンド名（例：`shift-manager-web`）を入力し、**「完了してデプロイ」** をクリック。
   - リポジトリ直下の [apphosting.yaml](../apphosting.yaml) が自動認識され、`DB_DRIVER=firestore`・`COOKIE_SECURE=true`・メモリ `1024 MiB` で自動ビルド＆公開されます（初回ビルドは 3〜5 分かかります）。

### Step 4. 動作確認
1. デプロイ完了後、App Hosting 画面に表示される公開 URL（`https://shift-manager-web--xxxx.asia-east1.hosted.app` 等）を開く。
2. ログイン画面で初期管理者（`admin@example.local` / `Admin1234!`）でログインする。
3. ダッシュボード右上のバッジが **`DB: Firebase Firestore (29コレクション)`** になっていることを確認。
4. Firebase Console の **Firestore Database** 画面を再読み込みすると、`staff` や `attendance_types` など全29コレクションが作成されていることを確認できます。

---

## 3. 本番運用開始前のセキュリティ必須設定

公開URLで動作確認ができたら、**実際のスタッフ情報を登録する前に** 必ず以下を行ってください。

1. **セッション署名鍵（`SESSION_SECRET`）を Cloud Secret Manager に登録する**
   ```bash
   # Firebase CLI を使う場合
   firebase apphosting:secrets:set SESSION_SECRET
   # 32文字以上のランダム英数字を入力し、apphosting.yaml の SESSION_SECRET のコメントを解除してプッシュ
   ```
   （Google Cloud Console の「Secret Manager」から `SESSION_SECRET` を作成し、App Hosting のサービスアカウントへ `Secret Manager Secret Accessor` 権限を付与しても同様です。）

2. **App Hosting のサービスアカウントに Firestore 書き込み権限があることを確認する**
   - 通常、同一プロジェクトのデフォルトサービスアカウント（`firebase-app-hosting-compute@...`）には Firestore アクセス権が付与されますが、もし初回起動ログに `PERMISSION_DENIED` が出た場合は、Google Cloud Console の **IAM** で該当サービスアカウントに **`Cloud Datastore ユーザー`（`roles/datastore.user`）** を付与してください。

3. **初期サンプルアカウントの整理**
   - 動作確認後、実運用アカウントへ切り替え、不要なサンプルアカウントや架空スタッフを整理してください。

---

## 4. ローカルから Firebase Firestore へ接続して検証したい場合

ローカルPC上の `npm run dev` から直接 Cloud Firestore に接続してテストしたい場合：
1. Firebase Console → プロジェクト設定 → サービスアカウント → **「新しい秘密鍵の生成」** で JSON を取得。
2. `.env.local` に以下を設定（`.env.local` は `.gitignore` 済み）：
   ```env
   DB_DRIVER=firestore
   FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'
   ```
3. `npm run dev` で起動するとローカル開発サーバーから直接 Cloud Firestore に保存されます。
