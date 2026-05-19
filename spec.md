# InstrumentDatabase — Technical Specification

## 1. Overview

### Background

Plant and process control systems rely on a large number of field instruments — pressure transmitters, level gauges, temperature sensors, flow meters, and analysers — to monitor and control critical processes. Every instrument must be periodically calibrated, and the results of each calibration must be recorded to demonstrate compliance with safety, environmental, and regulatory requirements.

Historically this has been done on paper calibration cards kept in a binder in the control room. The binder is often out of date, cards get lost, and a technician on a ladder in the field cannot easily consult or update a paper record. When an instrument is replaced or reconfigured, the change frequently goes unrecorded. Maintenance teams have no reliable way to see which instruments are overdue for calibration or which devices lack up-to-date documentation.

### Solution

InstrumentDatabase replaces paper calibration cards with a structured digital record running on one or more **Raspberry Pi edge nodes** deployed in the plant or control room. Each node operates independently and can serve engineers even without a connection to the rest of the network.

Every instrument is uniquely identified by its **KKS code** (Kraftwerk-Kennzeichensystem — the international power station equipment classification system), which encodes the instrument's position in the plant hierarchy: station → unit → system → equipment → component. Engineers navigate this hierarchy on the dashboard to locate any instrument quickly, then open its full technical data sheet: device type, manufacturer, part number, serial number, process range, accuracy limits, drawing references, and standing calibration notes.

Each instrument can have one or more signal **loops** — a transmitter output feeding the DCS (4–20 mA, 0–20 mA, 0–10 mA, 0–5 V, 1–5 V, or 0–10 V depending on the instrument), an independent local gauge, an HMI indication, a trip output. Each loop is calibrated independently. When a technician performs a calibration they open the digital calibration card for that loop, record as-found and as-left readings at five standard test points (0 %, 25 %, 50 %, 75 %, 100 % of range), enter the calibration equipment used (with certificate numbers), and submit. The card is stored permanently and never deleted.

Manufacturer manuals, instrument setting files, and a device photograph can be uploaded and stored alongside each instrument record, replacing the paper filing system and scattered network drives currently used.

Multiple Pi nodes synchronise their databases with each other over a Tailscale mesh VPN every 30 seconds, so a calibration recorded at one end of the facility is visible from any other node almost immediately. All significant actions are written to an append-only event log, synchronised across nodes, and exportable as CSV.

### Key Principles

- **Works offline** — each node is fully self-contained with its own SQLite database
- **No app required** — browser-based; runs on any phone, tablet, or laptop on the network
- **Accountability** — every calibration records who performed it and which test equipment was used
- **Resilient** — if one node goes offline, others continue operating and sync when it returns
- **Auditable** — calibration records and device data are never deleted; all history is preserved
- **Traceable** — all significant actions are written to an append-only event log, synchronised across nodes, and exportable as CSV

---

## 2. Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| Runtime | **Bun** v1.3+ | Native SQLite, fast startup, runs on Raspberry Pi |
| HTTP server | **Hono** v4 | Lightweight, runs directly under `Bun.serve()` |
| Database | **bun:sqlite** | Built into Bun, no compilation required |
| Authentication | **better-auth** v1.6 | Email/password, session cookies, `role` field on user |
| Frontend | **React** 19 + **React Router** v7 | SPA built with `bun build`, served as static files |
| Styling | **TailwindCSS** v4 | CSS-first config, compiled with `@tailwindcss/cli` |
| File storage | Gzip-compressed files in `data/uploads/` | Manuals, setting files, photos stored server-side |
| Mesh VPN | **Tailscale** | Connects all nodes over a secure peer-to-peer network |
| Node hardware | **Raspberry Pi** (3B+ or newer) | Each Pi is an independent edge node |
| Sync | Custom pull-based sync | Last-write-wins on `updatedAt`; 30-second interval |

### Why Bun + Hono instead of Next.js

Next.js with Bun was evaluated first but rejected because Turbopack (Next.js's bundler) compiles API routes into Node.js chunks, making Bun's built-in `bun:sqlite` module unavailable at runtime. Running Hono directly under `Bun.serve()` means the entire process — HTTP server, database, file handling, and sync loop — runs inside the Bun runtime where `bun:sqlite` works natively with no native add-ons or compilation required.

### File upload note

Uploaded files (manuals, setting files, photos) are stored on the node that receives the upload. File binaries are **not** synchronised between nodes — only the metadata row (filename, stored path, size) is synced. Engineers should upload documents to a designated primary node. This limitation may be addressed in a future version using a content-addressed file sync mechanism.

---

## 3. Node Architecture

### Single node

```
Engineer (browser — PC, tablet, or phone)
      │ WiFi or LAN
      ▼
Raspberry Pi
└── Bun process
    ├── Hono HTTP server  :3000
    ├── bun:sqlite        data/app.db
    ├── File store        data/uploads/
    └── Sync loop         every 30s
```

### Multi-node mesh

```
        Tailscale VPN (100.x.x.x)
        ┌──────────────────────────────────┐
        │                                  │
   Pi Node A                      Pi Node B
 (Control Room)                  (Field Office)
  100.x.x.1:3000                 100.x.x.2:3000
   app.db ◄──────── sync ────────► app.db
        │                                  │
   Pi Node C                      PC / Laptop
 (Maintenance Van)                (Engineering)
  100.x.x.3:3000                  Tailscale client
```

- Every node runs an identical copy of the application
- Nodes discover each other via the Tailscale local API and app-level `/api/ping` probing
- Each node pushes and pulls changes every 30 seconds
- User accounts are **per-node** — authentication is not synchronised between nodes

---

## 4. KKS Code Structure

KKS (Kraftwerk-Kennzeichensystem) is the international power station identification system used to uniquely locate every piece of plant equipment. All KKS parts are entered by the user when creating a device record. The assembled string is stored as a UNIQUE indexed column — no two instruments can share the same KKS.

The **Station, System Code, Equipment Unit Code, and Component Code** fields have pre-populated dropdown lists with standard descriptions to help engineers select the correct code without needing to memorise the full KKS catalogue.

| Field | Level | Example | Format |
|-------|-------|---------|--------|
| Station | Prefix | `THI` | 3 uppercase letters |
| Unit | Level 0 | `1` | 1 digit |
| System Code | Level 1 | `BBA` | 3 uppercase letters |
| System Number | Level 1 | `01` | 2 digits |
| Equipment Unit Code | Level 2 | `AP` | 2 uppercase letters |
| Equipment Number | Level 2 | `001` | 3 digits |
| Component Code | Level 3 | `EY` | 2 uppercase letters — optional |
| Component Number | Level 3 | `01` | 2 digits — optional |

**Assembly rule:** `{station}{unit}{system_code}{system_number}{equipment_unit_code}{equipment_number}[-{component_code}{component_number}]`

**Example:** `THI1BBA01AP001-EY01`

---

## 5. Data Model

### Auth tables (managed by better-auth)

`user`, `session`, `account`, `verification` — created automatically by better-auth on first run. The `user` table has an additional `role TEXT NOT NULL DEFAULT 'user'` column (values: `'user'` or `'admin'`). Auth tables are **not synchronised** between nodes.

---

### `devices` table _(primary instrument asset record)_

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `kks_station` | TEXT | Station prefix (e.g. `THI`) |
| `kks_unit` | TEXT | Unit digit (e.g. `1`) |
| `kks_system_code` | TEXT | System code (e.g. `BBA`) |
| `kks_system_number` | TEXT | System number (e.g. `01`) |
| `kks_equipment_code` | TEXT | Equipment unit code (e.g. `AP`) |
| `kks_equipment_number` | TEXT | Equipment number (e.g. `001`) |
| `kks_component_code` | TEXT | Component code (e.g. `EY`) — optional |
| `kks_component_number` | TEXT | Component number (e.g. `01`) — optional |
| `kks_full` | TEXT UNIQUE | Assembled full KKS string (indexed) |
| `alt_tag` | TEXT | Alternative or abbreviated tag number |
| `point_description` | TEXT NOT NULL | What this instrument does (point description) |
| `function` | TEXT | `'indication'` \| `'trip'` \| `'sis'` \| `'control'` |
| `device_type` | TEXT | `'level'` \| `'pressure'` \| `'temperature'` \| `'flow'` \| `'vibration'` \| `'position'` \| `'analyser'` \| `'other'` |
| `manufacturer` | TEXT | Device manufacturer name |
| `part_number` | TEXT | Manufacturer part or model number |
| `serial_number` | TEXT | Device serial number |
| `stores_number` | TEXT | Internal stores or inventory reference |
| `range_min` | REAL | Minimum process range value |
| `range_max` | REAL | Maximum process range value |
| `range_unit` | TEXT | Engineering unit — see dropdown list below |
| `accuracy_limit` | TEXT | `'1% of range'` \| `'5% of range'` \| `'1% of reading'` \| `'5% of reading'` |
| `criticality` | TEXT | `'A'` \| `'B'` \| `'C'` \| `'SIS'` \| `'SCE'` |
| `kpi` | INTEGER | `1` = Yes, `0` = No |
| `pecpr` | INTEGER | `1` = Yes, `0` = No |
| `location` | TEXT | Physical location description (building, level, panel reference) |
| `resource_consents` | TEXT | JSON array of resource consent numbers, e.g. `["RC-001","RC-002"]` |
| `drawing_numbers` | TEXT | JSON array of drawing or P&ID numbers |
| `calibration_notes` | TEXT | Standing memo on how to calibrate this device |
| `notes` | TEXT | General notes — cautions, access requirements, testing info |
| `photo_path` | TEXT | Relative path to the device photo in `data/uploads/` |
| `createdAt` | TEXT | Row creation timestamp |
| `updatedAt` | TEXT | Last modification timestamp — used by sync |
| `deletedAt` | TEXT | Soft-delete timestamp (NULL = active) |

**Range unit dropdown options:**
`bar` · `bar g` · `mbar` · `psi` · `kPa` · `MPa` · `°C` · `°F` · `K` · `%` · `% vol` · `m` · `mm` · `m³/h` · `l/h` · `l/min` · `t/h` · `kg/h` · `kg/min` · `Nm³/h` · `pH` · `mS/cm` · `µS/cm` · `ppm` · `rpm` · `kN` · `kW` · `MW` · `A` · `mA` · `V` · `kV` · `Hz` · `other`

---

### `loops` table _(signal loops per device — each is independently calibrated)_

A single instrument can produce more than one output signal. For example, a pressure transmitter may have a 4–20 mA output to the DCS (the transmitter loop), a separate 4–20 mA signal to a local indicator (the HMI loop), and a digital trip contact. Each loop is defined here and calibrated independently.

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `deviceId` | TEXT FK | → `devices.id` |
| `name` | TEXT NOT NULL | Loop name — standard: `'Transmitter'` \| `'HMI'` \| `'Gauge'` \| `'Trip'` \| `'Alarm'` \| `'Control'` — or custom text |
| `loopType` | TEXT | `'analogue'` \| `'digital'` |
| `outputSignal` | TEXT | Analogue: `'4-20mA'` \| `'0-10mA'` \| `'0-20mA'` \| `'1-5V'` \| `'0-5V'` \| `'0-10V'` \| `'Pulse'`; Digital: `'24VDC'` \| `'NAMUR'` \| `'Relay'` |
| `digitalLabel` | TEXT | Descriptive label for digital loops (e.g. `'High High Level'`) |
| `sortOrder` | INTEGER | Display order on the device page and calibration card |
| `createdAt` | TEXT | |
| `updatedAt` | TEXT | Used by sync |
| `deletedAt` | TEXT | Soft-delete |

---

### `calibration_records` table _(one record per loop per calibration event)_

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `deviceId` | TEXT FK | → `devices.id` |
| `loopId` | TEXT FK | → `loops.id` |
| `calibratedByName` | TEXT NOT NULL | Name of engineer performing the calibration |
| `calibratedById` | TEXT | FK → `user.id` (if logged in) |
| `calibrationDate` | TEXT NOT NULL | ISO date of calibration (e.g. `2025-06-15`) |
| `nextDueDate` | TEXT | Next calibration due date |
| `testEquipment` | TEXT | JSON array: `[{"number": "EQ-001", "calDate": "2025-01-15"}, ...]` |
| `readings` | TEXT | JSON object — as-found and as-left readings at each test point (see structure below) |
| `pass` | INTEGER | `1` = Pass, `0` = Fail |
| `notes` | TEXT | Notes specific to this calibration |
| `createdAt` | TEXT | |
| `updatedAt` | TEXT | Used by sync |
| `deletedAt` | TEXT | Soft-delete |

**Readings JSON structure:**

Test points default to 0 %, 25 %, 50 %, 75 %, 100 % of device range. For each test point the record stores the input value in engineering units, the expected output (calculated from the loop's signal type and device range), and the actual measured output. As-Found is recorded before any adjustment; As-Left is recorded after calibration.

```json
{
  "asFound": [
    { "percent": 0,   "input": 0.0,   "expected": 4.00,  "actual": 3.97 },
    { "percent": 25,  "input": 25.0,  "expected": 8.00,  "actual": 8.03 },
    { "percent": 50,  "input": 50.0,  "expected": 12.00, "actual": 12.02 },
    { "percent": 75,  "input": 75.0,  "expected": 16.00, "actual": 16.04 },
    { "percent": 100, "input": 100.0, "expected": 20.00, "actual": 20.01 }
  ],
  "asLeft": [
    { "percent": 0,   "input": 0.0,   "expected": 4.00,  "actual": 4.00 },
    { "percent": 25,  "input": 25.0,  "expected": 8.00,  "actual": 8.00 },
    { "percent": 50,  "input": 50.0,  "expected": 12.00, "actual": 12.00 },
    { "percent": 75,  "input": 75.0,  "expected": 16.00, "actual": 16.00 },
    { "percent": 100, "input": 100.0, "expected": 20.00, "actual": 20.00 }
  ]
}
```

**Pass/Fail determination:**
The accuracy limit from the device record is applied to each as-left test point. Any point where the deviation exceeds the limit is highlighted in red. The overall pass/fail is set automatically but can be overridden by the engineer.

| Accuracy limit | Allowable error at each point |
|----------------|-------------------------------|
| 1% of range | ±(range_max − range_min) × 0.01 |
| 5% of range | ±(range_max − range_min) × 0.05 |
| 1% of reading | ±actual_input × 0.01 |
| 5% of reading | ±actual_input × 0.05 |

---

### `device_files` table _(manuals, setting files, photos)_

File binaries are stored on disk in `data/uploads/`. Only the metadata row is synchronised between nodes.

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `deviceId` | TEXT FK | → `devices.id` |
| `fileType` | TEXT | `'manual'` \| `'setting_file'` \| `'photo'` |
| `originalName` | TEXT | Original filename as uploaded |
| `storedPath` | TEXT | Relative path inside `data/uploads/` |
| `sizeBytes` | INTEGER | File size in bytes |
| `uploadedByName` | TEXT | Name of the person who uploaded it |
| `uploadedById` | TEXT | FK → `user.id` |
| `createdAt` | TEXT | |
| `updatedAt` | TEXT | Used by sync |
| `deletedAt` | TEXT | Soft-delete |

Manuals and setting files are compressed (gzip) on upload. Photos are stored as-is (JPEG/PNG). The original filename is preserved in `originalName`; the stored filename is a nanoid with the appropriate extension.

---

### `event_log` table _(append-only audit journal)_

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `eventType` | TEXT | See event types below |
| `entityId` | TEXT | ID of the primary affected record |
| `entityType` | TEXT | `'device'` \| `'loop'` \| `'calibration'` \| `'file'` \| `'user'` \| `'db'` \| `'sync'` |
| `actorName` | TEXT | Name of the user, or `'system'` for automated events |
| `actorId` | TEXT | User ID if authenticated |
| `nodeId` | TEXT | `DEVICE_NAME` of the node where the event occurred |
| `detail` | TEXT | JSON blob with additional context |
| `createdAt` | TEXT | When the event occurred |
| `updatedAt` | TEXT | Always equal to `createdAt` — required for sync compatibility |

**Event types:** `'device_created'` · `'device_updated'` · `'device_deleted'` · `'device_decommissioned'` · `'loop_added'` · `'loop_updated'` · `'loop_deleted'` · `'calibration_recorded'` · `'calibration_deleted'` · `'assignment_created'` · `'assignment_deleted'` · `'file_uploaded'` · `'file_deleted'` · `'user_login'` · `'sync_completed'` · `'db_backup'` · `'db_restore'`

> The event log is **append-only** — entries are never modified after creation. Because `updatedAt` = `createdAt`, the sync system will only ever push new rows to peers; it will never overwrite an existing entry. This preserves the integrity of the audit trail across all nodes.

---

### `assignments` table _(work allocation)_

An admin can assign one or more loops (calibration tasks) to a registered user. Assignments give engineers a personal work list and allow the outage plan to be distributed across the team.

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `deviceId` | TEXT FK | → `devices.id` |
| `loopId` | TEXT FK | → `loops.id` — the specific loop to calibrate |
| `assignedToId` | TEXT FK | → `user.id` — the engineer responsible |
| `assignedToName` | TEXT | Denormalised name (in case user is later deleted) |
| `assignedById` | TEXT FK | → `user.id` — the admin who created the assignment |
| `assignedByName` | TEXT | Denormalised name |
| `dueDate` | TEXT | Optional target completion date |
| `status` | TEXT | `'pending'` \| `'complete'` — set to `'complete'` automatically when a calibration is recorded for this loop |
| `notes` | TEXT | Optional instruction note from the admin |
| `createdAt` | TEXT | |
| `updatedAt` | TEXT | Used by sync |
| `deletedAt` | TEXT | Soft-delete |

When a calibration record is submitted for a loop that has a `'pending'` assignment for the submitting user, the assignment `status` is automatically set to `'complete'`.

---

### `decommissioned_devices` table _(archival snapshot of replaced instruments)_

When a physical instrument is replaced at a functional location (KKS), an engineer snapshots the outgoing device's full record into this table before updating the `devices` record with the new instrument's details. The snapshot preserves the full history of what was installed at that location: manufacturer, serial number, range, calibration notes, and a reference to all calibration records that were performed against it.

The table is available to Engineers and Admins to view. Engineers can delete individual records from it (soft-delete propagates to all nodes via sync) — for example, to clear out entries for instruments that were long ago replaced and whose history is no longer relevant.

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid (new ID for this snapshot) |
| `originalDeviceId` | TEXT | The `id` from the `devices` table of the instrument being replaced |
| `kks_full` | TEXT | Full KKS of the functional location at time of decommission |
| `kks_station` | TEXT | |
| `kks_unit` | TEXT | |
| `kks_system_code` | TEXT | |
| `kks_system_number` | TEXT | |
| `kks_equipment_code` | TEXT | |
| `kks_equipment_number` | TEXT | |
| `kks_component_code` | TEXT | |
| `kks_component_number` | TEXT | |
| `alt_tag` | TEXT | |
| `point_description` | TEXT | |
| `function` | TEXT | |
| `device_type` | TEXT | |
| `manufacturer` | TEXT | |
| `part_number` | TEXT | |
| `serial_number` | TEXT | |
| `stores_number` | TEXT | |
| `range_min` | REAL | |
| `range_max` | REAL | |
| `range_unit` | TEXT | |
| `accuracy_limit` | TEXT | |
| `criticality` | TEXT | |
| `kpi` | INTEGER | |
| `pecpr` | INTEGER | |
| `location` | TEXT | |
| `resource_consents` | TEXT | |
| `drawing_numbers` | TEXT | |
| `calibration_notes` | TEXT | |
| `notes` | TEXT | |
| `decommissionedAt` | TEXT | ISO timestamp when decommissioned |
| `decommissionedById` | TEXT | FK → `user.id` |
| `decommissionedByName` | TEXT | Denormalised name |
| `reason` | TEXT | `'replaced'` \| `'damaged'` \| `'removed'` \| `'other'` — plus optional free-text detail |
| `reasonDetail` | TEXT | Free-text reason (e.g. "Failed element — replaced with Rosemount 3051") |
| `replacedByDeviceId` | TEXT | FK → `devices.id` of the new instrument (if already created) |
| `createdAt` | TEXT | When this snapshot was created |
| `updatedAt` | TEXT | Used by sync |
| `deletedAt` | TEXT | Soft-delete — set when an Engineer removes the record |

> Calibration records remain in the `calibration_records` table linked to `originalDeviceId`. They are not deleted when a device is decommissioned. The decommissioned entry and its `originalDeviceId` allow the full calibration history for the old instrument to be retrieved at any time.

---

### `peers` table _(sync infrastructure)_

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `ip` | TEXT UNIQUE | Tailscale IP (100.x.x.x) |
| `port` | INTEGER | Default 3000 |
| `name` | TEXT | Device name from `/api/ping` |
| `lastSeen` | TEXT | Last successful ping timestamp |
| `lastSync` | TEXT | Last successful sync timestamp |
| `createdAt` | TEXT | When this peer was first discovered |

### `sync_log` table _(sync infrastructure)_

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT PK | nanoid |
| `peerId` | TEXT FK | → `peers.id` |
| `tableName` | TEXT | Table being synced |
| `lastPullAt` | TEXT | Timestamp of last successful pull from this peer |
| `lastPushAt` | TEXT | Timestamp of last successful push to this peer |

---

## 6. User Roles

Three roles are defined. The `role` column on the `user` table holds `'user'`, `'engineer'`, or `'admin'`.

| Role | Capabilities |
|------|-------------|
| **User** | Browse KKS hierarchy and device list, view device data sheets and calibration history, record a calibration on any loop, download manuals and setting files, view their own assignments |
| **Engineer** | All User capabilities + decommission a device (snapshot to decommissioned table and update the live record with replacement details), view the decommissioned devices archive, delete records from the decommissioned archive, print calibration cards (individual, by system, or by station), assign calibration work to users |
| **Admin** | All Engineer capabilities + create/edit/delete instruments, add/edit/delete loops, upload/delete files, manage users, backup and restore database, export event log as CSV, manage peer nodes |

---

## 7. Application Pages

### Public (no login required)

| Route | Page | Description |
|-------|------|-------------|
| `/` | Login | Email + password sign-in |
| `/register` | Register | Create a new account |

### Protected (login required)

| Route | Page | Description |
|-------|------|-------------|
| `/dashboard` | Dashboard | KKS hierarchy drill-down: station → unit → system → instrument list |
| `/my-work` | My Work | Personal work list — loops assigned to the logged-in user, filterable by status (pending/complete) |
| `/devices` | Device List | Searchable, filterable flat list of all instruments |
| `/devices/new` | New Device | Create a new instrument record (admin only) |
| `/devices/:id` | Device Detail | Full data sheet, loop list with last calibration per loop, calibration history, attached files |
| `/devices/:id/edit` | Edit Device | Edit instrument metadata (admin only) |
| `/devices/:id/calibrate` | Calibration Card | Digital calibration card — select loop, enter readings, submit |

### Admin only

| Route | Page | Description |
|-------|------|-------------|
| `/decommissioned` | Decommissioned Devices | Archive of replaced instruments — Engineers and Admins; searchable by KKS, manufacturer, serial number; delete individual records | Engineer |
| `/assignments` | Assignments | View all assignments across all users; create, edit, and delete assignments | Engineer |
| `/users` | User Management | Add, edit role, reset password, delete users | Admin |
| `/peers` | Peers | View network nodes, trigger sync, add peers manually |
| `/admin/database` | Database Admin | Backup (ZIP includes `data/uploads/`), restore, clear |
| `/admin/events` | Event Log | Table view with filter by type/date/node, Export CSV button |

---

## 8. Calibration Workflow

### Browsing to a device

```
1. Engineer opens /dashboard
2. Clicks a station → expands to show units
3. Clicks a unit → expands to show systems
4. Clicks a system → shows the list of instruments in that system
5. Clicks an instrument → opens /devices/:id
6. Sees:
   - Full technical data sheet (KKS, type, manufacturer, range, accuracy, etc.)
   - Loop list — each loop shows name, signal type, last calibration date,
     and a "Record Calibration" button
   - Calibration history table (all past calibrations, newest first)
   - Attached files section (manuals, setting files, photo)
```

### Recording a calibration

```
1. Engineer clicks "Record Calibration" on the target loop
2. Page /devices/:id/calibrate?loop=<loopId> opens
3. Digital calibration card is displayed:
   ┌──────────────────────────────────────────────────────────┐
   │ KKS: THI1BBA01AP001-EY01                                 │
   │ Point: Cooling water inlet pressure — Transmitter loop   │
   │ Signal: 4-20 mA  Range: 0–10 bar  Accuracy: 1% of range │
   ├────────┬──────────┬──────────┬───────────┬───────────────┤
   │ % Span │ Input    │ Expected │ As-Found  │ As-Left       │
   │        │ (bar)    │ (mA)     │ (mA)      │ (mA)          │
   ├────────┼──────────┼──────────┼───────────┼───────────────┤
   │   0%   │  0.00    │  4.000   │           │               │
   │  25%   │  2.50    │  8.000   │           │               │
   │  50%   │  5.00    │ 12.000   │           │               │
   │  75%   │  7.50    │ 16.000   │           │               │
   │ 100%   │ 10.00    │ 20.000   │           │               │
   └────────┴──────────┴──────────┴───────────┴───────────────┘
   Test equipment:
     + Add equipment  [Equipment No.]  [Cal cert date]
   Calibrated by: ________________  Date: __________
   Next due date: __________
   Pass / Fail: [auto] (overridable)
   Notes: ________________________________________________
4. Engineer fills in As-Found column (readings before adjustment)
5. Engineer fills in As-Left column (readings after adjustment)
6. Adds test equipment — one or more rows of {equipment number, cal cert date}
7. Enters name (pre-filled from logged-in session) and calibration date
8. Submits → calibration_record inserted
9. Event logged: calibration_recorded
10. Page redirects to /devices/:id — new record at top of history
```

### Decommissioning a replaced instrument

When a physical instrument at a functional location is replaced, the KKS stays the same (it identifies the location, not the device). The outgoing instrument's data must be archived before the live record is updated with the new device's details.

```
1. Engineer opens /devices/:id (the instrument being replaced)
2. Clicks "Decommission this instrument"
3. A modal prompts:
   - Reason: [Replaced / Damaged / Removed / Other]
   - Detail: free-text (e.g. "Failed element — replaced with Rosemount 3051 S/N AB12345")
   - Replaced by: optional — search for or create the new device record
4. Engineer confirms
5. System:
   a. Copies the full device record into decommissioned_devices
      (originalDeviceId = devices.id, decommissionedAt = now, reason + detail)
   b. If a replacement device was specified: sets replacedByDeviceId
   c. The live devices record is then either:
      - Updated in place with the new instrument's details (same KKS, new manufacturer/
        serial number/part number), OR
      - Soft-deleted so a fresh record can be created at that KKS
   d. All calibration_records linked to originalDeviceId are preserved — they are not moved
      or deleted; they remain queryable via /decommissioned/:snapshotId/history
6. Event logged: device_decommissioned
7. Page navigates to /decommissioned — new entry visible at the top
```

**Viewing decommissioned instruments (/decommissioned):**
```
- Searchable/filterable table: KKS, point description, manufacturer, serial number,
  decommissioned date, decommissioned by, reason
- Click a row → expanded view showing full data sheet snapshot
- "View calibration history" → shows all calibration_records from originalDeviceId
- "Delete record" → soft-deletes the snapshot (propagates to all nodes via sync)
  Calibration records linked to originalDeviceId are NOT deleted — only the snapshot
```

### Printing blank calibration cards (for paper-based field work)

Engineers working during an outage may prefer to carry printed calibration cards, fill them in by hand in the field, and enter the results into the system afterwards. Cards are printed pre-populated with all fixed data (KKS, loop name, signal type, range, expected output values at each test point, accuracy limit) so the engineer only needs to write in the as-found and as-left readings, the test equipment details, and their name.

**Print scope options:**

```
Single loop card:
  /devices/:id/calibrate?loop=<loopId>&print=1
  → opens a print-optimised page for one loop

All loops on a device:
  /devices/:id/print
  → one card per loop, all on the same print job

All devices in a system:
  /print?station=THI&unit=1&system=BBA01
  → generates one card per loop across all instruments in that system

All devices at a station:
  /print?station=THI
  → complete card pack for the entire station outage
```

Each printed card includes:
- KKS code, point description, location
- Loop name, signal type, output range
- 5-row as-found / as-left table (pre-filled % span and input columns; expected output pre-calculated)
- Empty rows for test equipment (number + cal cert date)
- Calibrated by / date / next due date fields
- Pass / Fail checkbox
- Notes box
- Assigned to (name of assigned engineer, if an assignment exists)

The browser's built-in print dialog is used. No server-side PDF generation is required.

### Assignment workflow

```
Admin view (/assignments):
1. Admin opens /assignments
2. Sees all assignments grouped by engineer or by system
3. Clicks "New Assignment"
4. Selects device → selects loop → selects user → optionally sets due date and notes
5. Saves → assignment created with status: 'pending'
6. Event logged: assignment_created

Engineer view (/my-work):
1. Engineer logs in and opens /my-work
2. Sees their personal list: device KKS, point description, loop name, due date, status
3. Can filter: All / Pending / Complete
4. Clicks a loop → goes to /devices/:id/calibrate?loop=<loopId>
5. Submits calibration → assignment automatically marked 'complete'

Assignment completion from device page:
  - On /devices/:id, loops that are assigned to the current user
    are highlighted with the engineer's name and due date
  - "Record Calibration" button opens the calibration card as normal
  - Submitting the card closes the assignment
```

---

## 9. Sync Architecture

### Strategy

Pull-based, last-write-wins on `updatedAt`. No central server required.

### Synced tables

```ts
SYNC_TABLES = ["devices", "loops", "calibration_records", "device_files", "decommissioned_devices", "assignments", "event_log"];
```

The `event_log` table is append-only. Because `updatedAt` = `createdAt` for every entry, the sync system will only ever push new rows to peers — it will never overwrite an existing log entry. This preserves audit trail integrity across all nodes.

File binaries in `data/uploads/` are **not** synced between nodes — only the `device_files` metadata row is synced. Engineers should upload documents to a designated primary node.

### Cycle (every 30 seconds per peer)

```
For each known peer, for each table in SYNC_TABLES:
  1. GET /api/sync/pull?table=<table>&since=<lastPullAt>
     → receive rows modified since last pull
     → for each row: INSERT if new, UPDATE if peer's updatedAt is newer, skip if local is newer
     → update sync_log.lastPullAt

  2. SELECT * FROM <table> WHERE updatedAt > lastPushAt
     → POST /api/sync/push { table: '<table>', rows: [...] }
     → update sync_log.lastPushAt

  3. UPDATE peers SET lastSync = now
```

### Conflict resolution

Last-write-wins based on `updatedAt` ISO string comparison. Soft deletes (`deletedAt`) propagate via sync — records are never hard-deleted from synced tables.

### Device discovery

```
On startup + every 5 minutes:
  1. GET http://100.100.100.100/localapi/v0/status  (Tailscale local API)
     → list of peer Tailscale IPs
  2. For each IP: GET http://<ip>:3000/api/ping  (2s timeout)
     → if { ok: true } → add/update in peers table
```

Fallback: admin can manually add peers by IP on the `/peers` page.

---

## 10. API Routes

### Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET/POST | `/api/auth/**` | — | Handled by better-auth |

### Devices

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/devices` | User | List devices (filter: station, system, type, search text) |
| GET | `/api/devices/hierarchy` | User | KKS hierarchy grouped by station/unit/system for dashboard |
| POST | `/api/devices` | Admin | Create device |
| GET | `/api/devices/:id` | User | Device detail + loops + latest calibration per loop |
| PUT | `/api/devices/:id` | Admin | Update device metadata |
| DELETE | `/api/devices/:id` | Admin | Soft-delete device |

### Loops

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/devices/:id/loops` | User | List loops for a device |
| POST | `/api/devices/:id/loops` | Admin | Add a loop to a device |
| PUT | `/api/devices/:id/loops/:loopId` | Admin | Update loop definition |
| DELETE | `/api/devices/:id/loops/:loopId` | Admin | Remove loop (soft-delete) |

### Calibration Records

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/devices/:id/calibrations` | User | All calibration records for a device, newest first |
| POST | `/api/devices/:id/calibrations` | User | Record a new calibration |
| GET | `/api/calibrations/:id` | User | Single calibration record (full detail with readings) |
| DELETE | `/api/calibrations/:id` | Admin | Soft-delete a calibration record |

### Files

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/devices/:id/files` | User | List attached files |
| POST | `/api/devices/:id/files` | Admin | Upload file (multipart/form-data) |
| GET | `/api/files/:id/download` | User | Download file |
| DELETE | `/api/files/:id` | Admin | Soft-delete file metadata |

### Decommissioned Devices

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/decommissioned` | Engineer | List all decommissioned snapshots (filter: kks, station, system, reason) |
| GET | `/api/decommissioned/:id` | Engineer | Single snapshot — full data sheet |
| GET | `/api/decommissioned/:id/history` | Engineer | Calibration records for the original device |
| POST | `/api/devices/:id/decommission` | Engineer | Snapshot device to decommissioned table; accepts reason, detail, replacedByDeviceId |
| DELETE | `/api/decommissioned/:id` | Engineer | Soft-delete the snapshot record |

### Assignments

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/assignments` | User | List assignments — engineer/admin sees all, user sees only their own |
| POST | `/api/assignments` | Engineer | Create assignment (deviceId, loopId, assignedToId, dueDate, notes) |
| PUT | `/api/assignments/:id` | Engineer | Update assignment (reassign, change due date, notes) |
| DELETE | `/api/assignments/:id` | Engineer | Remove assignment (soft-delete) |

### Print

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/print/device/:id` | User | Return all loops + device data for a single-device print job |
| GET | `/api/print/system` | User | Return all devices + loops for a system (`?station=&unit=&system=`) |
| GET | `/api/print/station` | User | Return all devices + loops for a station (`?station=`) |

The print API routes return JSON; the client-side React page renders the calibration card layout and triggers `window.print()`. No server-side PDF rendering is needed.

### Event Log

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/events` | Admin | List events with filter (type, date range, node) |
| GET | `/api/events/export` | Admin | Download all matching events as CSV |

### Admin — Users

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/admin/users` | Admin | List users |
| POST | `/api/admin/users` | Admin | Create user |
| PUT | `/api/admin/users/:uid` | Admin | Update role or name |
| DELETE | `/api/admin/users/:uid` | Admin | Delete user |
| POST | `/api/admin/users/:uid/reset-password` | Admin | Reset password |

### Admin — Database

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/admin/db/backup` | Admin | Download ZIP of `data/app.db` + `data/uploads/` |
| POST | `/api/admin/db/restore` | Admin | Upload ZIP and restore |
| POST | `/api/admin/db/clear` | Admin | Clear all application data |

### Sync

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/ping` | None | Peer discovery probe — returns `{ ok: true, name: DEVICE_NAME }` |
| GET | `/api/sync/pull` | None | Return rows from a table modified since a given timestamp |
| POST | `/api/sync/push` | None | Accept rows from a peer |
| GET | `/api/sync/peers` | Admin | List known peers |
| POST | `/api/sync/peers` | Admin | Add peer manually |
| DELETE | `/api/sync/peers/:id` | Admin | Remove peer |
| POST | `/api/sync/discover` | Admin | Trigger Tailscale peer discovery now |
| POST | `/api/sync/now` | Admin | Trigger immediate sync with all peers |

---

## 11. Raspberry Pi Setup

### Hardware

- Raspberry Pi 3B+ or newer (Pi 4 recommended for production)
- MicroSD card, 16 GB minimum
- Power supply

### Software setup (once per Pi)

```bash
# 1. Install Bun
curl -fsSL https://bun.sh/install | bash

# 2. Install Tailscale
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# 3. Clone / copy the application
cd /home/pi
git clone <repo> instrument-app
cd instrument-app
bun install
bun scripts/init-db.ts
bun scripts/seed-admin.ts

# 4. Create environment config
cat > .env.local << EOF
DEVICE_NAME=Pi-ControlRoom
UPLOAD_DIR=data/uploads
EOF

# 5. Create upload directory
mkdir -p data/uploads

# 6. Build client
bun run build

# 7. Install as a systemd service
sudo systemctl enable instrument-app
sudo systemctl start instrument-app
```

### systemd service file `/etc/systemd/system/instrument-app.service`

```ini
[Unit]
Description=InstrumentDatabase
After=network.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/instrument-app
ExecStart=/home/pi/.bun/bin/bun server.ts
Restart=always
RestartSec=5
EnvironmentFile=/home/pi/instrument-app/.env.local

[Install]
WantedBy=multi-user.target
```

---

## 12. Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP server port |
| `DEVICE_NAME` | hostname | Node name shown to peers during sync discovery |
| `BETTER_AUTH_URL` | `http://localhost:3000` | Base URL for auth cookies |
| `BETTER_AUTH_TRUSTED_ORIGINS` | — | Comma-separated extra trusted origins |
| `UPLOAD_DIR` | `data/uploads` | Directory for uploaded files |

---

## 13. Reports

### Calibration Due Report

Lists all instruments where the most recent calibration on any loop has a `nextDueDate` in the past or within the next 30 days. Accessible from the dashboard.

Columns: KKS, Point Description, Loop Name, Last Calibration Date, Next Due Date, Days Overdue / Due In. Sorted by due date ascending (most overdue first). Print-optimised layout.

### Print Calibration Cards

Blank calibration cards can be printed at three scopes, all using the browser print dialog:

| Scope | How to access | Contents |
|-------|--------------|----------|
| Single loop | "Print" button on calibration card page | One card for that loop |
| All loops on a device | "Print all cards" on `/devices/:id` | One card per loop, sequential pages |
| All devices in a system | "Print system cards" on dashboard (system level) | One card per loop across all instruments in the system |
| All devices at a station | "Print station pack" on dashboard (station level) | Complete card pack for the entire station |

Each card is pre-populated with: KKS, point description, location, loop name, signal type, range, expected output at each test point, accuracy limit, and the name of the assigned engineer (if assigned). Engineers fill in only the as-found/as-left readings and test equipment details in the field.

### Calibration History Report

Full calibration history for a single device, opened from `/devices/:id`. Shows all loops and all calibration records in chronological order, with test equipment detail and as-found / as-left tables. Opens in a new browser tab for printing.

### Event Log Export

Available at `/admin/events`. The table supports filters by event type, date range, and node. The **Export CSV** button calls `GET /api/events/export` and downloads a CSV file of all matching events.

CSV columns: Date/Time, Event Type, Entity Type, Entity ID, Actor, Node, Detail.

The event log is **never modified** after creation — the export is always a complete, trustworthy audit record.

---

## 14. Development Workflow

### Start development server

```bash
# Terminal 1 — backend (hot reload on server file changes)
bun --hot server.ts

# Terminal 2 — rebuild frontend on source changes
bun build src/main.tsx --outdir public --target browser --watch

# Terminal 3 — rebuild CSS on change
bunx @tailwindcss/cli -i src/globals.css -o public/globals.css --watch
```

### Scripts

| Command | Description |
|---------|-------------|
| `bun run dev` | Start server with hot reload |
| `bun run build` | Build client JS + CSS |
| `bun run build:client` | Build JS only |
| `bun run build:css` | Build CSS only |
| `bun scripts/init-db.ts` | Create database tables |
| `bun scripts/seed-admin.ts` | Create default admin user |

### Default admin credentials

```
Email:    admin@admin.com
Password: Admin1234!
```

Change immediately after first login.
