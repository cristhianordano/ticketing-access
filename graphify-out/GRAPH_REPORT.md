# Graph Report - acceso  (2026-10-25)

## Corpus Check
- 110 files · ~84,636 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 8 file(s) not represented in the graph (top: (none) 4, .css 2, .example 1)

## Summary
- 869 nodes · 1910 edges · 46 communities (44 shown, 2 thin omitted)
- Extraction: 97% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 47 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Panel de taquilla (0)
- Contratos compartidos (1)
- API (2)
- App de puerta (3)
- Base de datos
- Firma del QR (5)
- Panel de taquilla (6)
- Prueba de carga
- App de puerta (8)
- Administración
- Validación en puerta (10)
- Panel de taquilla (11)
- App de puerta (12)
- API (13)
- API (14)
- App de puerta (15)
- Venta (16)
- Entradas y QR
- App de puerta (18)
- Grupo 19
- Plan (20)
- Plan (21)
- API (22)
- Reportes
- Grupo 24
- Grupo 25
- Caja
- Contratos compartidos (27)
- Venta (28)
- Identidad y sesiones
- App de puerta (30)
- Documentación (31)
- App de puerta (32)
- Plan (33)
- Validación en puerta (34)
- Documentación (35)
- Documentación (36)
- API (37)
- Panel de taquilla (38)
- App de puerta (39)
- API (40)
- App de puerta (41)
- Documentación (42)
- Contratos compartidos (43)
- Firma del QR (44)
- API (45)

## God Nodes (most connected - your core abstractions)
1. `withTenant()` - 64 edges
2. `DomainError` - 39 edges
3. `api()` - 29 edges
4. `Gate` - 28 edges
5. `buildApp()` - 26 edges
6. `record()` - 25 edges
7. `drizzle-orm` - 21 edges
8. `PLAN.md: plan de ejecución del sistema de venta y acceso` - 21 edges
9. `Db` - 16 edges
10. `FakeApi` - 15 edges

## Surprising Connections (you probably didn't know these)
- `Cupo atómico (CHECK sold <= quota + UPDATE condicional)` --semantically_similar_to--> `Validación atómica en el servidor`  [INFERRED] [semantically similar]
  docs/adr/0001-monolito-modular-y-garantias-en-la-base.md → PLAN.md
- `Workflow CI (GitHub Actions)` --conceptually_related_to--> `docker-compose.yml (entorno local de desarrollo)`  [AMBIGUOUS]
  .github/workflows/ci.yml → infra/docker/docker-compose.yml
- `Un ingreso por entrada y sesión` --conceptually_related_to--> `Validación atómica en el servidor`  [INFERRED]
  docs/adr/0001-monolito-modular-y-garantias-en-la-base.md → PLAN.md
- `PILOTO.md: guía del piloto con celulares reales` --references--> `Ensayo de campo con celulares reales`  [INFERRED]
  docs/PILOTO.md → PLAN.md
- `Panel de taquilla y soporte (apps/backoffice)` --conceptually_related_to--> `Stack frontend (React + Vite; Tailwind y shadcn previstos)`  [AMBIGUOUS]
  apps/backoffice/index.html → PLAN.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Garantías de validación de entradas (QR, firma, atomicidad, offline)** — plan_ticket_crypto, plan_firma_qr_ed25519, plan_validacion_atomica, plan_app_puerta_offline, plan_sincronizacion_puertas, plan_conflictos_offline [INFERRED 0.85]
- **Garantías aplicadas en PostgreSQL (ADR 0001)** — docs_adr_0001_monolito_modular_y_garantias_en_la_base_garantias_en_la_base, docs_adr_0001_monolito_modular_y_garantias_en_la_base_cupo_atomico, docs_adr_0001_monolito_modular_y_garantias_en_la_base_un_ingreso_por_sesion, docs_adr_0001_monolito_modular_y_garantias_en_la_base_auditoria_solo_insercion, docs_adr_0001_monolito_modular_y_garantias_en_la_base_row_level_security [EXTRACTED 1.00]
- **Preparación y prueba operativa del evento (carga, ensayo, piloto)** — docs_piloto_guion_del_ensayo, docs_carga_escaneos_sostenidos, plan_ensayo_de_campo, plan_dimensionamiento_puertas, plan_fase_1 [INFERRED 0.75]

## Communities (46 total, 2 thin omitted)

### Community 0 - "Panel de taquilla (0)"
Cohesion: 0.06
Nodes (70): App(), LABEL, ROLE_NAME, SELLERS, Tab, TABS, Dialog(), dist() (+62 more)

### Community 1 - "Contratos compartidos (1)"
Cohesion: 0.06
Nodes (47): AppDeps, fastify, FastifyRequest, STATUS, uuidSchema, AuthUser, KeyStore, RFC-9457 (+39 more)

### Community 2 - "API (2)"
Cohesion: 0.04
Nodes (44): dependencies, @acceso/contracts, @acceso/ticket-crypto, drizzle-orm, fastify, @fastify/compress, @fastify/cookie, @fastify/rate-limit (+36 more)

### Community 3 - "App de puerta (3)"
Cohesion: 0.05
Nodes (40): dependencies, @acceso/contracts, @acceso/ticket-crypto, dexie, jsqr, react, react-dom, devDependencies (+32 more)

### Community 4 - "Base de datos"
Cohesion: 0.08
Nodes (25): Db, access, appUser, audit, bytea, cashier, catalog, device (+17 more)

### Community 5 - "Firma del QR (5)"
Cohesion: 0.08
Nodes (30): qr(), dependencies, @noble/ed25519, exports, name, private, scripts, test (+22 more)

### Community 6 - "Panel de taquilla (6)"
Cohesion: 0.06
Nodes (31): dependencies, @acceso/contracts, qrcode, react, react-dom, devDependencies, @types/qrcode, @types/react (+23 more)

### Community 7 - "Prueba de carga"
Cohesion: 0.08
Nodes (27): batchMs, call(), config, download(), dupMs, fmt(), J, login() (+19 more)

### Community 8 - "App de puerta (8)"
Cohesion: 0.11
Nodes (19): ApiError, AuthError, BatchResult, call(), NetworkError, ONLINE_TIMEOUT_MS, Snapshot, SyncPayload (+11 more)

### Community 9 - "Administración"
Cohesion: 0.23
Nodes (26): withTenant(), addCheckpoint(), addRate(), addSector(), addSession(), bad(), checkCapacity(), checkSessions() (+18 more)

### Community 10 - "Validación en puerta (10)"
Cohesion: 0.12
Nodes (23): checkpoint, checkpointSector, entry, eventSession, scanAttempt, checkIn(), CheckInInput, CheckInResult (+15 more)

### Community 11 - "Panel de taquilla (11)"
Cohesion: 0.25
Nodes (21): change(), emptyDraft(), holdersFor(), idempotencyKey(), Method, Person, picked(), Rate (+13 more)

### Community 12 - "App de puerta (12)"
Cohesion: 0.19
Nodes (5): ServerResult, GateConfig, fromBase64(), Gate, time()

### Community 13 - "API (13)"
Cohesion: 0.15
Nodes (17): loadConfig(), schema, createDb(), { db, pool }, config, { db, pool }, id, setup() (+9 more)

### Community 14 - "API (14)"
Cohesion: 0.14
Nodes (18): auth(), buildVenue(), call(), inFuture(), secrets, session(), world(), auth() (+10 more)

### Community 15 - "App de puerta (15)"
Cohesion: 0.16
Nodes (13): ScanBody, claims(), EVENT, FakeApi, GATE1, GATE2, GENERAL, SESSION (+5 more)

### Community 16 - "Venta (16)"
Cohesion: 0.13
Nodes (18): Tx, auditLog, order, payment, signingKey, ticketFor(), AuditEntry, Holder (+10 more)

### Community 17 - "Entradas y QR"
Cohesion: 0.21
Nodes (17): presence, refund, DomainError, bumpRevision(), lockEditable(), needReason(), reissueTicket(), renameTicket() (+9 more)

### Community 18 - "App de puerta (18)"
Cohesion: 0.23
Nodes (15): App(), Stage, httpApi(), Auth, clearAuth(), GateContext, loadAuth(), loadContext() (+7 more)

### Community 19 - "Grupo 19"
Cohesion: 0.11
Nodes (18): devDependencies, @biomejs/biome, typescript, vitest, engines, node, vitest, name (+10 more)

### Community 20 - "Plan (20)"
Cohesion: 0.15
Nodes (16): Panel de taquilla y soporte (apps/backoffice), App de puerta PWA (apps/door), Ícono de la app de puerta, Workflow CI (GitHub Actions), PLAN.md: plan de ejecución del sistema de venta y acceso, Clave de firma por organizador, Estructura del monorepo (pnpm workspaces), Facturación electrónica (SIFEN / e-Kuatia) (+8 more)

### Community 21 - "Plan (21)"
Cohesion: 0.21
Nodes (14): UUID v7 generados por la aplicación, Guion del ensayo (filas A a Q), Anulación con motivo (nada se borra), App de puerta offline-first (PWA), Conflictos offline, Fase 1: MVP para evento piloto (1.000 a 5.000 personas), Módulo access (validación, sincronización, conflictos), Módulo tickets (emisión, firma, anulación, reemplazo) (+6 more)

### Community 22 - "API (22)"
Cohesion: 0.28
Nodes (12): auth(), buyer, get(), loginAs(), openShift(), post(), sale(), saleBody() (+4 more)

### Community 23 - "Reportes"
Cohesion: 0.28
Nodes (12): cashCsv(), cashReport(), CashRow, cell(), eventAndSession(), eventReport, liveStats, num() (+4 more)

### Community 24 - "Grupo 24"
Cohesion: 0.15
Nodes (12): files, includes, formatter, indentStyle, indentWidth, lineWidth, quoteStyle, javascript (+4 more)

### Community 25 - "Grupo 25"
Cohesion: 0.15
Nodes (12): compilerOptions, esModuleInterop, isolatedModules, lib, module, moduleResolution, noEmit, noUncheckedIndexedAccess (+4 more)

### Community 26 - "Caja"
Cohesion: 0.24
Nodes (11): buildApp(), cashShift, gateContext, closeShift(), currentShift(), openShift(), ShiftReport, ShiftSummary (+3 more)

### Community 27 - "Contratos compartidos (27)"
Cohesion: 0.18
Nodes (10): dependencies, zod, exports, zod, name, private, scripts, typecheck (+2 more)

### Community 28 - "Venta (28)"
Cohesion: 0.31
Nodes (7): person(), saleFor(), soldOf(), drizzle-orm, ref_drizzle_orm_node_postgres, uuidv7, ref_vitest

### Community 29 - "Identidad y sesiones"
Cohesion: 0.33
Nodes (9): asApp(), ARGON, authenticate(), fakeHash(), hashSecret(), login(), LookupRow, sha256() (+1 more)

### Community 31 - "Documentación (31)"
Cohesion: 0.36
Nodes (10): ADR 0001: Monolito modular y garantías en la base, docker-compose.yml (entorno local de desarrollo), Servicio api (Fastify), Servicio db (PostgreSQL 18), Servicio migrate (migraciones SQL), PostgreSQL 16+ (base central), README del repositorio, API v1 (REST /v1) (+2 more)

### Community 32 - "App de puerta (32)"
Cohesion: 0.39
Nodes (7): Tone, login(), beep(), feedback(), unlockAudio(), Login(), submit()

### Community 33 - "Plan (33)"
Cohesion: 0.22
Nodes (9): Auditoría de solo inserción, Monolito modular (ADR 0001), Auditoría inmutable, Módulo audit (registro inmutable), Módulo cashier (turnos, arqueos, devoluciones), Módulo identity (usuarios, roles, sesiones, dispositivos), Monolito modular (PLAN 4A), Roles del sistema (7) (+1 more)

### Community 34 - "Validación en puerta (34)"
Cohesion: 0.43
Nodes (7): eventSector, changes(), context(), payload(), snapshot, SyncPayload, SyncTicket

### Community 35 - "Documentación (35)"
Cohesion: 0.25
Nodes (8): Cupo atómico (CHECK sold <= quota + UPDATE condicional), Garantías en la base, Row Level Security por organizador, Un ingreso por entrada y sesión, withTenant, Aislamiento entre organizadores, Límite de entradas por documento, Módulo sales (órdenes, cupos, cortesías)

### Community 36 - "Documentación (36)"
Cohesion: 0.25
Nodes (8): CARGA.md: resultados de prueba de carga, Escaneos sostenidos (~280/s con un proceso), Hallazgo: margen OVERLAP_MS de 30 s a 5 s, Prueba de carga (50.000 entradas), Abonos y re-ingreso, Dimensionamiento de puertas (carriles), Control en dos niveles (predio y zona), Fase 2: Listo para estadio (10.000 a 50.000)

### Community 37 - "API (37)"
Cohesion: 0.33
Nodes (4): config, { db, pool }, keyStoreFromFile(), ref_node_fs

### Community 38 - "Panel de taquilla (38)"
Cohesion: 0.29
Nodes (6): compilerOptions, jsx, types, extends, include, ../../tsconfig.base.json

### Community 39 - "App de puerta (39)"
Cohesion: 0.29
Nodes (6): compilerOptions, jsx, types, extends, include, ../../tsconfig.base.json

### Community 40 - "API (40)"
Cohesion: 0.33
Nodes (5): compilerOptions, types, extends, include, ../../tsconfig.base.json

### Community 41 - "App de puerta (41)"
Cohesion: 0.33
Nodes (3): useCamera(), Scanner(), jsqr

### Community 42 - "Documentación (42)"
Cohesion: 0.40
Nodes (6): PILOTO.md: guía del piloto con celulares reales, Acceso desde celulares por red local (HOST=IP), Certificado raíz de Caddy (instalación en celulares), Servicio web (Caddy HTTPS: panel, puerta y API), Caddy con HTTPS (certificado local mkcert o dominio real), Ensayo de campo con celulares reales

### Community 43 - "Contratos compartidos (43)"
Cohesion: 0.50
Nodes (3): extends, include, ../../tsconfig.base.json

### Community 44 - "Firma del QR (44)"
Cohesion: 0.50
Nodes (3): extends, include, ../../tsconfig.base.json

## Ambiguous Edges - Review These
- `Workflow CI (GitHub Actions)` → `docker-compose.yml (entorno local de desarrollo)`  [AMBIGUOUS]
  .github/workflows/ci.yml · relation: conceptually_related_to
- `Panel de taquilla y soporte (apps/backoffice)` → `Stack frontend (React + Vite; Tailwind y shadcn previstos)`  [AMBIGUOUS]
  apps/backoffice/index.html · relation: conceptually_related_to

## Knowledge Gaps
- **291 isolated node(s):** `name`, `version`, `private`, `type`, `dev` (+286 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 333 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What is the exact relationship between `Workflow CI (GitHub Actions)` and `docker-compose.yml (entorno local de desarrollo)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **What is the exact relationship between `Panel de taquilla y soporte (apps/backoffice)` and `Stack frontend (React + Vite; Tailwind y shadcn previstos)`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **Why does `Módulo access (validación, sincronización, conflictos)` connect `Plan (21)` to `Plan (33)`, `Validación en puerta (34)`?**
  _High betweenness centrality (0.105) - this node is a cross-community bridge._
- **Why does `api()` connect `Panel de taquilla (0)` to `Panel de taquilla (11)`, `App de puerta (15)`?**
  _High betweenness centrality (0.103) - this node is a cross-community bridge._
- **Why does `Monolito modular (PLAN 4A)` connect `Plan (33)` to `Documentación (35)`, `Plan (20)`, `Plan (21)`?**
  _High betweenness centrality (0.070) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `api()` (e.g. with `gate.test.ts` and `setup()`) actually correct?**
  _`api()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `name`, `version`, `private` to the rest of the system?**
  _291 weakly-connected nodes found - possible documentation gaps or missing edges._