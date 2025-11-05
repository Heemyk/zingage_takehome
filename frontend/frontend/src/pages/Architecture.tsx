import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";

const Architecture = () => {
  return (
    <NotebookShell 
      title="Pipeline Architecture" 
      description="System design, data flow, and architectural decisions"
    >
      <BlockMarkdown>
        <h2>High-Level Architecture</h2>
        <p>
          The ETL pipeline follows a layered architecture with clear separation of concerns:
        </p>
        <ul>
          <li><strong>Staging Layer:</strong> Raw data ingestion with minimal transformation</li>
          <li><strong>Core Layer:</strong> Deduplicated, validated production tables</li>
          <li><strong>Analytics Layer:</strong> Optimized views and materialized queries</li>
        </ul>
      </BlockMarkdown>

      <div className="bg-card border border-border rounded-lg p-6">
        <pre className="text-sm font-mono text-muted-foreground overflow-x-auto">
{`┌─────────────────────────────────────────────────────────────────┐
│                        DATA PIPELINE FLOW                       │
└─────────────────────────────────────────────────────────────────┘

┌──────────┐         ┌──────────┐         ┌──────────┐
│   CSV    │         │ Staging  │         │   Core   │
│  Files   │────────▶│  Tables  │────────▶│  Tables  │
│          │ Stream  │          │ MERGE   │          │
└──────────┘         └──────────┘         └──────────┘
                           │                     │
                           │                     │
                           ▼                     ▼
                     ┌──────────┐         ┌──────────┐
                     │  Batch   │         │Analytics │
                     │ Metadata │         │  Views   │
                     └──────────┘         └──────────┘`}
        </pre>
      </div>

      <BlockMarkdown>
        <h2>Streaming Ingestion</h2>
        <p>
          Files are processed using Node.js streams with the following guarantees:
        </p>
        <ul>
          <li><strong>Constant Memory:</strong> O(1) memory usage regardless of file size</li>
          <li><strong>Backpressure:</strong> Automatic flow control prevents overwhelm</li>
          <li><strong>Batch Processing:</strong> Records grouped into configurable batch sizes</li>
          <li><strong>Checksum Tracking:</strong> File-level hashing prevents duplicate ingestion</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Idempotent Transformations</h2>
        <p>
          The transformation layer uses PostgreSQL MERGE (INSERT ... ON CONFLICT) to ensure:
        </p>
        <ul>
          <li>Re-running the same batch produces identical results</li>
          <li>Race conditions are handled via composite keys + timestamps</li>
          <li>Ownership changes are tracked with updated_at comparison</li>
        </ul>
        <h3>Merge Strategy</h3>
        <p>
          For each record, we use <code>(source_id, updated_at)</code> as the conflict key. 
          The newer record wins, ensuring eventual consistency even with out-of-order processing.
        </p>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Data Freshness Layers</h2>
        <p>
          The pipeline implements a tiered freshness model:
        </p>
        <ul>
          <li><strong>Real-time (under 1 min):</strong> Critical operational data</li>
          <li><strong>Near real-time (under 15 min):</strong> Dashboard metrics</li>
          <li><strong>Hourly:</strong> Analytical aggregations</li>
          <li><strong>Daily:</strong> Historical reports and trends</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Observability & Monitoring</h2>
        <p>
          Every operation is tracked with:
        </p>
        <ul>
          <li><strong>Batch Metadata:</strong> Execution time, row counts, status</li>
          <li><strong>Anomaly Detection:</strong> Automatic flagging of unusual patterns</li>
          <li><strong>Audit Logs:</strong> Complete trail of all data modifications</li>
          <li><strong>Health Checks:</strong> Automated pipeline status monitoring</li>
        </ul>
      </BlockMarkdown>

      <BlockMarkdown>
        <h2>Scalability Considerations</h2>
        <p>
          The current implementation handles millions of records. Future scaling paths:
        </p>
        <ul>
          <li><strong>Horizontal:</strong> Partition tables by date/region</li>
          <li><strong>Vertical:</strong> Move to event streaming (Kafka, Kinesis)</li>
          <li><strong>Caching:</strong> Redis for frequently accessed aggregations</li>
          <li><strong>Read Replicas:</strong> Dedicated analytics database</li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default Architecture;
