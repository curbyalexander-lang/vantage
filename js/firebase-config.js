// 1. Paste the config from Firebase console > Project settings > Your apps > Web app.
export const firebaseConfig = {
  apiKey: "AIzaSyDM22KAumc4Xat4yBtcjHUrCh0ISBUs1fg",
  authDomain: "vantage-96268.firebaseapp.com",
  projectId: "vantage-96268",
  storageBucket: "vantage-96268.firebasestorage.app",
  messagingSenderId: "976603083146",
  appId: "1:976603083146:web:81ddd23d1cee17f8745873"
};

// 2. Instructor accounts allowed to upload and delete media.
//    This list only controls what the page shows. The real protection is the same
//    list in firestore.rules and storage.rules, so keep all three in sync.
export const ADMIN_EMAILS = [
  "curbyalexander@gmail.com"
];
