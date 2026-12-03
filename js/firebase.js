// Firebase 初始化，各頁共用。
// SDK 版本寫死（13.4.0，2026-12-03 確認 gstatic 上有、需要的函式都在）。升級時下面三行一起改。
// firebaseConfig 本來就是公開的（每個打開網頁的人都看得到），安全靠 Firebase Auth＋Firestore 安全規則。
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyCkfH-kQTU0Y3PKBTx0LHao_TPaCFKNyEc',
  authDomain: 'pourover-judge.firebaseapp.com',
  projectId: 'pourover-judge',
  storageBucket: 'pourover-judge.firebasestorage.app',
  messagingSenderId: '187482933320',
  appId: '1:187482933320:web:6bac96c3d185af7df6b07d',
};

// 建評審帳號的第二個 Auth 要不要接模擬器：正式版什麼都不做（測試時整個 firebase.js 會換成 tests/fixtures/firebase-emu.js）
export const connectAuth = () => {};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// 本機快取：場地網路不好時，分數先存在手機，連上網自動補送（見 CONTEXT.md「網路不好時」）
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
