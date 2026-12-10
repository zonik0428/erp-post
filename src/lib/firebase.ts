import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const primaryApp = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);

export const db = getFirestore(primaryApp, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(primaryApp);

export function getSecondaryProvisioningApp(): FirebaseApp {
  return (
    getApps().find((a) => a.name === 'worker-provisioning') ??
    initializeApp(firebaseConfig, 'worker-provisioning')
  );
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Error de conexión con la base de datos en la nube. Verifica la configuración de Firebase.');
    }
  }
}

void testConnection();
