// 評審送出分數（不碰 DOM，模擬器測得到）
// 第一次用 setDoc（含 createdAt）；之後用 updateDoc，只改 scores、comment、updatedAt（規則不准改 createdAt）
import { doc, setDoc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { buildPayload } from './judge-core.js';

export function makeJudgeActions({ db }) {
  return {
    /** 回傳的 Promise 要等伺服器確認才會完成（離線時會一直等，分數先存在手機） */
    async submit({ roundId, round, entrantId, judgeId, values, comment, exists }) {
      const p = buildPayload(round, values, comment);
      const ref = doc(db, 'rounds', roundId, 'scores', `${entrantId}_${judgeId}`);
      if (exists) return updateDoc(ref, { ...p, updatedAt: serverTimestamp() });
      return setDoc(ref, { entrantId, judgeId, ...p, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    },
  };
}
