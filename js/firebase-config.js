// 1. Paste the config from Firebase console > Project settings > Your apps > Web app.
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:0000000000000000"
};

// 2. Instructor accounts allowed to upload and delete media.
//    This list only controls what the page shows. The real protection is the same
//    list in firestore.rules and storage.rules, so keep all three in sync.
export const ADMIN_EMAILS = [
  "your.name@tcu.edu"
];
