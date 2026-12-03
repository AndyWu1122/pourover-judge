#!/bin/sh
# 跑安全規則測試：開 Firestore 模擬器 → 跑 tests/rules/*.test.js → 關掉模擬器
# 模擬器要 Java 21，裝在 ~/.local/java（不用 sudo，見 CLAUDE.md）
set -e
cd "$(dirname "$0")/.."
if [ -x "$HOME/.local/java/bin/java" ]; then
  PATH="$HOME/.local/java/bin:$PATH"
  export PATH
fi
exec npx firebase emulators:exec --only firestore --project demo-pourover "node --test 'tests/rules/*.test.js'"
