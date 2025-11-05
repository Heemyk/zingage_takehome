import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";
import { SQLBlock } from "@/components/SQLBlock";

const DataModel = () => {
  return (
    <NotebookShell 
      title="Data Model" 
      description="Schema design, relationships, and database structure"
    >
      <BlockMarkdown>
        <h2>Entity Relationship Overview</h2>
        <p>
          The database models a home healthcare system with three core entities:
        </p>
        <ul>
          <li><strong>Caregivers:</strong> Healthcare providers who perform visits</li>
          <li><strong>Clients:</strong> Patients receiving care</li>
          <li><strong>Visits:</strong> Care sessions linking caregivers to clients</li>
        </ul>
      </BlockMarkdown>

      <div className="bg-card border border-border rounded-lg p-6">
        <pre className="text-sm font-mono text-muted-foreground overflow-x-auto">
{`┌────────────────────┐
│    caregivers      │
├────────────────────┤
│ id (PK)            │
│ source_id          │
│ name               │
│ email              │
│ phone              │
│ specialization     │
│ updated_at         │
│ batch_id           │
└─────────┬──────────┘
          │
          │ 1:N
          │
          ▼
┌────────────────────┐       ┌────────────────────┐
│      visits        │  N:1  │      clients       │
├────────────────────┤───────├────────────────────┤
│ id (PK)            │       │ id (PK)            │
│ source_id          │       │ source_id          │
│ caregiver_id (FK)  │       │ name               │
│ client_id (FK)     │       │ address            │
│ visit_date         │       │ medical_needs      │
│ duration_minutes   │       │ insurance_provider │
│ service_type       │       │ updated_at         │
│ notes              │       │ batch_id           │
│ updated_at         │       └────────────────────┘
│ batch_id           │
└────────────────────┘`}
        </pre>
      </div>

      <BlockMarkdown>
        <h2>Staging vs Core Tables</h2>
        <p>
          Each entity has two representations:
        </p>
        <ul>
          <li><strong>Staging tables</strong> (e.g., <code>caregivers_staging</code>): Raw ingested data</li>
          <li><strong>Core tables</strong> (e.g., <code>caregivers</code>): Deduplicated, validated data</li>
        </ul>
        <p>
          Staging tables accept all incoming data. Core tables enforce constraints and handle conflicts.
        </p>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT table_name, column_name, data_type\nFROM information_schema.columns\nWHERE table_schema = 'public'\n  AND table_name = 'caregivers'\nORDER BY ordinal_position;"
        mockResults={[
          { column_name: "id", data_type: "integer", nullable: "NO" },
          { column_name: "source_id", data_type: "varchar", nullable: "NO" },
          { column_name: "name", data_type: "varchar", nullable: "NO" },
          { column_name: "email", data_type: "varchar", nullable: "YES" },
          { column_name: "updated_at", data_type: "timestamp", nullable: "NO" },
        ]}
      />

      <BlockMarkdown>
        <h2>Key Design Decisions</h2>
        <h3>Composite Natural Keys</h3>
        <p>
          We use <code>(source_id, updated_at)</code> as the conflict resolution key. This enables:
        </p>
        <ul>
          <li>Handling of out-of-order updates</li>
          <li>Change tracking over time</li>
          <li>Race condition resolution</li>
        </ul>
        
        <h3>Batch Tracking</h3>
        <p>
          Every row includes a <code>batch_id</code> foreign key to track provenance:
        </p>
        <ul>
          <li>Which file did this data come from?</li>
          <li>When was it ingested?</li>
          <li>What was the checksum?</li>
        </ul>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  b.batch_id,\n  b.file_checksum,\n  b.rows_processed,\n  b.status,\n  COUNT(c.id) as caregiver_count\nFROM batch_metadata b\nLEFT JOIN caregivers c ON c.batch_id = b.id\nGROUP BY b.batch_id, b.file_checksum, b.rows_processed, b.status\nORDER BY b.created_at DESC\nLIMIT 5;"
        mockResults={[
          { batch_id: "batch_20241105_143022", file_checksum: "a3f2c1d...", rows_processed: 1250, status: "completed", caregiver_count: 1250 },
          { batch_id: "batch_20241105_120156", file_checksum: "b8e4d2f...", rows_processed: 843, status: "completed", caregiver_count: 843 },
          { batch_id: "batch_20241104_183045", file_checksum: "c9a1b3e...", rows_processed: 2104, status: "completed", caregiver_count: 2104 },
        ]}
      />

      <BlockMarkdown>
        <h2>Indexes & Performance</h2>
        <p>
          Strategic indexes for common query patterns:
        </p>
        <ul>
          <li><code>idx_caregivers_source_id</code> - Lookups during merge</li>
          <li><code>idx_visits_caregiver_date</code> - Workload queries</li>
          <li><code>idx_visits_client_date</code> - Client history</li>
          <li><code>idx_batch_metadata_status</code> - Monitoring queries</li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default DataModel;
