# ETL Pipeline: Complete Technical Reference

This document provides a comprehensive technical reference for the ETL pipeline architecture, implementation, and operational details.

---

## 🎯 Core Principles

### 1. Idempotency Mechanics

**What it means**: Running the pipeline multiple times with the same data produces identical results.

**How it works**:
- Each row generates a SHA-256 hash of EMR-owned fields
- Hash is stored in `source_hash` column
- On merge: Compare staging hash vs warehouse hash
  - **Same hash** → Skip (no changes, idempotent)
  - **Different hash** → Update (changes detected)
  - **New record** → Insert

**Example**:
```typescript
// First run: Insert new caregiver
hash = sha256({caregiver_id: "CG001", email: "john@example.com", ...})
→ Insert into warehouse

// Second run (same data): Hash matches
hash = sha256({caregiver_id: "CG001", email: "john@example.com", ...})
→ Skip (idempotent - no duplicate)

// Third run (email changed): Hash differs
hash = sha256({caregiver_id: "CG001", email: "john.new@example.com", ...})
→ Update only changed fields
```


---

### 2. Race Condition Avoidance

**What it means**: Prevent data corruption when multiple processes try to write simultaneously.

**How it works**:
- **Single writer principle**: Only one merge job runs at a time
- **Staging isolation**: Staging tables are separate from warehouse
- **Hash-based change detection**: Prevents conflicts even if two processes run
- **FK safety**: Caregivers merged before visits (dependency order)

**Example**:
```
Process A: Reads staging → Merges caregivers
Process B: Reads staging → Merges caregivers (same data)
→ Both check hash, both see same hash → Only one updates (idempotent)
```


---

### 3. Ownership Semantics

**What it means**: Which system "owns" which fields - who can mutate them.

**Field Ownership Table**:

| Field Category | Owner | Notes |
|---------------|-------|-------|
| Caregiver demographics (name, email, phone) | EMR | Never overwritten |
| Raw clock times (clock_in_actual_datetime, clock_out_actual_datetime) | EMR | Only enriched, never changed |
| Derived duration (duration_minutes) | Zingage ETL | Computed in warehouse |
| Reliability flags (is_late_start, is_missing_clock_out) | Zingage ETL | Derived fields |
| Aggregations (caregiver_daily_hours) | Zingage ETL | Downstream only |

**How it works**:
- EMR fields stored in warehouse exactly as received
- Zingage fields computed and stored separately
- Never write derived values back to EMR fields
- `inferred` boolean marks when data is imputed


---

### 4. Time-Decay Freshness

**What it means**: Data freshness isn't binary - it decays based on use case.

**SLA Requirements**:

| Use Case | Requirement | Status |
|----------|-------------|--------|
| Caregiver app UX | ≤ 5-15 mins stale OK | Fresh |
| Ops dashboard | Hourly budget | Stale |
| Payroll processing | Daily strict boundary | Critical |

**How it works**:
- Track `last_ingested_at`: When we last read CSV
- Track `last_transformed_at`: When we last ran ETL
- Track `source_max_timestamp`: Latest event in source data
- Calculate lags: `ingestion_lag_minutes`, `transform_lag_minutes`
- Set status: `fresh` (≤15m), `stale` (≤24h), `critical` (>24h)

**Example**:
```
Source CSV updated: 2026-04-15 10:00:00
Ingested at: 2026-04-15 10:05:00 (5 min lag - FRESH)
Transformed at: 2026-04-15 10:10:00 (10 min lag - FRESH)

If ingested at: 2026-04-15 11:30:00 (90 min lag - STALE)
If ingested at: 2026-04-16 11:00:00 (>24h lag - CRITICAL)
```


---

## 📊 Complete Pipeline Architecture

### Pipeline Flow Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. CSV Ingestion (Streaming)                                    │
│    → Normalizes CSV data                                         │
│    → Writes to: visits_staging, caregivers_staging              │
└─────────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 2. Deduplication (In-Place)                                     │
│    → detect_duplicate_caregivers: Removes exact/semantic dupes  │
│    → detect_duplicate_visits: Removes exact/overlapping dupes   │
│    → Modifies staging tables in-place (memory efficient)        │
│    → Logs duplicates to: caregiver_duplicates, visit_duplicates │
└─────────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 3. Merge to Warehouse (Split: Clean vs Anomalous)              │
│                                                                   │
│    ┌─────────────────────────────────────────┐                 │
│    │ 3a. Clean Records (No Anomalies)         │                 │
│    │    → Direct merge to warehouse           │                 │
│    │    → visits, caregivers tables           │                 │
│    └─────────────────────────────────────────┘                 │
│                                                                   │
│    ┌─────────────────────────────────────────┐                 │
│    │ 3b. Anomalous Records                    │                 │
│    │    → Logged to anomaly_log               │                 │
│    │    → NOT inserted to warehouse           │                 │
│    │    → Types: missing_foreign_key, etc.    │                 │
│    └─────────────────────────────────────────┘                 │
└─────────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 4. Anomaly Resolution (Background Job)                           │
│    → resolve_orphaned_visits: Attempts to resolve anomalies   │
│    → Uses strategies: parent_pattern, proximity, historical    │
│    → Assigns confidence scores (0-100%)                         │
│                                                                   │
│    ┌─────────────────────────────────────────┐                 │
│    │ 4a. Resolved (100% confidence)          │                 │
│    │    → Updates staging with resolved data  │                 │
│    │    → Flagged for re-merge                │                 │
│    └─────────────────────────────────────────┘                 │
│                                                                   │
│    ┌─────────────────────────────────────────┐                 │
│    │ 4b. Requires Review (50-99% confidence)  │                 │
│    │    → Logged to orphaned_visit_resolutions│                 │
│    │    → Flagged for manual review           │                 │
│    └─────────────────────────────────────────┘                 │
│                                                                   │
│    ┌─────────────────────────────────────────┐                 │
│    │ 4c. Unresolvable (<50% confidence)      │                 │
│    │    → Logged to unresolved_anomalies     │                 │
│    │    → Requires manual intervention        │                 │
│    └─────────────────────────────────────────┘                 │
└─────────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 5. Re-Merge Resolved Anomalies                                  │
│    → Resolved visits (from Step 4a) go back through merge      │
│    → Merged to warehouse WITH resolution metadata:             │
│      • was_resolved_from_anomaly = true                        │
│      • resolution_confidence = 100.0                           │
│      • resolution_strategy = 'parent_pattern_100pct'          │
│      • original_anomaly_type = 'missing_foreign_key'           │
│      • resolved_at = timestamp                                 │
└─────────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 6. Derived Metrics & Anomaly Checks                              │
│    → compute_daily_hours: Aggregates visit data                 │
│    → anomaly_checks: Logs data quality issues                   │
│    → update_freshness_status: Tracks pipeline freshness        │
└─────────────────────────────────────────────────────────────────┘
```

### ETL Job DAG (Directed Acyclic Graph)

```
1. ingest_csv_staging
   ↓
2. detect_duplicate_caregivers (depends on 1)
   ↓
3. detect_duplicate_visits (depends on 1)
   ↓
4. merge_caregivers (depends on 1, 2)
   ↓
5. merge_visits (first pass, depends on 1, 3, 4)
   ↓
6. resolve_orphaned_visits (depends on 5)
   ↓
7. merge_visits (re-merge with resolutions, depends on 6)
   ↓
8. compute_daily_hours (depends on 7)
   ↓
9. anomaly_checks (depends on 4, 7)
   ↓
10. freshness_status (depends on all)
```

**Why this order?**:
1. **Dimensions first** (caregivers): Facts (visits) need foreign keys
2. **Deduplication early**: Clean data before merge
3. **Facts second** (visits): Derived metrics need fact data
4. **Resolution before re-merge**: Fix anomalies, then re-process
5. **Aggregates third** (daily_hours): Computed from facts
6. **Quality checks fourth** (anomalies): After all data is loaded
7. **Freshness last** (status): Final step to update SLAs


---

## 🔄 How Merges Work: Record Identification & Actions

### Two-Step Process: Identity + Change Detection

The merge process uses a two-step approach to determine what action to take for each record:

1. **Primary Key Lookup** (`carelog_id` for visits, `caregiver_id` for caregivers)
   - Used to identify if a record **already exists** in the warehouse
   - `carelog_id` is the PRIMARY KEY (unique identifier for each visit)
   - `caregiver_id` is the PRIMARY KEY (unique identifier for each caregiver)

2. **Hash Comparison** (`source_hash`)
   - Used to detect if the **data has changed** for an existing record
   - Hash is computed from EMR-owned fields (e.g., start_datetime, duration, etc.)
   - If hash matches → data unchanged → skip
   - If hash differs → data changed → update

### Example Flow

```
Visit from staging: carelog_id = "12345", start_datetime = "2024-01-01 10:00"

Step 1: Lookup by PRIMARY KEY
  ├─ Query: SELECT source_hash FROM visits WHERE carelog_id = '12345'
  │
  ├─ Result: NOT FOUND
  │  └─ Action: INSERT (new record)
  │
  └─ Result: FOUND (e.g., stored_hash = "abc123")
     │
     Step 2: Compare hashes
     ├─ Compute new hash from staging data
     ├─ new_hash = "abc123" (matches stored_hash)
     │  └─ Action: SKIP (data unchanged)
     └─ new_hash = "xyz789" (differs from stored_hash)
        └─ Action: UPDATE (data changed)
```

### What Each Action Means

**1. INSERT (New Record)**
- **When**: Record doesn't exist in the warehouse table yet
- **Condition**: `existingHash === undefined`
- **Action**: Creates a new row in the warehouse table
- **Example**: First time processing a caregiver or visit

**2. UPDATE (Changed Record)**
- **When**: Record exists in warehouse BUT the source data has changed
- **Condition**: `existingHash !== sourceHash` (hashes don't match)
- **Action**: Updates the existing row with new data
- **Example**: Caregiver's email changed, visit's duration was corrected

**3. SKIP (Unchanged Record - Idempotent)**
- **When**: Record exists in warehouse AND source data hasn't changed
- **Condition**: `existingHash === sourceHash` (hashes match)
- **Action**: Skips processing (no database write)
- **Why**: This is **idempotent behavior** - safe to re-run without corrupting data
- **Example**: Running the pipeline twice on the same data → most records will be skipped

**4. ORPHAN (Data Quality Issue)**
- **When**: Visit references a `caregiver_id` that doesn't exist in the `caregivers` table
- **Condition**: `caregiver_id NOT IN validCaregiverSet`
- **Action**: 
  - Does NOT insert into `visits` table (would violate foreign key constraint)
  - Logs to `anomaly_log` table for data quality tracking
  - Counts as "orphaned" but doesn't affect insert/update/skip counts
- **Why**: Prevents foreign key violations and tracks data quality issues

### Decision Flow for Visits

```
For each visit in staging:
  ├─ Is caregiver_id missing or invalid? 
  │  └─ YES → ORPHAN (log to anomaly_log, skip processing)
  │
  └─ NO → Check if visit exists in warehouse:
     ├─ Doesn't exist → INSERT
     ├─ Exists but hash changed → UPDATE
     └─ Exists and hash matches → SKIP (idempotent)
```

### Decision Flow for Caregivers

```
For each caregiver in staging:
  └─ Check if caregiver exists in warehouse:
     ├─ Doesn't exist → INSERT
     ├─ Exists but hash changed → UPDATE
     └─ Exists and hash matches → SKIP (idempotent)
```

### Understanding Merge Results

When you see merge logs like:
```
Visits processed: 200,000
- 5 inserted: New visits not seen before
- 21,513 updated: Visits that existed but data changed (hash mismatch)
- 115,211 skipped: Visits that exist and haven't changed (hash match)
- 63,271 orphaned: Visits referencing non-existent caregivers
```

This means:
- **5 inserted**: First-time processing of these visits
- **21,513 updated**: Source data changed (e.g., clock times corrected, status updated)
- **115,211 skipped**: No changes detected (idempotent - safe to re-run)
- **63,271 orphaned**: Data quality issue - visits reference caregivers that don't exist

**Math check**: 5 + 21,513 + 115,211 + 63,271 = 200,000 ✓

### Why Orphaned Visits Occur

Orphaned visits occur when:
- Some visits reference `caregiver_id` values that don't exist in the caregiver CSV
- This could mean:
  - Caregiver records are missing from the source data
  - Caregiver IDs were mistyped/deleted
  - Data from different systems that aren't synchronized

**This is expected and handled correctly** - the pipeline:
1. ✅ Prevents foreign key violations (doesn't crash)
2. ✅ Logs orphaned visits to `anomaly_log` (tracks data quality)
3. ✅ Processes valid visits normally
4. ✅ Attempts to resolve orphaned visits via `resolve_orphaned_visits` job

---

## 🏗️ Table Architecture

### Staging Tables (Transient)

**`visits_staging`**: Raw normalized CSV data
**`caregivers_staging`**: Raw normalized CSV data

**Purpose**: Temporary storage for ingestion and deduplication
**Lifecycle**: Cleared/re-populated on each ETL run

### Deduplication Tracking Tables

**`visit_duplicates`**: Logs duplicate visit pairs
- `carelog_id_1`, `carelog_id_2`
- `duplicate_type`: 'exact_duplicate', 'overlapping', 'near_duplicate'
- `confidence_score`: 0-100
- `resolution_status`: 'auto_merged', 'manual_review', 'ignored'

**`caregiver_duplicates`**: Logs duplicate caregiver pairs
- `caregiver_id_1`, `caregiver_id_2`
- `duplicate_type`: 'exact_duplicate', 'same_email', 'same_phone', etc.
- `confidence_score`: 0-100
- `resolution_status`: 'auto_merged', 'manual_review', 'ignored'

**Purpose**: Audit trail of deduplication decisions

### Anomaly Staging Table

**`anomaly_log`**: All detected anomalies
- `entity_type`: 'caregiver' | 'visit'
- `entity_id`: The ID of the entity
- `issue_type`: 'missing_foreign_key', 'outlier_duration', etc.
- `severity`: 'warning' | 'error'
- `details`: JSON with context

**Purpose**: Staging table for anomalies before resolution
**Lifecycle**: Orphaned visits cleared on ingestion, warehouse anomalies persist

### Resolution Tracking Tables

**`orphaned_visit_resolutions`**: Tracks resolution attempts
- `carelog_id`: The orphaned visit
- `resolved_caregiver_id`: The resolved caregiver
- `resolution_strategy`: 'parent_pattern_100pct', 'proximity', 'historical'
- `confidence_score`: 0-100
- `resolution_status`: 'auto_resolved', 'requires_review', 'pending'

**Purpose**: Tracks resolution attempts and results

**`unresolved_anomalies`**: Final destination for unresolvable cases
- `entity_type`, `entity_id`
- `issue_type`
- `resolution_attempts`
- `requires_manual_review`: true

**Purpose**: Permanent record of unresolvable anomalies

### Warehouse Tables (Final Destination)

**`visits`**: Final visit data with resolution metadata
- All EMR fields + Zingage-derived fields
- **Resolution metadata**:
  - `was_resolved_from_anomaly`: boolean
  - `resolution_confidence`: 0-100 (null = no anomaly)
  - `resolution_strategy`: string (null = no anomaly)
  - `original_anomaly_type`: string (null = no anomaly)
  - `resolved_at`: timestamp (null = no anomaly)

**`caregivers`**: Final caregiver data (similar metadata fields)

**Purpose**: Queryable data warehouse with full transparency

### Derived Tables (Computed)

**`caregiver_daily_hours`**: Aggregated hours per caregiver per date
- PK: `(caregiver_id, date)` composite unique
- FK: `caregiver_id` → `caregivers.caregiver_id`
- Fields: `caregiver_id`, `date`, `total_minutes`, `total_hours`, `visit_count`
- Computed by: `compute_daily_hours()` job
- Lifecycle: Truncated and rebuilt on each run

### Metadata Tables

**`freshness_metadata`**: Freshness tracking
- `source_name`, `last_ingested_at`, `last_transformed_at`, `freshness_status`

---

## 🔧 Key Technologies

### Knex.js

**What it is**: SQL query builder for Node.js

**Why we use it**:
1. **Database migrations**: Version-controlled schema changes via `migrations/` folder
2. **Query safety**: Prevents SQL injection and provides type checking
3. **Connection pooling**: Efficient database connections
4. **Portability**: Can switch databases without rewriting queries

**Usage**:
```typescript
// In migrations/001_create_staging_tables.ts
await knex.schema.createTable('caregivers_staging', (table) => {
  table.string('caregiver_id', 255).notNullable();
  // ...
});

// In ETL jobs
const records = await db('caregivers').select('*').where('status', 'active');
```

**Configuration**: `knexfile.js` defines database connection settings

### Jest

**What it is**: JavaScript testing framework by Facebook

**Why we use it**:
1. **Test automation**: Run tests automatically in CI/CD
2. **Test scripts**: Already configured in `package.json`
3. **Future testing**: Framework ready for adding tests

**Configuration**: `jest.config.js` tells Jest where to find tests, how to compile TypeScript, and module name mapping (`@lib/*`, `@etl/*`)

### pgAdmin

**What it is**: Web-based administration tool for PostgreSQL databases

**Why we use it**:
1. **Visual database browser**: See tables, data, and relationships
2. **SQL query editor**: Run SQL queries directly
3. **Schema visualization**: Understand database structure
4. **No command line needed**: User-friendly GUI

**Access**:
- URL: `http://localhost:5050`
- Email: `admin@zingage.com`
- Password: `admin`

---

## 🎯 Key Design Decisions

### 1. Deduplication: In-Place vs Separate Table

**Decision**: **In-Place** (modifies staging tables directly)

**Rationale**:
- ✅ Memory efficient (no duplicate staging tables)
- ✅ Simpler architecture (one staging table per entity)
- ✅ Faster processing (no data copying)
- ✅ Clear audit trail in `visit_duplicates` table

**Alternative Considered**: Separate "clean" staging table
- ❌ Doubles memory usage
- ❌ Requires data copying
- ❌ More complex to maintain

### 2. Anomaly Resolution: Staging vs Direct Warehouse Insert

**Decision**: **Update Staging → Re-Merge**

**Rationale**:
- ✅ Consistent with normal merge flow
- ✅ Reuses existing hash/idempotency logic
- ✅ Maintains traceability through `orphaned_visit_resolutions`
- ✅ Allows confidence metadata to be added during merge

**Alternative Considered**: Direct warehouse insert
- ❌ Bypasses merge logic
- ❌ Harder to track changes
- ❌ Duplicates merge logic

### 3. Confidence Metadata: In Warehouse vs Separate Table

**Decision**: **In Warehouse Tables** (as columns)

**Rationale**:
- ✅ Enables efficient querying by confidence level
- ✅ No JOINs needed for basic filtering
- ✅ Transparent to end users
- ✅ Indexed for performance

**Alternative Considered**: Separate metadata table
- ❌ Requires JOINs for every query
- ❌ More complex queries
- ❌ Less transparent

---

## 📊 Query Patterns

### Query Only High-Confidence Data (100%)

```sql
SELECT * FROM visits
WHERE was_resolved_from_anomaly = false
   OR resolution_confidence = 100.0;
```

### Query Data Without Specific Anomaly Types

```sql
SELECT * FROM visits
WHERE original_anomaly_type IS NULL
   OR original_anomaly_type != 'missing_foreign_key';
```

### Query by Confidence Level

```sql
-- Only 100% confident data
SELECT * FROM visits
WHERE resolution_confidence IS NULL OR resolution_confidence = 100.0;

-- Include 80%+ confident data
SELECT * FROM visits
WHERE resolution_confidence IS NULL OR resolution_confidence >= 80.0;

-- Include all resolved data (50%+)
SELECT * FROM visits
WHERE resolution_confidence IS NULL OR resolution_confidence >= 50.0;
```

### Query Resolved Anomalies

```sql
SELECT 
  v.*,
  ovr.resolution_strategy,
  ovr.resolution_confidence,
  ovr.notes
FROM visits v
JOIN orphaned_visit_resolutions ovr ON v.carelog_id = ovr.carelog_id
WHERE v.was_resolved_from_anomaly = true;
```

### Query Unresolvable Anomalies

```sql
SELECT * FROM unresolved_anomalies
WHERE entity_type = 'visit'
ORDER BY created_at DESC;
```

---

## ✅ Validation Checks

### 1. Duplicate Detection Validation

**Check**: After deduplication, verify no duplicates remain in orphaned visits

```sql
-- Should return 0
SELECT COUNT(*) FROM visit_duplicates vd
JOIN anomaly_log a ON (vd.carelog_id_1 = a.entity_id OR vd.carelog_id_2 = a.entity_id)
WHERE a.issue_type = 'missing_foreign_key';
```

**Action**: If > 0, deduplication logic needs review

### 2. Resolution Completeness

**Check**: All resolved anomalies should be in warehouse

```sql
-- Should return 0 (all resolved visits should be in warehouse)
SELECT COUNT(*) FROM orphaned_visit_resolutions ovr
LEFT JOIN visits v ON ovr.carelog_id = v.carelog_id
WHERE ovr.resolution_status = 'auto_resolved'
  AND v.carelog_id IS NULL;
```

**Action**: If > 0, re-merge may have failed

### 3. Anomaly Traceability

**Check**: All warehouse visits with resolution metadata should have resolution record

```sql
-- Should return 0
SELECT COUNT(*) FROM visits v
LEFT JOIN orphaned_visit_resolutions ovr ON v.carelog_id = ovr.carelog_id
WHERE v.was_resolved_from_anomaly = true
  AND ovr.carelog_id IS NULL;
```

**Action**: If > 0, metadata may be inconsistent

### 4. Verify Orphaned Visits Count

**Check**: Orphaned count from merge logs should match anomaly_log

```sql
SELECT 
  issue_type,
  COUNT(*) as count
FROM anomaly_log
WHERE issue_type = 'missing_foreign_key'
GROUP BY issue_type;
```

**Action**: This should match your orphaned count from merge logs

---

## 📁 File Structure

```
/
├── migrations/          # Database schema versions (Knex)
│   ├── 001_create_staging_tables.ts
│   ├── 002_create_warehouse_tables.ts
│   └── ...
├── src/
│   ├── etl/
│   │   ├── jobs/       # Individual ETL jobs
│   │   │   ├── ingest_csv_staging.ts
│   │   │   ├── detect_duplicate_caregivers.ts
│   │   │   ├── detect_duplicate_visits.ts
│   │   │   ├── merge_caregivers.ts
│   │   │   ├── merge_visits.ts
│   │   │   ├── resolve_orphaned_visits.ts
│   │   │   ├── compute_daily_hours.ts
│   │   │   ├── anomaly_checks.ts
│   │   │   └── freshness_status.ts
│   │   └── orchestrator.ts  # Runs jobs in order
│   └── lib/            # Shared utilities (db, logger, hash, types)
├── data/               # CSV input files (or root directory)
├── docker-compose.yml  # Docker services (Postgres, pgAdmin, ETL)
└── knexfile.js         # Knex configuration
```

---

## 🔄 Complete Pipeline Execution

### Running the Full Pipeline

```bash
npm run etl:full
```

**What happens**:

1. **Ingest**: CSV → staging tables
   - Reads `caregiver_data_20250415_sanitized.csv`
   - Reads `carelog_data_20250415_sanitized.csv`
   - Inserts raw data into staging

2. **Deduplicate**: Remove exact and semantic duplicates
   - Detects duplicate caregivers (exact + semantic)
   - Detects duplicate visits (exact + overlapping)
   - Auto-removes high-confidence duplicates from staging
   - Logs to duplicate tracking tables

3. **Merge Caregivers**: Staging → warehouse
   - For each staging record:
     - Generate hash
     - Check if exists
     - Insert or update based on hash

4. **Merge Visits (first pass)**: Staging → warehouse
   - For each staging record:
     - Generate hash of EMR fields
     - Compute derived fields (duration, flags)
     - Insert or update based on hash
     - Log orphaned visits to `anomaly_log`

5. **Resolve Orphaned Visits**: Attempt resolution
   - Reads orphaned visits from `anomaly_log`
   - Applies resolution strategies (parent pattern, proximity, historical)
   - Updates `visits_staging` with resolved `caregiver_id`
   - Logs to `orphaned_visit_resolutions` table

6. **Re-Merge Visits**: Apply resolutions
   - Re-merges visits with resolved `caregiver_id`
   - Adds resolution metadata to warehouse

7. **Compute Daily Hours**: Warehouse → derived table
   - Aggregate visits by caregiver and date
   - Store in `caregiver_daily_hours`

8. **Anomaly Checks**: Scan warehouse
   - Find orphan visits, bad durations, missing clock-outs
   - Log to `anomaly_log` (don't corrupt data)

9. **Freshness Status**: Update metadata
   - Calculate ingestion/transform lag
   - Set freshness status

---

## 📊 Data Flow Example

1. **CSV File**: `carelog_data_20250415_sanitized.csv`
   ```
   carelog_id,caregiver_id,start_datetime,clock_in_actual_datetime,...
   abc123,cg001,2026-04-08 09:00:00,2026-04-08 09:05:00,...
   ```

2. **Staging Table**: `visits_staging`
   - Raw CSV data inserted as-is
   - Temporary table (cleared each run)

3. **Warehouse Table**: `visits`
   - EMR fields: `carelog_id`, `caregiver_id`, `start_datetime`, `clock_in_actual_datetime`
   - Zingage fields: `duration_minutes`, `is_late_start`, `is_missing_clock_out`
   - Hash: `source_hash` for change detection

4. **Derived Table**: `caregiver_daily_hours`
   - Aggregated: Total hours per caregiver per date

---

## 📚 Current Pipeline Implementation

### ✅ Matches Formal Architecture

1. **Streaming Ingestion** → `ingest_csv_staging.ts`
2. **Deduplication** → `detect_duplicate_caregivers.ts`, `detect_duplicate_visits.ts`
3. **Split Merge** → `merge_caregivers.ts`, `merge_visits.ts` (clean → warehouse, anomalies → `anomaly_log`)
4. **Resolution** → `resolve_orphaned_visits.ts`
5. **Re-Merge** → `merge_visits.ts` (picks up resolved visits with metadata)
6. **Derived Metrics** → `compute_daily_hours.ts`, `anomaly_checks.ts`
7. **Freshness** → `freshness_status.ts`

### Summary

The pipeline fully implements the formal architecture:

- ✅ **Transparent**: All data includes confidence/anomaly metadata
- ✅ **Traceable**: Full audit trail from staging → resolution → warehouse
- ✅ **Queryable**: Can filter by confidence level, anomaly type, resolution status
- ✅ **Validated**: Checks ensure deduplication and resolution are working correctly
- ✅ **Formalized**: Clear separation of staging, anomaly resolution, and warehouse
- ✅ **Idempotent**: Safe to re-run without creating duplicates
- ✅ **Race-safe**: Single-writer merges prevent conflicts

---

**Last Updated**: 2025-01-XX
**Version**: 1.0.0

