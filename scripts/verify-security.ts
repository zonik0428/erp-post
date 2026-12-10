import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateSaltHex,
  hashSupervisorPin,
  normalizeUsername,
  usernameToInternalEmail,
  validateUsernameFormat,
  verifySupervisorPinHash,
} from '../src/lib/authUtils.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_UI_PREFERENCES,
  INITIAL_ADMIN_USERNAME,
  INITIAL_ROLES_SEED,
  INTERNAL_AUTH_DOMAIN,
} from '../src/types/erp.ts';
import {
  DIRTY_DOZEN_VECTORS,
  ETAPA_4_5_SECURITY_VECTORS,
  ETAPA_5_6_SECURITY_VECTORS,
} from '../firestore.rules.test.ts';

async function runSecurityChecks() {
  let passed = 0;
  const check = (label: string, fn: () => void | Promise<void>) =>
    Promise.resolve(fn()).then(() => {
      passed += 1;
      console.log(`  [OK] ${label}`);
    });

  console.log('=== Verificación Automatizada de Seguridad ERP — Etapa 4.5 a 6 ===\n');

  await check('1. Usuario corto -> correo interno ficticio sin tildes ni espacios', () => {
    assert.equal(INTERNAL_AUTH_DOMAIN, 'erp-valladares.app');
    assert.equal(INITIAL_ADMIN_USERNAME, 'admin');
    assert.equal(BOOTSTRAPPED_ADMIN_EMAIL, 'admin@erp-valladares.app');
    assert.equal(normalizeUsername('  José 01  '), 'jose01');
    assert.equal(usernameToInternalEmail('José 01'), 'jose01@erp-valladares.app');
    assert.equal(validateUsernameFormat('jose01').ok, true);
    assert.equal(validateUsernameFormat('ana').ok, false, 'Mínimo 4 caracteres');
    assert.equal(validateUsernameFormat('usuario_muy_largo_12345').ok, false, 'Máximo 20 caracteres');
    assert.equal(validateUsernameFormat('jose-01').ok, false, 'Sin guion medio');
    assert.equal(validateUsernameFormat('jose@01').ok, false, 'Sin arroba');
  });

  await check('2. Hash SHA-256 con salt para PIN de supervisor y verificación criptográfica', async () => {
    const uid = 'sup_encargado_01';
    const salt = generateSaltHex(16);
    assert.equal(salt.length, 32);
    assert.match(salt, /^[a-f0-9]{32}$/);

    const hash = await hashSupervisorPin(uid, salt, '4829');
    assert.equal(hash.length, 64);
    assert.match(hash, /^[a-f0-9]{64}$/);

    const okValid = await verifySupervisorPinHash({
      uid,
      salt,
      expectedHash: hash,
      candidatePin: '4829',
    });
    assert.equal(okValid, true);

    const okWrongPin = await verifySupervisorPinHash({
      uid,
      salt,
      expectedHash: hash,
      candidatePin: '9999',
    });
    assert.equal(okWrongPin, false);

    const okDifferentUid = await verifySupervisorPinHash({
      uid: 'otro_uid',
      salt,
      expectedHash: hash,
      candidatePin: '4829',
    });
    assert.equal(okDifferentUid, false, 'El UID forma parte del dominio del hash');

    const okMalformedPin = await verifySupervisorPinHash({
      uid,
      salt,
      expectedHash: hash,
      candidatePin: 'abc',
    });
    assert.equal(okMalformedPin, false, 'Solo PIN numérico de 4 a 6 dígitos');
  });

  await check('3. Matriz RBAC inicial (cajero/vendedor sin autorizar, compras ni usuarios_roles)', () => {
    const cajero = INITIAL_ROLES_SEED.find((r) => r.id === 'cajero');
    const vendedor = INITIAL_ROLES_SEED.find((r) => r.id === 'vendedor');
    const encargado = INITIAL_ROLES_SEED.find((r) => r.id === 'encargado');
    const admin = INITIAL_ROLES_SEED.find((r) => r.id === 'admin_general');

    assert.ok(cajero && vendedor && encargado && admin);
    assert.equal(cajero.permissions.pos_ventas?.includes('autorizar'), false);
    assert.equal(vendedor.permissions.pos_ventas?.includes('autorizar'), false);
    assert.equal(Boolean(cajero.permissions.usuarios_roles), false);
    assert.equal(Boolean(cajero.permissions.compras), false);
    assert.equal(encargado.permissions.pos_ventas?.includes('autorizar'), true);
    assert.equal(admin.permissions.usuarios_roles?.includes('autorizar'), true);
    assert.equal(admin.permissions.compras?.includes('crear'), true);
    assert.equal(admin.permissions.facturacion_sunat?.includes('anular'), true);
  });

  await check('4. Auditoría estática de firestore.rules (Etapa 4.5 + Etapa 5 y 6)', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');

    assert.equal(rules.includes('email_verified'), false, 'email_verified eliminado en Etapa 4.5');
    assert.ok(
      rules.includes("request.auth.token.email == 'admin@erp-valladares.app'"),
      'Bootstrap admin vinculado a admin@erp-valladares.app'
    );
    assert.ok(
      rules.includes("data.username.matches('^[a-z0-9_]+$')"),
      'Validación estricta de usuario corto en firestore.rules'
    );
    assert.ok(
      rules.includes('match /staff_invites/{inviteId} {\n      allow read, write: if false;'),
      'staff_invites bloqueado completamente'
    );
    assert.ok(
      rules.includes('match /supervisor_pins/{uid}'),
      'Colección supervisor_pins protegida en reglas'
    );
    assert.ok(
      rules.includes("hasModulePermission('pos_ventas', 'autorizar')"),
      'Solo admin o supervisor con permiso pos_ventas:autorizar gestiona su PIN'
    );
    assert.ok(
      rules.includes("existing().status == 'pending' &&") &&
        rules.includes("incoming().status in ['claimed', 'cancelled']") &&
        rules.includes("affectedKeys().hasOnly(['status', 'updatedAt'])"),
      'Reclamo atómico de held_orders sin alterar precios ni ítems'
    );
    assert.ok(
      rules.includes('lastHeartbeatAt') && rules.includes("'disconnected'"),
      'Reglas de heartbeat y desconexión en cash_registers'
    );
    assert.ok(
      rules.includes('match /purchases/{purchaseId}') &&
        rules.includes('match /suppliers/{supplierId}') &&
        rules.includes('match /purchase_orders/{orderId}') &&
        rules.includes('match /supplier_returns/{returnId}'),
      'Colecciones de Compras e Importación protegidas en firestore.rules'
    );
    assert.ok(
      rules.includes('match /product_packs/{packId}') &&
        rules.includes('match /sunat_documents/{docId}') &&
        rules.includes('match /company_settings/{docId}'),
      'Colecciones de Packs, SUNAT y Configuración protegidas en firestore.rules'
    );
    assert.ok(
      rules.includes("docId in ['main', 'ui_preferences']"),
      'company_settings restringido únicamente a main y ui_preferences sin secrets PSE'
    );
  });

  await check('5. Configuración predeterminada, índices compuestos y blueprint actualizados', () => {
    assert.equal(DEFAULT_COMPANY_SETTINGS.ruc, '20601234567');
    assert.equal(DEFAULT_COMPANY_SETTINGS.pseMode, 'sandbox');
    assert.equal(DEFAULT_UI_PREFERENCES.sidebarTheme, 'white');

    const indexesRaw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8');
    const indexesJson = JSON.parse(indexesRaw) as { indexes: { collectionGroup: string }[] };
    const groups = new Set(indexesJson.indexes.map((i) => i.collectionGroup));
    assert.ok(groups.has('purchases') && groups.has('purchase_orders') && groups.has('sunat_documents'));

    const blueprintRaw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8');
    const blueprint = JSON.parse(blueprintRaw) as { entities: Record<string, unknown> };
    assert.ok(
      blueprint.entities.ProductPack &&
        blueprint.entities.PurchaseRecord &&
        blueprint.entities.SunatDocument &&
        blueprint.entities.CompanySettings &&
        blueprint.entities.UiPreferences
    );
  });

  await check('6. Cobertura de vectores adversariales Dirty Dozen + Etapa 4.5 + Etapa 5 y 6', () => {
    assert.equal(DIRTY_DOZEN_VECTORS.length, 12, 'Deben existir los 12 vectores Dirty Dozen');
    assert.ok(ETAPA_4_5_SECURITY_VECTORS.length >= 5, 'Vectores de Etapa 4.5 presentes');
    assert.ok(ETAPA_5_6_SECURITY_VECTORS.length >= 4, 'Vectores de Etapa 5 y 6 presentes');
    for (const v of [
      ...DIRTY_DOZEN_VECTORS,
      ...ETAPA_4_5_SECURITY_VECTORS,
      ...ETAPA_5_6_SECURITY_VECTORS,
    ]) {
      assert.equal(v.expected, 'PERMISSION_DENIED', `Vector ${v.id} debe esperar PERMISSION_DENIED`);
      assert.ok(v.id && v.title && v.collection);
    }
  });

  console.log(`\nTotal verificaciones aprobadas: ${passed}/6.`);
}

runSecurityChecks().catch((err) => {
  console.error('Error en verificación de seguridad:', err);
  process.exit(1);
});
