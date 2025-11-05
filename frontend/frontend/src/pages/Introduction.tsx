import { useState } from "react";
import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";
import { TerminalBlock } from "@/components/TerminalBlock";
import { SQLBlock } from "@/components/SQLBlock";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

const Introduction = () => {
  const [isCleaning, setIsCleaning] = useState(false);
  const [cleanupLogs, setCleanupLogs] = useState<string[]>([]);
  const [cleanupSuccess, setCleanupSuccess] = useState<boolean | null>(null);

  const handleCleanup = async () => {
    if (!confirm('⚠️  WARNING: This will completely reset the system:\n- Stop and remove all Docker containers\n- Delete all Docker volumes\n- Drop all database tables\n- Recreate fresh schema\n\nThis action cannot be undone. Continue?')) {
      return;
    }

    setIsCleaning(true);
    setCleanupLogs([]);
    setCleanupSuccess(null);

    try {
      const response = await fetch('http://localhost:4000/api/system/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      const result = await response.json();
      setCleanupLogs(result.logs || []);
      setCleanupSuccess(result.success || false);
    } catch (error) {
      setCleanupLogs([`Error: ${error instanceof Error ? error.message : String(error)}`]);
      setCleanupSuccess(false);
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <NotebookShell 
      title="ETL Pipeline: An Interactive Journey" 
      description="Notebook walkthrough of a production-grade, idempotent, observable ETL system"
    >
      <BlockMarkdown>
        <h2>Welcome</h2>
        <p>
          This notebook stitches together the end-to-end journey: staging → merge, derived metrics, anomaly logging,
          freshness tracking, and interactive SQL. It mirrors exactly what the backend does when you run
          <code> npm run etl:full </code>.
        </p>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>System Cleanup</h2>
        <p>
          Reset the entire system to a clean state. This will:
        </p>
        <ul>
          <li>Stop and remove all Docker containers</li>
          <li>Delete all Docker volumes (postgres_data, pgadmin_data)</li>
          <li>Drop all database tables</li>
          <li>Recreate fresh schema via migrations</li>
        </ul>
        <p className="text-muted-foreground text-sm mt-2">
          ⚠️  <strong>Warning:</strong> This action cannot be undone. All data will be permanently deleted.
        </p>
        <div className="mt-4">
          <Button 
            onClick={handleCleanup} 
            disabled={isCleaning}
            variant="destructive"
            className="w-full sm:w-auto"
          >
            {isCleaning ? 'Cleaning up...' : '🗑️ Full System Cleanup'}
          </Button>
        </div>
        {cleanupLogs.length > 0 && (
          <div className="mt-4">
            <Alert variant={cleanupSuccess ? "default" : "destructive"}>
              <AlertTitle>{cleanupSuccess ? '✅ Cleanup Completed' : '❌ Cleanup Failed'}</AlertTitle>
              <AlertDescription>
                <div className="mt-2 space-y-1">
                  {cleanupLogs.map((log, idx) => (
                    <div key={idx} className="text-sm font-mono">
                      {log}
                    </div>
                  ))}
                </div>
              </AlertDescription>
            </Alert>
          </div>
        )}
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Core Principles</h2>
        <ul>
          <li><strong>Staging → Merge pattern:</strong> Never transform in-place; staging is immutable per run.</li>
          <li><strong>Idempotency via hash:</strong> Update-on-change only; unchanged rows are skipped.</li>
          <li><strong>Ownership enforcement:</strong> EMR-owned fields are never overwritten by derived logic.</li>
          <li><strong>Race safety:</strong> Single-writer merge jobs; backend scopes a lock around ETL phases.</li>
          <li><strong>Time-decay freshness:</strong> Actor-aware time budgets driving <code>freshness_status</code>.</li>
          <li><strong>Anomaly logging:</strong> Issues are recorded (not “fixed” in-place) to avoid corruption.</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Entities</h2>
        <ul>
          <li>Agencies</li>
          <li>Caregivers</li>
          <li>Visits (Carelogs)</li>
          <li>Derived: <code>caregiver_daily_hours</code></li>
          <li>ETL anomaly log</li>
          <li>Freshness metadata</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Caregivers (normalized)</h2>
        <ul>
          <li>Raw EMR identifiers + demographics</li>
          <li>Email unique, optional</li>
          <li><code>source_hash</code>, <code>updated_at</code></li>
          <li>Status fields preserved</li>
        </ul>
        <h3>Visits</h3>
        <ul>
          <li>Carelog identity, scheduled vs actual timestamps</li>
          <li>Derived <code>duration_minutes</code>, late/missing flags, <code>inferred</code> boolean</li>
          <li><code>source_hash</code>, <code>updated_at</code></li>
        </ul>
        <h3>Derived: caregiver_daily_hours</h3>
        <ul>
          <li>Sum of valid minutes per caregiver per date</li>
        </ul>
        <h3>Anomaly Log</h3>
        <ul>
          <li><code>entity</code>, <code>field</code>, <code>issue</code>, details, row reference</li>
        </ul>
        <h3>Freshness Table</h3>
        <ul>
          <li><code>last_ingested_at</code>, <code>last_transformed_at</code>, <code>source_max_timestamp</code>, <code>freshness_status</code></li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>ETL Job DAG</h2>
        <ol>
          <li><strong>CSV Ingestion</strong> (<code>ingest_csv_staging.ts</code>): stream → staging, clears staging + anomaly_log</li>
          <li><strong>Duplicate Detection</strong> (<code>detect_duplicate_caregivers.ts</code>, <code>detect_duplicate_visits.ts</code>): removes exact/overlapping duplicates from staging</li>
          <li><strong>Merge Caregivers</strong> (<code>merge_caregivers.ts</code>): hash-based idempotent merge</li>
          <li><strong>Merge Visits</strong> (<code>merge_visits.ts</code>): hash-based merge, orphaned → anomaly_log (staging)</li>
          <li><strong>Resolve Orphaned Visits</strong> (<code>resolve_orphaned_visits.ts</code>): attempts resolution, updates staging</li>
          <li><strong>Re-Merge Visits</strong>: applies resolved caregiver_ids to warehouse</li>
          <li><strong>Derived Metrics</strong> (<code>compute_daily_hours.ts</code>)</li>
          <li><strong>Anomaly Detection</strong> (<code>anomaly_checks.ts</code>): scans warehouse for quality issues</li>
          <li><strong>Freshness</strong> (<code>freshness_status.ts</code>)</li>
        </ol>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Data Pipeline Flow</h2>
        <pre className="text-sm font-mono whitespace-pre-wrap">
{`CSV Files
  ↓
┌─────────────────────────────────┐
│ 1. CSV Ingestion (Streaming)   │
│    → Normalizes CSV data        │
│    → Writes to:                 │
│      • visits_staging           │
│      • caregivers_staging       │
│    → Clears staging +           │
│      anomaly_log (orphaned)     │
└─────────────────────────────────┘
  ↓
┌─────────────────────────────────┐
│ 2. Deduplication (In-Place)     │
│    → Removes exact/overlapping  │
│    → Logs to:                   │
│      • visit_duplicates         │
│      • caregiver_duplicates     │
│    → Skips visits already in    │
│      warehouse (idempotency)    │
└─────────────────────────────────┘
  ↓
┌─────────────────────────────────┐
│ 3. Merge to Warehouse           │
│                                 │
│    ┌─────────────────────────┐ │
│    │ 3a. Clean Records        │ │
│    │    → Direct merge        │ │
│    │    → visits, caregivers  │ │
│    └─────────────────────────┘ │
│                                 │
│    ┌─────────────────────────┐ │
│    │ 3b. Orphaned Visits      │ │
│    │    → anomaly_log (staging)│ │
│    │    → NOT in warehouse    │ │
│    └─────────────────────────┘ │
└─────────────────────────────────┘
  ↓
┌─────────────────────────────────┐
│ 4. Resolve Orphaned Visits      │
│    → Reads anomaly_log +        │
│      visits_staging             │
│    → Updates visits_staging     │
│      with resolved caregiver_id │
└─────────────────────────────────┘
  ↓
┌─────────────────────────────────┐
│ 5. Re-Merge Visits              │
│    → Applies resolved visits    │
│    → Inserts to warehouse with │
│      resolution metadata        │
└─────────────────────────────────┘
  ↓
┌─────────────────────────────────┐
│ 6. Derived Metrics & Checks     │
│    → compute_daily_hours        │
│    → anomaly_checks (warehouse) │
│    → freshness_status           │
└─────────────────────────────────┘`}
        </pre>
        <p><strong>Key Points:</strong></p>
        <ul>
          <li><code>anomaly_log</code> acts as staging for orphaned visits - cleared on ingestion, never queried by analytics</li>
          <li>Resolved visits go back to <code>visits_staging</code> then re-merge to warehouse</li>
          <li>Hash-based merge ensures idempotency - re-running produces same results</li>
          <li>Duplicate detection excludes visits already in warehouse (idempotency)</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>System Diagram</h2>
        <pre className="text-sm font-mono whitespace-pre-wrap">
{`                        ┌───────────────────────────┐
CSV files (caregivers,   │  Frontend (Notebook UI)   │
visits) in ./data  ─────▶│  - Run ETL stages         │
                         │  - Execute SQL            │
                         └────────────┬──────────────┘
                                      │ HTTP (JSON)
                                      ▼
                         ┌───────────────────────────┐
                         │      API Server (Node)    │
                         │  /api/etl/run             │
                         │  /api/sql/execute         │
                         └────────────┬──────────────┘
                                      │ Knex (pool)
                                      ▼
                         ┌───────────────────────────┐
                         │      PostgreSQL (DB)      │
                         │  - staging tables         │
                         │  - core warehouse tables  │
                         │  - derived tables         │
                         │  - anomaly/freshness      │
                         └───────────────────────────┘`}
        </pre>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Logical Layers & Justification</h2>
        <ul>
          <li><strong>Staging:</strong> Raw, append-only per run; preserves source truth and enables idempotent merges without in-place transforms.</li>
          <li><strong>Core (Warehouse):</strong> Cleaned, keyed by business PKs; updates only on hash-change (avoids churn and triggers).</li>
          <li><strong>Derived:</strong> Purpose-built aggregates (e.g., daily hours) for analytical SLAs; recalculable, cheap to rebuild.</li>
          <li><strong>Observability:</strong> <code>anomaly_log</code> and <code>freshness_metadata</code> externalize quality/latency concerns.</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Schema Diagram (Core & Derived)</h2>
        <pre className="text-sm font-mono whitespace-pre-wrap">
{`caregivers (PK: caregiver_id)
  caregiver_id text PK
  email text UNIQUE NULL
  ...demographics
  source_hash text
  updated_at timestamptz

visits (PK: carelog_id, FK: caregiver_id→caregivers)
  carelog_id text PK
  caregiver_id text FK
  start_datetime timestamptz
  end_datetime timestamptz
  clock_in_actual_datetime timestamptz
  clock_out_actual_datetime timestamptz
  status int
  duration_minutes int (derived)
  is_late_start bool (derived)
  is_missing_clock_out bool (derived)
  is_no_show bool (derived)
  is_inferred bool (derived)
  source_hash text
  updated_at timestamptz

caregiver_daily_hours (PK: caregiver_id,date)
  caregiver_id text FK
  date date
  total_minutes int
  total_hours numeric
  visit_count int

anomaly_log
  entity_type text
  entity_id text
  field_name text
  issue_type text
  severity text
  details jsonb
  created_at timestamptz

freshness_metadata (PK: source_name)
  source_name text PK
  last_ingested_at timestamptz
  last_transformed_at timestamptz
  source_max_timestamp timestamptz
  ingestion_lag_minutes int
  transform_lag_minutes int
  freshness_status text`}
        </pre>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Primary Keys, Foreign Keys, Indexing — Rationale</h2>
        <ul>
          <li><strong>PK: caregivers.caregiver_id</strong> — stable EMR identity; enables O(1) merge lookups and dedupe.</li>
          <li><strong>PK: visits.carelog_id</strong> — immutable visit identity; prevents accidental duplicates across runs.</li>
          <li><strong>FK: visits.caregiver_id → caregivers</strong> — enforces referential integrity; orphans are logged, not inserted.</li>
          <li><strong>UNIQUE(email) on caregivers</strong> — natural key aids semantic duplicate detection without enforcing non-null.</li>
          <li><strong>Indexes:</strong> (<code>visits.caregiver_id</code>), (<code>visits.start_datetime</code>), (<code>caregiver_daily_hours.caregiver_id,date</code>)
              to accelerate joins, range queries, and aggregates used by analytics and IQR/outlier scans.</li>
          <li><strong>source_hash</strong> stored on core tables — enables update-on-change; avoids write-amplification and hot pages.</li>
          <li><strong>Layered model</strong> — staging/core/derived separates concerns, improves reproducibility, and keeps analytics predictable.</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Analytical Logic Specs</h2>
        <h3>Visit Completion</h3>
        <ul>
          <li>Scheduled exists</li>
          <li>Clock-in & clock-out exist</li>
          <li>Duration &gt; 5 minutes</li>
        </ul>
        <h3>Reliability</h3>
        <ul>
          <li>Missing clock-out</li>
          <li>Late start (&gt;10 min)</li>
          <li>No-show</li>
        </ul>
        <h3>Documentation Quality</h3>
        <ul>
          <li>Comment ≥ 100 chars; ≥70% detailed visits threshold</li>
        </ul>
        <h3>Outliers</h3>
        <ul>
          <li>Median + IQR; negative or absurd durations flagged</li>
        </ul>
        <h3>Overtime</h3>
        <ul>
          <li>&gt; 40 hours / week via <code>caregiver_daily_hours</code></li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Deployment Setup</h2>
        <ul>
          <li>Postgres with volume</li>
          <li>ETL container (Node/TS)</li>
          <li>pgAdmin</li>
          <li>Migration runner (Knex)</li>
        </ul>
        <p>
          Use pgAdmin at <code>http://localhost:5050</code> (admin@zingage.com / admin) or query directly via Docker psql.
        </p>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Idempotency & Race Prevention</h2>
        <p>
          We don’t upsert blindly. We compute <code>source_hash</code> from EMR-owned fields. If unchanged → skip.
          A single-writer lock around merge phases prevents concurrent writers from racing on warehouse tables.
        </p>
      </BlockMarkdown>

      <TerminalBlock 
        command="npm run etl:full"
        output={`Runs the full DAG: ingestion → merge caregivers → merge visits → derived → anomalies → freshness.
Logs on this page mirror backend logs returned by the API.`}
      />

      <BlockMarkdown>
        <h2>Validation Checks</h2>
        <p>After running ETL, use these checks to validate duplicate handling and resolution completeness.</p>
      </BlockMarkdown>

      <BlockMarkdown>
        <h3>Validation 1: No Current Orphaned Visits in Duplicate Pairs</h3>
        <p>
          <strong>What it checks:</strong> Orphaned visits should NOT be duplicates of VALID visits. 
          This ensures duplicate detection ran correctly and removed duplicates before orphan detection.
        </p>
        <p>
          <strong>Expected:</strong> 0 (orphaned visits shouldn't be duplicates of valid visits)
        </p>
        <p>
          <strong>Note:</strong> Orphaned visits CAN be duplicates of each other (that's OK). 
          But if an orphaned visit is a duplicate of a valid visit, that's a problem.
        </p>
      </BlockMarkdown>
      <SQLBlock
        defaultQuery={`SELECT COUNT(*) as orphaned_duplicates_of_valid
FROM visit_duplicates vd
WHERE (
  EXISTS (
    SELECT 1 FROM anomaly_log a 
    WHERE a.issue_type = 'missing_foreign_key'
      AND a.entity_type = 'visit'
      AND a.entity_id = vd.carelog_id_1
  )
  AND EXISTS (
    SELECT 1 FROM visits v 
    WHERE v.carelog_id = vd.carelog_id_2
  )
)
OR (
  EXISTS (
    SELECT 1 FROM anomaly_log a 
    WHERE a.issue_type = 'missing_foreign_key'
      AND a.entity_type = 'visit'
      AND a.entity_id = vd.carelog_id_2
  )
  AND EXISTS (
    SELECT 1 FROM visits v 
    WHERE v.carelog_id = vd.carelog_id_1
  )
);`}
      />

      <BlockMarkdown>
        <h3>Debug: Current Orphaned Visits Count</h3>
        <p>Check how many orphaned visits are currently in anomaly_log (should be cleared on next ingestion).</p>
      </BlockMarkdown>
      <SQLBlock
        defaultQuery={`SELECT COUNT(*) as orphaned_visits_count
FROM anomaly_log
WHERE issue_type = 'missing_foreign_key'
  AND entity_type = 'visit';`}
      />

      <BlockMarkdown>
        <h3>Validation 2: All Auto-Resolved Visits Are in Warehouse</h3>
        <p>
          <strong>What it checks:</strong> Visits marked as auto_resolved should exist in the warehouse table after re-merge.
          If count &gt; 0, it means resolution happened but re-merge didn't pick them up.
        </p>
        <p>
          <strong>Expected:</strong> 0 (all auto-resolved visits should be in warehouse)
        </p>
      </BlockMarkdown>
      <SQLBlock
        defaultQuery={`SELECT COUNT(*) 
FROM orphaned_visit_resolutions ovr
LEFT JOIN visits v ON ovr.carelog_id = v.carelog_id
WHERE ovr.resolution_status = 'auto_resolved'
  AND v.carelog_id IS NULL;`}
      />

      <BlockMarkdown>
        <h3>Debug: Auto-Resolved Visits Status</h3>
        <p>Check detailed status of auto-resolved visits: are they in staging? in warehouse? when were they resolved?</p>
      </BlockMarkdown>
      <SQLBlock
        defaultQuery={`SELECT 
  ovr.carelog_id,
  ovr.resolved_caregiver_id,
  ovr.resolved_at,
  CASE WHEN vs.carelog_id IS NOT NULL THEN 'yes' ELSE 'no' END as in_staging,
  CASE WHEN v.carelog_id IS NOT NULL THEN 'yes' ELSE 'no' END as in_warehouse,
  vs.caregiver_id as staging_caregiver_id,
  CASE WHEN c.caregiver_id IS NOT NULL THEN 'yes' ELSE 'no' END as caregiver_exists_in_warehouse
FROM orphaned_visit_resolutions ovr
LEFT JOIN visits_staging vs ON ovr.carelog_id = vs.carelog_id
LEFT JOIN visits v ON ovr.carelog_id = v.carelog_id
LEFT JOIN caregivers c ON ovr.resolved_caregiver_id = c.caregiver_id
WHERE ovr.resolution_status = 'auto_resolved'
ORDER BY ovr.resolved_at DESC
LIMIT 10;`}
      />

      <BlockMarkdown>
        <h3>Debug: Why Resolved Visits Aren't Merging</h3>
        <p>Check if resolved visits that aren't in warehouse are being filtered out during merge. This checks if they exist in staging and what their status is.</p>
      </BlockMarkdown>
      <SQLBlock
        defaultQuery={`SELECT 
  ovr.carelog_id,
  ovr.resolved_caregiver_id,
  CASE WHEN vs.carelog_id IS NOT NULL THEN 'yes' ELSE 'no' END as in_staging,
  CASE WHEN v.carelog_id IS NOT NULL THEN 'yes' ELSE 'no' END as in_warehouse,
  vs.caregiver_id as staging_caregiver_id,
  CASE WHEN c.caregiver_id IS NOT NULL THEN 'yes' ELSE 'no' END as caregiver_exists,
  v.source_hash as warehouse_hash,
  vs.start_datetime as staging_start_datetime,
  v.start_datetime as warehouse_start_datetime
FROM orphaned_visit_resolutions ovr
LEFT JOIN visits_staging vs ON ovr.carelog_id = vs.carelog_id
LEFT JOIN visits v ON ovr.carelog_id = v.carelog_id
LEFT JOIN caregivers c ON ovr.resolved_caregiver_id = c.caregiver_id
WHERE ovr.resolution_status = 'auto_resolved'
  AND v.carelog_id IS NULL
ORDER BY ovr.resolved_at DESC;`}
      />

      <BlockMarkdown>
        <h2>How to Use This Notebook</h2>
        <p>
          Each page in this notebook is interactive. You'll find:
        </p>
        <ul>
          <li><strong>Markdown blocks</strong> for explanations and context</li>
          <li><strong>Terminal blocks</strong> to run commands and see output</li>
          <li><strong>SQL blocks</strong> to execute queries against the database</li>
          <li><strong>Diagrams</strong> to visualize architecture and data flow</li>
        </ul>
        <p>
          Click "Run" on any executable block to see it in action. The commands are simulated 
          in this demo, but show real output from the actual pipeline.
        </p>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Technology Stack</h2>
        <ul>
          <li><strong>Runtime:</strong> Node.js with TypeScript</li>
          <li><strong>Database:</strong> PostgreSQL with advanced features</li>
          <li><strong>Streaming:</strong> Native Node.js streams for CSV processing</li>
          <li><strong>ORM:</strong> Knex.js for query building</li>
          <li><strong>Testing:</strong> Comprehensive analytical query suite</li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default Introduction;
