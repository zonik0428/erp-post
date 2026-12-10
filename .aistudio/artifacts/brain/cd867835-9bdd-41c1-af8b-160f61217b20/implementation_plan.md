# ERP Empresarial — Importaciones Verónica Valladares

Propuesta técnica y plano arquitectónico para un sistema ERP web centralizado, multi-sede y en tiempo real, diseñado para operar 2 sedes, 7 cajas registradoras concurrentes, entre 300 y 500 ventas diarias y un catálogo de 8,000 a 15,000 productos con trazabilidad financiera, de inventario y facturación electrónica SUNAT.

---

### User Review & Critical Decisions

> [!IMPORTANT]
> Las siguientes decisiones fueron confirmadas durante la fase de alineación y regirán tanto la arquitectura como el inicio de la **Etapa 1**:

- **Autenticación individual por trabajador**: Acceso mediante usuario/correo y contraseña individual en todos los módulos (sin pines compartidos ni inicio anónimo), con sesiones verificadas en servidor, expiración controlada y bloqueo inmediato por parte del Administrador General.
- **Experiencia visual dual (Backoffice claro / POS oscuro)**: Panel administrativo en modo claro de alto contraste para jornadas prolongadas de análisis y gestión, y terminal de Punto de Venta (POS) en modo oscuro de alto contraste para agilizar la lectura de códigos de barras y reducir fatiga visual en caja.
- **Estrategia de Facturación Electrónica SUNAT**: Conector modular orientado a proveedor **PSE autorizado (ej. Nubefact)**, con máquina de estados estricta que separa la venta registrada del estado tributario real ante SUNAT, sin simular aceptaciones ni perder correlativos.
- **Inicio estricto por Etapa 1**: Se construirá primero una base sólida de base de datos PostgreSQL, migraciones versionadas, autenticación segura, gestión de usuarios, roles/permisos granulares y bitácora de auditoría inmutable, verificada mediante pruebas antes de avanzar a la Etapa 2.

---

### 1. Overview & Core Concept

- **Qué resuelve**: Centraliza en una única nube operativa la gestión comercial de **Importaciones Verónica Valladares** (hogar, belleza, tecnología, juguetes, artículos navideños y mercadería general), eliminando desincronizaciones de stock entre sedes, errores en cuadres de caja, duplicidad de ventas por fallas de red y falta de trazabilidad en costos de importación.
- **Usuarios objetivo**: Administrador General (visión global multi-sede en vivo), Administradores y Encargados de Sede (supervisión operativa local), Cajeros y Vendedores (terminal POS ágil), Almaceneros (recepción, conteos y transferencias entre sedes) y Personal Administrativo (compras, importaciones, reportes y comprobantes).
- **Principio operativo clave**: Operación **100% en línea** sobre una sola fuente de verdad en PostgreSQL con zona horaria oficial `America/Lima`. Si una terminal pierde conectividad, bloquea el registro de nuevas ventas para impedir colisiones de stock o correlativos duplicados.

---

### 2. User Experience & Visual Design

- **Flujos de usuario principales**:
  1. **Inicio de sesión y contexto**: El usuario ingresa sus credenciales individuales; el sistema carga exclusivamente los módulos, sedes y cajas autorizadas para su rol y verifica su sesión activa.
  2. **Supervisión Ejecutiva (Backoffice Claro)**: Al ingresar como Administrador General, accede a una barra lateral de navegación fija (`240px–260px`) y un lienzo principal con filtros globales (rango de fechas, sede, caja, trabajador, medio de pago) que actualiza en vivo los indicadores de ventas, estado de las 7 cajas, flujo de efectivo vs. Yape/Plin/tarjetas, alertas de stock bajo y diferencias de cierre sin recargar la página.
  3. **Operación en Caja (POS Oscuro)**: El cajero selecciona su caja asignada, registra apertura con monto inicial, escanea productos por código de barras o búsqueda instantánea por nombre/SKU, aplica descuentos solo si su rol o una autorización de supervisor lo permite, divide el pago entre múltiples medios (ej. Efectivo + Yape), genera la venta idempotente y dispara la emisión del comprobante electrónico.
  4. **Flujo de Inventario y Transferencias**: Almaceneros y encargados gestionan entradas, ajustes justificados y transferencias entre sedes siguiendo el ciclo de 6 estados auditados (solicitud, autorización, preparación, despacho, confirmación de recepción y afectación de kardex).
- **Identidad visual y sistema de diseño**:
  - *Estética dual*: Superficies claras limpias (`#FFFFFF` / `#F8FAFC` con bordes sutiles de `1px` en `#E2E8F0` y texto `#0F172A`) para el panel administrativo; entorno oscuro sobrio (`#0F172A` / `#1E293B` con texto `#F8FAFC` y compensación óptica) para el módulo POS.
  - *Distribución cromática 60-30-10*: 60% lienzo neutro, 30% superficies estructurales y divisores limpios, 10% acento funcional concentrado en acciones primarias. Estados semánticos estrictos con etiqueta textual explícita (Verde `#16A34A` nominal/abierto/aceptado, Ámbar `#D97706` pendiente/stock bajo, Carmesí `#DC2626` rechazado/diferencia/anulado).
  - *Tipografía y rigor numérico*: `Plus Jakarta Sans` para títulos y navegación, `DM Sans` para formularios y tablas densas, y `JetBrains Mono` con cifras tabulares (`tabular-nums`) obligatorias en precios, totales, correlativos, montos de caja y marcas de tiempo.
  - *Disciplina visual*: Cero píldoras decorativas para metadatos (uso de separadores tipográficos `·` o `/`), cero tarjetas anidadas, barra superior limpia con ruta de navegación y acción principal única, tablas compactas (`36px–44px` por fila), y estados completos de carga, vacío y error por vista.
- **Micro-interacciones y accesibilidad**: Respuestas táctiles y de teclado (`F2`, `F4`, `Enter` de lector de barras) en menos de `200ms`, botones amplios ($\ge 44\text{px}$) en el POS para uso táctil en tablets o pantallas de caja, y alertas visuales no intrusivas para confirmaciones o bloqueos de permiso.

---

### 3. Key Product Decisions & Trade-Offs

- **Decisión 1: Monolito modular en Node.js + TypeScript + Express + PostgreSQL/Drizzle ORM (vs. NestJS y microservicios)**
  - *Enfoque elegido*: Backend unificado en Node.js + TypeScript organizado por dominios aislados (Autenticación/RBAC, Organización, Catálogo/Precios, Inventario, POS/Caja, Compras/Importación, SUNAT-PSE, Auditoría) conectado mediante Drizzle ORM y pool de conexiones a una base de datos PostgreSQL centralizada.
  - *Por qué*: Para 2–5 sedes y 7–15 cajas concurrentes, un monolito modular en TypeScript ofrece transacciones ACID directas entre venta, pago, stock y auditoría sin latencia de red entre servicios, menor consumo de RAM en VPS (encaja cómodamente en 4 vCPU / 8 GB RAM), desarrollo más rápido y tipado compartido extremo a extremo con React. Si la empresa crece a decenas de sedes, cada dominio puede extraerse a un servicio independiente gracias a los límites modulares.
  - *Alternativas descartadas*: Microservicios distribuidos (complejidad innecesaria y riesgo de inconsistencia eventual en stock/caja) o NestJS rígido con múltiples capas repetitivas que ralentizan la iteración en este entorno unificado de servidor Express + Vite.

- **Decisión 2: Autenticación individual segura en servidor + Control de sesiones revocables**
  - *Enfoque elegido*: Contraseñas cifradas en servidor mediante `scrypt` (con sal única por usuario), tokens de sesión firmados en servidor enviados por cabecera `Authorization: Bearer` y mantenidos únicamente en memoria del cliente (nunca en `localStorage`), más registro de sesiones activas en base de datos para permitir revocación instantánea cuando el administrador bloquea o desactiva a un trabajador. Para el arranque inicial sin usuarios previos, el sistema provee un flujo único de configuración del primer Administrador General que se bloquea automáticamente tras completarse.
  - *Por qué*: Cumple el requisito de credenciales individuales en todos los módulos, impide suplantación desde el navegador y permite expulsar de inmediato a un usuario desactivado incluso si tenía una pestaña abierta.

- **Decisión 3: Tiempo real mediante WebSockets con Servidor como Fuente de Verdad**
  - *Enfoque elegido*: Servidor WebSocket adjunto al mismo puerto HTTP del backend, organizado por canales (`admin:global`, `sede:<id>`, `caja:<id>`). Cada mutación persistida en PostgreSQL (apertura/cierre de caja, venta confirmada, movimiento de efectivo, alerta de stock) emite un evento incremental idempotente tras el `COMMIT` de la transacción.
  - *Por qué*: El administrador visualiza aperturas, ventas y diferencias al instante sin sondeos constantes a la base de datos ni recargas manuales, manteniendo sincronía exacta entre lo que ve el dashboard y lo que realmente se guardó en PostgreSQL.

- **Decisión 4: Integración SUNAT mediante Adaptador PSE (Nubefact) con Cola de Reintentos e Idempotencia**
  - *Enfoque elegido*: Interfaz abstracta de proveedor electrónico con implementación lista para PSE tipo Nubefact (boletas, facturas, notas de crédito/débito), respaldada por una tabla de cola y registro inmutable de respuestas JSON/XML/PDF/CDR.
  - *Por qué*: Desacopla la rapidez del cobro en caja de la latencia externa de SUNAT/PSE, evita envíos duplicados mediante llaves de idempotencia por serie-correlativo y refleja con transparencia el estado tributario real.

- **Decisión 5: Almacenamiento de fotografías y documentos tributarios fuera de la base de datos y disco local**
  - *Enfoque elegido*: Guardado de referencias URL y claves de objeto hacia almacenamiento externo compatible con S3/R2 (con adaptador configurable y fallback controlado), sin almacenar binarios pesados dentro de PostgreSQL ni saturar el SSD del servidor principal.

---

### 4. Technical Architecture & Data Strategy

#### A. Arquitectura General y Supervisión en Tiempo Real

```
┌────────────────────────────────────────────────────────────────────────────┐
│                   CLIENTES WEB & POS (React + TypeScript)                  │
│  ┌──────────────────────────────┐      ┌────────────────────────────────┐  │
│  │  Backoffice Admin (Claro)    │      │   Terminal POS Táctil (Oscuro) │  │
│  │  Dashboard Live · Compras    │      │   Escáner Barras · Pagos Mixtos│  │
│  │  Inventario · SUNAT · RBAC   │      │   Apertura/Cierre · Tickets    │  │
│  └──────────────┬───────────────┘      └───────────────┬────────────────┘  │
└─────────────────┼──────────────────────────────────────┼───────────────────┘
                  │ HTTPS REST (/api/*) + WSS (Tiempo Real)
┌─────────────────▼──────────────────────────────────────▼───────────────────┐
│                    NGINX REVERSE PROXY (HTTPS / TLS / Rate Limit)          │
└─────────────────┬──────────────────────────────────────┬───────────────────┘
                  │                                      │
┌─────────────────▼──────────────────────────────────────▼───────────────────┐
│               BACKEND MODULAR (Node.js + Express + TypeScript)             │
│  ┌────────────────┐  ┌──────────────────┐  ┌────────────────────────────┐  │
│  │ Middleware JWT │  │ Motor RBAC por   │  │ Servidor WebSocket         │  │
│  │ & Sesiones DB  │  │ Módulo/Sede/Caja │  │ Canales: Global/Sede/Caja  │  │
│  └────────┬───────┘  └────────┬─────────┘  └──────────────▲─────────────┘  │
│           │                   │                           │ Emisión post-  │
│  ┌────────▼───────────────────▼───────────────────────────┴─────────────┐  │
│  │ Dominios: Usuarios · Sedes/Cajas · Catálogo · Inventario · POS ·     │  │
│  │           Compras/Importación · Facturación PSE · Reportes · Audit   │  │
│  └────────────────────────────┬───────────────────────────┬─────────────┘  │
└───────────────────────────────┼───────────────────────────┼────────────────┘
                                │ Transacciones ACID        │ HTTPS API
┌───────────────────────────────▼─────────┐   ┌─────────────▼────────────────┐
│  POSTGRESQL CENTRAL (Red Privada)       │   │ SERVICIOS EXTERNOS           │
│  · Tablas normalizadas + Índices GIN/B  │   │ · Proveedor PSE (Nubefact)   │
│  · Bloqueo pesimista SELECT FOR UPDATE  │   │ · Object Storage (Fotos/CDR) │
│  · Zona horaria America/Lima            │   │ · Backups Externos Cifrados  │
└─────────────────────────────────────────┘   └──────────────────────────────┘
```

- **Protecciones de seguridad transversales**: Todas las consultas utilizan sentencias parametrizadas mediante Drizzle ORM; las contraseñas nunca se almacenan en claro ni se retornan en respuestas API; cada ruta verifica token de sesión vigente, estado activo del usuario y alcance de permiso sobre la sede/caja solicitada; y cada operación crítica queda registrada en la bitácora inmutable de auditoría dentro de la misma transacción.

#### B. Diseño de Base de Datos y Relaciones (PostgreSQL)

El modelo relacional separa estrictamente el catálogo maestro de su disponibilidad y precio por sede, y garantiza trazabilidad contable en dinero y stock:

1. **Seguridad, Usuarios y Auditoría (Etapa 1)**
   - `roles`: Catálogo de roles configurables (Administrador General, Administrador de Sede, Encargado, Cajero, Vendedor, Almacenero, Personal Administrativo).
   - `permissions`: Permisos atómicos (`modulo` × `accion`: ver, crear, editar, desactivar, autorizar, anular, exportar, reportes).
   - `role_permissions`: Relación N:M entre roles y permisos.
   - `users`: Credenciales individuales (`username`, `email`, `password_hash`, `full_name`, `dni`, `status`, `is_super_admin`, `failed_attempts`, `last_login_at`).
   - `user_sessions`: Sesiones activas revocables (`token_jti`, `user_id`, `ip_address`, `user_agent`, `expires_at`, `revoked_at`).
   - `user_branch_assignments`: Vincula cada usuario con sus sedes autorizadas, rol efectivo en esa sede y restricción opcional de cajas autorizadas (`user_register_assignments`).
   - `audit_logs`: Registro inalterable (`id`, `user_id`, `branch_id`, `register_id`, `module`, `action`, `entity_type`, `entity_id`, `previous_values` JSONB, `new_values` JSONB, `authorized_by_user_id`, `status`, `ip_address`, `created_at`). Sin permisos de actualización ni borrado en aplicación.

2. **Estructura Multi-Sede, Almacenes y Cajas (Etapa 2)**
   - `branches` (Sedes): `code`, `name`, `address`, `phone`, `sunat_establishment_code`, `is_active`.
   - `warehouses` (Almacenes): `branch_id` → `branches.id`, `name`, `is_primary`, `is_active`.
   - `cash_registers` (Cajas): `branch_id` → `branches.id`, `code`, `name`, `status` (abierta, cerrada, desconectada, inactiva), `last_heartbeat_at`.
   - `document_series` (Series de comprobantes por sede): `branch_id`, `document_type` (boleta, factura, nota_credito, nota_debito, ticket), `series` (ej. `B001`, `F001`), `current_correlative`, `is_active`.

3. **Catálogo Central, Variantes y Precios por Sede (Etapa 3)**
   - `categories` (jerárquica con `parent_id` para categorías y subcategorías), `brands` (marcas), `units_of_measure` (unidades).
   - `products`: `internal_code` (único), `barcode` (único indexado), `name`, `description`, `category_id`, `brand_id`, `unit_id`, `image_url`, `has_variants`, `purchase_price`, `average_cost`, `base_sale_price`, `wholesale_price`, `is_active`, `is_global`. Índice de búsqueda rápida (B-Tree en códigos y GIN trigram en nombre) para responder en milisegundos con 15,000+ SKUs.
   - `product_variants`: Color, presentación o talla cuando `has_variants = true`, con código de barras y SKU propio.
   - `branch_product_configs`: Configuración por sede (`branch_id`, `product_id`, `is_enabled`, `sale_price`, `wholesale_price`, `min_stock`, `extra_prices` JSONB) que permite productos exclusivos de una sede y precios diferenciados por sede.
   - `price_history`: Trazabilidad de cambios de costo y precio por sede y usuario.

4. **Inventario, Kardex y Transferencias (Etapa 3 y 7)**
   - `inventory_balances`: Saldo exacto por (`warehouse_id`, `product_id`, `variant_id`) con restricción única compuesta y bloqueo pesimista al vender o transferir.
   - `inventory_movements`: Kardex inmutable (`warehouse_id`, `product_id`, `variant_id`, `movement_type`: entrada_compra, salida_venta, ajuste_positivo, ajuste_negativo, transferencia_salida, transferencia_entrada, anulacion_venta; `quantity`, `previous_stock`, `new_stock`, `unit_cost`, `reference_type`, `reference_id`, `user_id`, `notes`, `created_at`).
   - `physical_counts` y `physical_count_items`: Conteos físicos cíclicos y generación de ajustes autorizados.
   - `stock_transfers` y `stock_transfer_items`: Transferencias entre almacenes/sedes con registro de usuario y fecha para cada hito: `solicitada` → `autorizada` → `en_preparacion` → `despachada` → `recibida` / `rechazada`.

5. **Operaciones de Caja, POS y Pagos (Etapa 4)**
   - `cash_register_sessions` (Turnos de caja): `register_id`, `branch_id`, `opened_by_user_id`, `opened_at`, `opening_amount`, `closed_by_user_id`, `closed_at`, `expected_cash`, `declared_cash`, `difference_amount`, `status` (`open`, `closed`), `closure_snapshot` JSONB (resumen inalterable al cierre). Índice único parcial que impide dos sesiones `open` simultáneas en la misma `register_id`.
   - `cash_movements`: Ingresos y retiros manuales de efectivo (`session_id`, `type`: `income` | `withdrawal`, `amount`, `reason`, `authorized_by_user_id`, `created_at`).
   - `payment_methods`: Catálogo configurable (Efectivo, Yape, Plin, Tarjeta Débito, Tarjeta Crédito, Transferencia, Otros).
   - `customers`: DNI/RUC, razón social/nombre, dirección fiscal, teléfono/correo.
   - `sales`: `idempotency_key` (única por intento de cobro), `branch_id`, `warehouse_id`, `register_id`, `session_id`, `seller_user_id`, `cashier_user_id`, `customer_id`, `subtotal`, `discount_total`, `tax_total`, `total`, `status` (`completed`, `voided`, `refunded`), `notes`, `authorized_discount_by`, `voided_by`, `void_reason`, `created_at`.
   - `sale_items`: Producto/variante, cantidad, `unit_price`, `unit_cost_snapshot` (costo promedio al momento de la venta para calcular ganancia real sin distorsiones futuras), descuento y total línea.
   - `sale_payments`: Desglose multi-método (`sale_id`, `payment_method_id`, `amount`, `reference_code`).

6. **Compras, Proveedores e Importaciones (Etapa 6)**
   - `suppliers`: RUC/Tax ID, razón social, país, contactos, condiciones de pago.
   - `purchase_orders`, `purchases`, `purchase_items`: Órdenes y recepción de compras nacionales o de importación, con estado de cuentas por pagar (`supplier_payables` y `supplier_payments`).
   - `import_cost_allocations`: Registra flete, transporte, seguro, aduanas y otros gastos de importación, prorrateándolos proporcionalmente por valor FOB o peso/volumen sobre `purchase_items` para recalcular el costo real de adquisición y el costo promedio ponderado en el inventario.

7. **Facturación Electrónica SUNAT / PSE (Etapa 7)**
   - `electronic_invoices`: Vinculado a `sale_id` o nota de referencia (`document_type`, `series`, `correlative`, `full_number` único, `sunat_status`: `venta_registrada` | `comprobante_generado` | `envio_pendiente` | `enviado` | `aceptado` | `rechazado` | `anulado`, `pse_provider`, `pse_external_id`, `xml_url`, `pdf_url`, `cdr_url`, `qr_payload`, `response_code`, `response_message`, `retry_count`, `last_attempt_at`).
   - `invoice_transmission_logs`: Historial técnico de cada petición y respuesta al PSE.

```
[branches] 1──< [warehouses] 1──< [inventory_balances] >──1 [products]
    │                                     │
    ├──< [cash_registers] 1──< [cash_register_sessions] 1──< [sales] 1──< [sale_payments]
    │                                                         │   └──< [sale_items]
    └──< [user_branch_assignments] >──1 [users] >──1 [roles]  └──1──< [electronic_invoices]
```

#### C. Flujos Críticos y Prevención de Errores de Dinero y Stock

1. **Flujo de Ventas Transaccional e Idempotente (POS)**:
   - El frontend genera un `idempotency_key` (UUID v4) por cada operación de cobro; si el cajero hace doble clic o reintenta tras una micro-caída, el backend detecta la llave existente en `sales` y devuelve la venta ya creada sin duplicar cobro ni descontar stock dos veces.
   - Dentro de una única transacción `BEGIN ... COMMIT` en PostgreSQL:
     1. Verifica sesión de usuario activa, permiso del cajero sobre la caja y sesión de caja en estado `open`.
     2. Bloquea filas de `inventory_balances` con `SELECT ... FOR UPDATE` en orden determinístico de `product_id` (evita *deadlocks* entre las 7 cajas).
     3. Valida stock suficiente en el almacén de la sede correspondiente; si falta stock, ejecuta `ROLLBACK`.
     4. Valida que la suma de `sale_payments` coincida exactamente con el `total` calculado en servidor (nunca confía en totales enviados por el navegador).
     5. Registra `sales`, `sale_items` (con `unit_cost_snapshot`), `sale_payments`, descuenta `inventory_balances`, inserta `inventory_movements`, reserva correlativo en `document_series` (con bloqueo de fila) e inserta `audit_logs` y registro inicial en `electronic_invoices` (`comprobante_generado` / `envio_pendiente`).
     6. Tras `COMMIT`, emite evento WebSocket para actualizar dashboard y saldos en vivo, y encola el envío asíncrono al adaptador PSE-SUNAT.

2. **Flujo de Caja e Inalterabilidad del Cierre**:
   - Solo puede existir una sesión `open` por caja (garantizado a nivel de índice único parcial en PostgreSQL).
   - Al cerrar caja: el cajero declara el efectivo contado (`declared_cash`). El servidor calcula `expected_cash = opening_amount + ventas_efectivo + ingresos_efectivo - retiros_efectivo - devoluciones_efectivo`, calcula la diferencia, guarda un `closure_snapshot` inmutable y cambia el estado a `closed`. Ningún rol puede editar ni borrar un cierre histórico; cualquier corrección posterior exige un movimiento de ajuste auditado con autorización de administrador.

3. **Flujo de Inventario y Transferencias entre Sedes**:
   - Ninguna pantalla modifica `inventory_balances` directamente. Toda variación nace de un movimiento tipado en `inventory_movements`.
   - En transferencias entre sedes: el stock no se descuenta en origen hasta el paso `despachada` y no se suma en destino hasta `confirmacion_recepcion` por un usuario autorizado de la sede receptora, evitando mercadería "fantasma" o duplicada.

4. **Estrategia de Integración SUNAT / PSE (Nubefact)**:
   - Variables configurables por entorno y/o sede (`PSE_API_URL`, `PSE_API_TOKEN`, `COMPANY_RUC`, credenciales de certificado o clave SOL delegada al PSE).
   - Máquina de estados estricta y transparente en UI: `Venta registrada` → `Comprobante generado` → `Envío pendiente` → `Enviado` → `Aceptado` / `Rechazado` / `Anulado`.
   - Si el PSE no responde, la venta comercial no se pierde ni se bloquea el POS: el comprobante queda en `Envío pendiente` y un proceso de reintento con *backoff* exponencial intenta su transmisión preservando el mismo correlativo. Los documentos `Rechazados` alertan en el panel administrativo con el código de error exacto de SUNAT para subsanación o emisión de Nota de Crédito.

#### D. Módulos, Dependencias y Roadmap de 9 Etapas

| Etapa | Alcance Principal | Dependencias | Verificación de Cierre |
| :--- | :--- | :--- | :--- |
| **Etapa 1** *(Inicio)* | Base PostgreSQL, migraciones, Auth individual, sesiones revocables, roles, permisos y auditoría inmutable | Base inicial | Pruebas de login, bloqueo inmediato, RBAC por ruta y registro de auditoría |
| **Etapa 2** | Sedes, almacenes, cajas registradoras, series documentales y asignación usuario-sede-caja | Etapa 1 | Aislamiento entre Sede 1 y Sede 2; restricciones por caja asignada |
| **Etapa 3** | Catálogo central, categorías, marcas, precios por sede, importación/exportación Excel, kardex e inventario | Etapa 2 | Búsqueda sobre miles de SKUs, precios por sede y saldo de almacén |
| **Etapa 4** | POS oscuro rápido, escáner, descuentos autorizados, pagos mixtos, apertura/cierre de caja y anulaciones | Etapa 3 | Pruebas de concurrencia, doble clic idempotente y cuadre exacto |
| **Etapa 5** | Dashboard administrativo claro y supervisión WebSocket en tiempo real de las 7 cajas y alertas | Etapa 4 | Eventos en vivo entre terminal POS y panel de Administrador General |
| **Etapa 6** | Proveedores, órdenes de compra, recepción, cuentas por pagar y prorrateo de costos de importación | Etapa 3 | Recálculo de costo promedio tras prorratear flete, seguro y aduanas |
| **Etapa 7** | Facturación electrónica SUNAT vía adaptador PSE (Nubefact), QR, XML/PDF/CDR y notas de crédito/débito | Etapa 4 | Máquina de estados reales, reintentos y cero simulaciones de aceptación |
| **Etapa 8** | Reportes consolidados y por sede, utilidad real (ingreso vs. costo), exportación Excel/PDF y auditoría visual | Etapas 4, 6, 7 | Validación matemática de ganancia neta y filtros por fecha/sede/caja |
| **Etapa 9** | Pruebas integrales de carga y seguridad, Docker Compose, Nginx HTTPS, backups y despliegue VPS | Todas | Checklist de producción, pruebas multi-usuario y respaldo/restauración |

#### E. Riesgos Técnicos a Prevenir, Plan de Pruebas y Despliegue VPS

- **Riesgos técnicos y mitigación**:
  1. *Condiciones de carrera en stock o correlativos*: Mitigado con transacciones `SERIALIZABLE`/`READ COMMITTED` + `SELECT ... FOR UPDATE` en orden fijo.
  2. *Duplicación de ventas por doble clic o red inestable*: Mitigado con `idempotency_key` único en base de datos y bloqueo visual del botón de cobro hasta recibir confirmación.
  3. *Consultas lentas con 15,000 productos e histórico creciente*: Mitigado con paginación en servidor, índices trigram (`pg_trgm`) para búsqueda instantánea en POS y consultas de reportes agregadas que no bloquean transacciones de caja.
  4. *Desfase de fechas en cierres diarios*: Mitigado forzando `America/Lima` (UTC-5) tanto en PostgreSQL como en la lógica de negocio para cortes de día y reportes.
  5. *Pérdida de datos al actualizar software*: Mitigado con migraciones incrementales reversibles/seguras (nunca `DROP` ni reinicio de volúmenes) y respaldo previo automático antes de cada despliegue.
- **Plan de pruebas por etapa**: Validación unitaria de reglas financieras y cálculos de prorrateo/cuadre; pruebas de integración API verificando que un cajero de Sede 2 no pueda consultar ni operar cajas de Sede 1; pruebas de concurrencia simulando cobros simultáneos sobre un mismo producto; y verificación de compilación y tipos en cada entrega.
- **Plan de despliegue en VPS (4 vCPU, 8 GB RAM, 100 GB NVMe)**: Orquestación con **Docker Compose** (contenedor Node.js backend + frontend compilado, contenedor PostgreSQL en red interna sin puerto expuesto al exterior, contenedor Nginx con TLS/HTTPS automático). Volúmenes persistentes dedicados para PostgreSQL, copias de seguridad diarias automatizadas (`pg_dump` comprimido y cifrado hacia almacenamiento externo) y despliegue mediante `git pull` + `docker compose build` + ejecución de migraciones sin tocar el volumen de datos.
