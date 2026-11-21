// @ts-check
/**
 * Identidad anónima persistente.
 *
 * Firebase Auth guarda la sesión en IndexedDB (con localStorage como respaldo),
 * así que el mismo uid sobrevive a recargas y cierres del navegador. Solo se
 * crea una cuenta anónima nueva si no existe una sesión guardada.
 */
import { signInAnonymously } from "../vendor/firebase/13.4.0/firebase-auth.js";

/**
 * Devuelve el usuario actual, creando una identidad anónima si no hay sesión.
 * @param {import("../vendor/firebase/13.4.0/firebase-auth.js").Auth} auth
 * @returns {Promise<{uid: string, isNew: boolean}>}
 */
export async function ensureSignedIn(auth) {
  await auth.authStateReady();
  if (auth.currentUser) return { uid: auth.currentUser.uid, isNew: false };
  const cred = await signInAnonymously(auth);
  return { uid: cred.user.uid, isNew: true };
}

/**
 * Forma corta y legible del uid para mostrar en pantalla (no es secreta,
 * pero tampoco hace falta mostrarla completa).
 * @param {string} uid
 */
export function shortUid(uid) {
  return String(uid).slice(0, 6).toUpperCase();
}
