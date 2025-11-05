import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";
import { TerminalBlock } from "@/components/TerminalBlock";
import { SQLBlock } from "@/components/SQLBlock";

const Ingestion = () => {
  return (
    <NotebookShell 
      title="Data Ingestion" 
      description="Streaming CSV processing with idempotent batches"
    >
      <BlockMarkdown>
        <h2>CSV Streaming Architecture</h2>
        <p>
          Traditional CSV parsers load entire files into memory. For multi-gigabyte files, 
          this is impractical. Our solution uses Node.js streams:
        </p>
        <ul>
          <li><strong>Readable stream</strong> from file system</li>
          <li><strong>Transform stream</strong> for CSV parsing</li>
          <li><strong>Batch accumulator</strong> groups records</li>
          <li><strong>Database writer</strong> with backpressure handling</li>
        </ul>
      </BlockMarkdown>

      <div className="bg-code border border-code-border rounded-lg p-6">
        <pre className="text-sm font-mono text-primary overflow-x-auto">
{`// Streaming ingestion pipeline
const pipeline = fs.createReadStream(filePath)
  .pipe(csv.parse({ headers: true }))
  .pipe(new BatchTransform(BATCH_SIZE))
  .pipe(new DatabaseWriter(connection));

await pipeline.on('finish', () => {
  console.log('✓ Ingestion complete');
});`}
        </pre>
      </div>

      <BlockMarkdown>
        <h2>Batch Metadata Tracking</h2>
        <p>
          Before ingesting, we create a batch record with file checksum. This prevents 
          duplicate processing:
        </p>
      </BlockMarkdown>

      <TerminalBlock 
        command="npm run ingest:caregivers -- --file=caregivers_2024.csv"
        output={`Ingestion Started
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

File: caregivers_2024.csv
Size: 245.8 MB
Checksum: a3f2c1d8e4b9f7a2c6d8e1f3b5a7c9d2

Checking for duplicates...
✓ File not previously processed

Creating batch record...
✓ Batch ID: batch_20241105_143022

Streaming ingestion...
Progress: [████████████████████] 100% | 12,450 rows

Batch stats:
  Rows processed: 12,450
  Duration: 12.4s
  Throughput: 1,004 rows/sec
  Peak memory: 42 MB

✓ Ingestion complete`}
      />

      <BlockMarkdown>
        <h2>Idempotency Guarantee</h2>
        <p>
          If you run the same file twice, the checksum match prevents duplicate inserts:
        </p>
      </BlockMarkdown>

      <TerminalBlock 
        command="npm run ingest:caregivers -- --file=caregivers_2024.csv"
        output={`Ingestion Started
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

File: caregivers_2024.csv
Size: 245.8 MB
Checksum: a3f2c1d8e4b9f7a2c6d8e1f3b5a7c9d2

Checking for duplicates...
⚠ File already processed in batch: batch_20241105_143022

Skipping ingestion (idempotent)`}
      />

      <BlockMarkdown>
        <h2>Staging Table Inspection</h2>
        <p>
          After ingestion, data lands in staging tables for validation:
        </p>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  COUNT(*) as total_rows,\n  COUNT(DISTINCT batch_id) as batches,\n  MIN(created_at) as first_ingested,\n  MAX(created_at) as last_ingested\nFROM caregivers_staging;"
        mockResults={[
          { 
            total_rows: 12450, 
            batches: 1, 
            first_ingested: "2024-11-05 14:30:22", 
            last_ingested: "2024-11-05 14:30:34" 
          }
        ]}
      />

      <BlockMarkdown>
        <h2>Error Handling</h2>
        <p>
          The pipeline handles failures gracefully:
        </p>
        <ul>
          <li><strong>Parse errors:</strong> Logged to <code>anomaly_log</code> table</li>
          <li><strong>Constraint violations:</strong> Rejected rows tracked separately</li>
          <li><strong>Crashes:</strong> Batch marked as 'failed', can be retried</li>
          <li><strong>Partial writes:</strong> Wrapped in transactions, all-or-nothing</li>
        </ul>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  anomaly_type,\n  COUNT(*) as occurrences,\n  MAX(detected_at) as last_seen\nFROM anomaly_log\nWHERE batch_id = 'batch_20241105_143022'\nGROUP BY anomaly_type;"
        mockResults={[
          { anomaly_type: "missing_required_field", occurrences: 3, last_seen: "2024-11-05 14:30:28" },
          { anomaly_type: "invalid_email_format", occurrences: 1, last_seen: "2024-11-05 14:30:31" },
        ]}
      />

      <BlockMarkdown>
        <h2>Performance Characteristics</h2>
        <ul>
          <li><strong>Memory:</strong> O(1) - constant regardless of file size</li>
          <li><strong>Time:</strong> O(n) - linear in number of rows</li>
          <li><strong>Throughput:</strong> ~1,000-2,000 rows/sec on standard hardware</li>
          <li><strong>Concurrency:</strong> Multiple files can ingest in parallel</li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default Ingestion;
