// Configuración web pública del proyecto (no es un secreto: la seguridad la dan las reglas y la autenticación).
const PRODUCCION = {
  apiKey: 'AIzaSyCQcDYYI6f5EXpAwX7c_4Kf0VkOhoKZBAw',
  authDomain: 'bingo-familiar-a3587.firebaseapp.com',
  databaseURL: 'https://bingo-familiar-a3587-default-rtdb.firebaseio.com',
  projectId: 'bingo-familiar-a3587',
  storageBucket: 'bingo-familiar-a3587.firebasestorage.app',
  messagingSenderId: '331325123772',
  appId: '1:331325123772:web:828c543e5eb04cbed2b4b9',
};

const EMULADOR = {
  apiKey: 'clave-ficticia',
  projectId: 'demo-bingo-familiar',
  databaseURL: 'http://127.0.0.1:9000?ns=demo-bingo-familiar-default-rtdb',
};

/** Los emuladores solo se usan en el propio equipo y con ?emulador=1. */
export function elegirConfig({ hostname, search }) {
  const local = ['localhost', '127.0.0.1'].includes(hostname);
  const emulador = local && new URLSearchParams(search).get('emulador') === '1';
  return { emulador, config: emulador ? EMULADOR : PRODUCCION };
}
