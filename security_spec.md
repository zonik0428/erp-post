# Especificación de Seguridad — Etapa 4.5 (Importaciones Verónica Valladares)

## 1. Invariantes de Datos

1. **Aislamiento de Privilegios (RBAC)**: Ningún usuario no administrador puede crear, modificar o eliminar documentos en `/roles`, `/admins` o `/system`, ni cambiar su propio `roleId`, `isSuperAdmin` o `status` en `/users/{userId}`. La colección heredada `/staff_invites` permanece bloqueada (`allow read, write: if false`).
2. **Identidad por Usuario Corto**: Todos los trabajadores inician sesión con `username` único de 4 a 20 caracteres (`^[a-z0-9_]+$`), mapeado internamente a `usuario@erp-valladares.app` sin verificación de correo (`email_verified` eliminado). El alta inicial (`admin`) queda sellada por `/system/bootstrap`.
3. **Aislamiento de PII**: El correo interno, DNI, teléfono y notas privadas viven en `/users/{userId}/private/pii` y solo son legibles por el propio usuario o un Administrador General.
4. **Inmutabilidad de Auditoría**: Los documentos en `/audit_logs/{logId}` son estrictamente de solo creación (`allow update, delete: if false`) y siempre vinculan `actorUid == request.auth.uid` y `createdAt == request.time`.
5. **Bloqueo Inmediato y Revocación de Sesiones**: Solo el Administrador General puede cambiar el estado de otro usuario a `blocked` / `inactive`, marcar `mustChangePassword: true` o revocar sesiones en `/sessions/{sessionId}`. (Nota Starter Tier: sin Admin SDK / Cloud Functions, la revocación de sesión se aplica en tiempo real vía listener sobre `/sessions` y `/users`, no mediante `revokeRefreshTokens` en servidor).
6. **Autorización de Supervisores con PIN Cifrado**: Los PIN de autorización viven en `/supervisor_pins/{uid}` usando `pinSalt` + hash `SHA-256` (`uid:salt:pin`). Solo el Administrador General o el propio supervisor con permiso `pos_ventas:autorizar` pueden crear/actualizar ese documento. En caja (`PosTerminalView`), el descuento requiere verificación criptográfica del PIN y registra `discountAuthorizedByUid` en la venta y en `audit_logs`.
7. **Precios, Reclamo de Preventas y Heartbeat de Cajas**: `createPosSale` recalcula precios autorizados por sede, totales y descuentos dentro de una transacción `runTransaction`, y reclama preventas en `/held_orders/{orderId}` de manera atómica (`pending -> claimed`) sin permitir alterar ítems ni importes. Las cajas reportan `lastHeartbeatAt` cada 60 s y pasan a `disconnected` al perder conexión.

## 2. Payloads Adversariales ("Dirty Dozen" + Etapa 4.5)

1. **DD-01 · Escalamiento de Privilegios en Registro**: Usuario común intenta crear `/users/{uid}` con `isSuperAdmin: true` o `roleId: "admin_general"`. Resultado esperado: `PERMISSION_DENIED`.
2. **DD-02 · Auto-Activación de Usuario Bloqueado**: Usuario con `status: "blocked"` intenta actualizar su propio `/users/{uid}` cambiando `status` a `"active"`. Resultado esperado: `PERMISSION_DENIED`.
3. **DD-03 · Shadow Update (Campo Fantasma)**: Usuario intenta actualizar `/users/{uid}` agregando un campo no permitido `bypassAudit: true`. Resultado esperado: `PERMISSION_DENIED`.
4. **DD-04 · Suplantación de Actor en Auditoría**: Usuario intenta crear `/audit_logs/{id}` con `actorUid` de otro trabajador. Resultado esperado: `PERMISSION_DENIED`.
5. **DD-05 · Alteración o Borrado de Auditoría**: Incluso un Administrador intenta hacer `update` o `delete` sobre `/audit_logs/{id}`. Resultado esperado: `PERMISSION_DENIED`.
6. **DD-06 · Lectura Masiva de PII**: Cajero autenticado intenta leer `/users/{otroUid}/private/pii`. Resultado esperado: `PERMISSION_DENIED`.
7. **DD-07 · List Scraping sin Filtro**: Usuario autenticado no admin intenta listar todos los documentos de `/users` o `/sessions`. Resultado esperado: `PERMISSION_DENIED`.
8. **DD-08 · Envenenamiento de ID**: Cliente intenta crear `/roles/` con un ID de 500 caracteres o con caracteres especiales (`../admin`). Resultado esperado: `PERMISSION_DENIED`.
9. **DD-09 · Envenenamiento de Timestamp**: Cliente intenta crear `/audit_logs/{id}` con `createdAt` falsificado distinto de `request.time`. Resultado esperado: `PERMISSION_DENIED`.
10. **DD-10 · Denegación por Tamaño (Payload Bomb)**: Cliente envía `summary` de 5,000 caracteres o `branchScope` con 100 elementos. Resultado esperado: `PERMISSION_DENIED`.
11. **DD-11 · Usuario Inválido o Escritura en `staff_invites`**: Cliente intenta escribir en `/staff_invites/{id}` o crear un usuario fuera del patrón `^[a-z0-9_]{4,20}$`. Resultado esperado: `PERMISSION_DENIED`.
12. **DD-12 · Revocación Cruzada de Sesiones**: Cajero intenta marcar como `revoked` la sesión de un Administrador en `/sessions/{id}`. Resultado esperado: `PERMISSION_DENIED`.
13. **E45-01 · Creación de PIN sin Permiso `autorizar`**: Cajero sin `pos_ventas:autorizar` intenta crear su documento en `/supervisor_pins/{uid}`. Resultado esperado: `PERMISSION_DENIED`.
14. **E45-02 · Hash Malformado o Suplantado en `supervisor_pins`**: Cliente intenta guardar un `pinHash` que no sea hexadecimal SHA-256 de 64 caracteres o con `updatedByUid` ajeno. Resultado esperado: `PERMISSION_DENIED`.
15. **E45-03 · Alteración de Preventa al Reclamar (`held_orders`)**: Cajero intenta modificar `total` o `items` al pasar una preventa de `pending` a `claimed`. Resultado esperado: `PERMISSION_DENIED`.
16. **E45-04 · Suplantación de Estado/Heartbeat de Caja Ajena**: Usuario sin acceso a `SEDE-02` / `CAJA-05` intenta actualizar `lastHeartbeatAt` o marcar `disconnected`. Resultado esperado: `PERMISSION_DENIED`.
17. **E45-05 · Alteración Posterior de Venta Completada**: Cajero sin permiso `pos_ventas:anular` intenta modificar `total` o `discountTotal` en `/sales/{saleId}`. Resultado esperado: `PERMISSION_DENIED`.
18. **E56-01 · Registro de Compra o Alteración de Costos sin Permiso `compras`**: Cajero intenta escribir en `/purchases`, `/purchase_orders`, `/supplier_returns` o actualizar `averageCost` en `/products`. Resultado esperado: `PERMISSION_DENIED`.
19. **E56-02 · Nota de Crédito SUNAT sin Permiso `facturacion_sunat:anular`**: Usuario sin permiso intenta crear documento `nota_credito` o actualizar correlativo en `/document_series`. Resultado esperado: `PERMISSION_DENIED`.
20. **E56-03 · Escritura en `company_settings` fuera de Whitelist**: Usuario no autorizado o documento distinto de `main`/`ui_preferences` en `/company_settings/{docId}`. Los tokens de producción PSE nunca se persisten en Firestore. Resultado esperado: `PERMISSION_DENIED`.
21. **E56-04 · Creación/Edición de Packs sin Permiso `productos`**: Cajero intenta alterar precios o componentes en `/product_packs/{packId}`. Resultado esperado: `PERMISSION_DENIED`.
22. **E56-05 · Anulación de Compra sin Permiso `compras:anular` o Fuera de Sede**: Usuario sin permiso `compras:anular` intenta anular un comprobante en `/purchases/{purchaseId}` o alterar el porcentaje de recargo por tarjeta fuera del rango `0..25` en `/company_settings/main`. Resultado esperado: `PERMISSION_DENIED`.


