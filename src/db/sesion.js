import { auth } from "./db.js";
import { olvidarTodo } from "./escucha.js";
import { onAuthStateChanged, signInAnonymously, signOut } from "firebase/auth";

// Espera a que Firebase termine de restaurar la sesión guardada
const authLista = () =>
  new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => {
      stop();
      resolve(user);
    });
  });

// Devuelve el usuario de Firebase; si no hay, entra de forma anónima
export async function asegurarFirebase() {
  if (auth.currentUser) return auth.currentUser; // ya está lista: no se espera nada
  const user = await authLista();
  if (user) return user;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

// Cierra todo: sesión propia + sesión de Firebase
export async function cerrarTodo() {
  localStorage.removeItem("sesion");
  olvidarTodo();
  try {
    await signOut(auth);
  } catch (e) {
    console.log("[cerrarTodo]", e);
  }
}