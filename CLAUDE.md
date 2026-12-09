# CLAUDE.md

このリポジトリの基幹指示書は `AGENTS.md` です。Claude Code も以下で読み込む `AGENTS.md` の全項目に、Codex と同じく従ってください。

@AGENTS.md

## Claude Code 向けの補足

- 指示内容の正本は `AGENTS.md` とする。ルールの追加・変更は `AGENTS.md` に対して行い、本ファイルへ内容を複製しない。
- `AGENTS.md` 内の「エージェント」「作業者」「後続作業者」などの記述は Claude Code にも適用する。
- 本ファイルと `AGENTS.md` が食い違って見える場合は `AGENTS.md` を優先し、ユーザーに報告する。
- 「すべてのファイル操作は PowerShell」は、シェルで行う操作に適用する。Read／Edit／Write／Grep／Glob の専用ツールは使ってよい（Edit は元の文字コードと改行を保つ）。Bash ツールは使わない。
- リポジトリ全体への Glob／Grep は `artifacts/` と `.tmp-*` で時間切れになる。`src/`・`scripts/`・`tests/`・`docs/` などへ絞る。ファイルの一覧は `git ls-files` で取る。
- 画面確認は `.claude/launch.json` の `preview`（4180番。先に `npm run build:release-a`）または `dev`（5173番）を使う。
