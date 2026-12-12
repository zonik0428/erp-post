import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const primaryApp = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);

function createPersistentFirestore(app: FirebaseApp): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createPersistentFirestore(primaryApp);
export const auth = getAuth(primaryApp);

export function getSecondaryProvisioningApp(): FirebaseApp {
  return (
    getApps().find((a) => a.name === 'worker-provisioning') ??
    initializeApp(firebaseConfig, 'worker-provisioning')
  );
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Conexión inicial en espera o sin red; usando caché local persistente.');
    }
  }
}

void testConnection();
