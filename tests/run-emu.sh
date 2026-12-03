#!/bin/sh
# 跑模擬器測試：開 Auth＋Firestore 模擬器 → 跑安全規則測試（tests/rules）和管理頁動作測試（tests/emu）→ 關掉
# 模擬器要 Java 21，裝在 ~/.local/java（不用 sudo，見 CLAUDE.md）
# --test-concurrency=1：兩個測試檔共用同一個模擬器，不能同時跑（規則測試會清空資料）
set -e
cd "$(dirname "$0")/.."
if [ -x "$HOME/.local/java/bin/java" ]; then
  PATH="$HOME/.local/java/bin:$PATH"
  export PATH
fi
# POUROVER_TEST_STUB=1：網頁程式裡的 './firebase.js' 換成接模擬器的版本（tests/fixtures/firebase-emu.js）
POUROVER_TEST_STUB=1
export POUROVER_TEST_STUB
exec npx firebase emulators:exec --only auth,firestore --project demo-pourover \
  "node --import ./tests/loader/register.mjs --test --test-concurrency=1 'tests/rules/*.test.js' 'tests/emu/*.test.js'"
