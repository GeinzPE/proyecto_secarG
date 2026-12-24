  // Import the functions you need from the SDKs you need
  import { initializeApp } from "firebase/app";
  import { getAnalytics } from "firebase/analytics";
  import { getAuth, GoogleAuthProvider } from "firebase/auth";
  import {
    getFirestore,
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
  } from "firebase/firestore";
  // Import the functions you need from the SDKs you need
  // TODO: Add SDKs for Firebase products that you want to use
  // https://firebase.google.com/docs/web/setup#available-libraries

  // Your web app's Firebase configuration
  // For Firebase JS SDK v7.20.0 and later, measurementId is optional
  const firebaseConfig = {
    apiKey: "AIzaSyB0X1GGvcwAhm2q-pOzwihS0JwA7L_zAM0",
    authDomain: "geinzwork.firebaseapp.com",
    databaseURL: "https://geinzwork-default-rtdb.firebaseio.com",
    projectId: "geinzwork",
    storageBucket: "geinzwork.appspot.com",
    messagingSenderId: "1045448347645",
    appId: "1:1045448347645:web:53290ec8102a879a545394",
    measurementId: "G-QCN9DMGNKM",
  };

  // Initialize Firebase
  const app = initializeApp(firebaseConfig);
  const analytics = getAnalytics(app);

  export const auth = getAuth(app);
  export const provider = new GoogleAuthProvider();

  // Firestore con memoria local (IndexedDB): si se corta el internet, lo que se
  // registra se guarda en este equipo y se sube solo cuando vuelve la conexión.
  // También deja ver los últimos datos aunque se abra la app sin internet.
  function crearDb() {
    try {
      return initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
    } catch (e) {
      console.warn("Sin memoria local de Firestore:", e);
      return getFirestore(app);
    }
  }
  export const db = crearDb();
