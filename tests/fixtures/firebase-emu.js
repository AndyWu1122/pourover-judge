// 測試用的 js/firebase.js：接 Auth＋Firestore 模擬器、資料只放記憶體
// （tests/loader 在 POUROVER_TEST_STUB=1 時把網頁程式裡的 './firebase.js' 換成這個檔案）
import { initializeApp } from 'firebase/app';
import { initializeAuth, inMemoryPersistence, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, connectFirestoreEmulator } from 'firebase/firestore';

export const firebaseConfig = { apiKey: 'demo-key', authDomain: 'demo-pourover.firebaseapp.com', projectId: 'demo-pourover' };
export const AUTH_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'}`;
export const [FS_HOST, FS_PORT] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8085').split(':');

export const connectAuth = (auth) => connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });

export const app = initializeApp(firebaseConfig);
export const auth = initializeAuth(app, { persistence: inMemoryPersistence });
connectAuth(auth);
export const db = initializeFirestore(app, {});
connectFirestoreEmulator(db, FS_HOST, Number(FS_PORT));
