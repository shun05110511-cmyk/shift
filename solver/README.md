# シフト自動作成ソルバー（Python FastAPI + Google OR-Tools CP-SAT）

Next.js アプリ本体から HTTP 経由（`SOLVER_API_URL`）で呼び出される数理最適化マイクロサービスです。

## 起動方法（Python 3.11+）

```bash
cd solver
python -m venv .venv
.venv\Scripts\activate  # Windows
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000
```

起動後、Next.js プロジェクトの `.env.local` に以下を設定して再起動すると、自動的に OR-Tools CP-SAT ソルバーが使用されます：

```env
SOLVER_API_URL=http://127.0.0.1:8000
```

※ `SOLVER_API_URL` が未設定の場合は、Next.js 内の決定論的制約充足エンジン（`local-cp-exact`・生成AI不使用）で同一のハード制約・ソフト重みモデルを実行します。
