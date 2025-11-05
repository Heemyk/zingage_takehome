import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";
import { SQLBlock } from "@/components/SQLBlock";
import { TerminalBlock } from "@/components/TerminalBlock";

const Observability = () => {
  return (
    <NotebookShell 
      title="Observability & Monitoring" 
      description="Logging, anomaly detection, and pipeline health"
    >
      <BlockMarkdown>
        <h2>Comprehensive Logging</h2>
        <p>
          Every operation in the pipeline generates structured logs for debugging and auditing.
        </p>
      </BlockMarkdown>

      <TerminalBlock 
        command="npm run logs:tail -- --job=ingestion --lines=20"
        output={`[2024-11-05 14:30:22] INFO  Starting ingestion job
[2024-11-05 14:30:22] DEBUG Batch ID: batch_20241105_143022
[2024-11-05 14:30:22] DEBUG File checksum: a3f2c1d8e4b9f7a2c6d8e1f3b5a7c9d2
[2024-11-05 14:30:23] INFO  Stream initialized, processing rows...
[2024-11-05 14:30:25] DEBUG Batch 1/10 committed (1000 rows)
[2024-11-05 14:30:27] DEBUG Batch 2/10 committed (1000 rows)
[2024-11-05 14:30:28] WARN  Row 2,134: Missing email, using default
[2024-11-05 14:30:29] DEBUG Batch 3/10 committed (1000 rows)
[2024-11-05 14:30:34] INFO  Ingestion complete: 12,450 rows in 12.4s
[2024-11-05 14:30:34] INFO  Batch status updated: completed`}
      />

      <BlockMarkdown>
        <h2>Batch Metadata</h2>
        <p>
          The <code>batch_metadata</code> table tracks every pipeline execution:
        </p>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  batch_id,\n  status,\n  rows_processed,\n  rows_failed,\n  started_at,\n  completed_at,\n  (completed_at - started_at) as duration\nFROM batch_metadata\nORDER BY started_at DESC\nLIMIT 10;"
        mockResults={[
          { batch_id: "batch_20241105_143022", status: "completed", rows_processed: 12450, rows_failed: 4, started_at: "2024-11-05 14:30:22", completed_at: "2024-11-05 14:30:34", duration: "00:00:12" },
          { batch_id: "batch_20241105_120156", status: "completed", rows_processed: 8430, rows_failed: 2, started_at: "2024-11-05 12:01:56", completed_at: "2024-11-05 12:02:04", duration: "00:00:08" },
          { batch_id: "batch_20241104_183045", status: "completed", rows_processed: 21040, rows_failed: 0, started_at: "2024-11-04 18:30:45", completed_at: "2024-11-04 18:31:08", duration: "00:00:23" },
        ]}
      />

      <BlockMarkdown>
        <h2>Anomaly Detection</h2>
        <p>
          The pipeline automatically flags unusual patterns:
        </p>
        <ul>
          <li><strong>Data quality issues:</strong> Missing required fields, invalid formats</li>
          <li><strong>Volume anomalies:</strong> Unexpected spikes or drops in row counts</li>
          <li><strong>Performance degradation:</strong> Batch duration exceeding thresholds</li>
          <li><strong>Constraint violations:</strong> Foreign key failures, uniqueness conflicts</li>
        </ul>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  anomaly_type,\n  severity,\n  COUNT(*) as occurrences,\n  MAX(detected_at) as last_detected\nFROM anomaly_log\nWHERE detected_at >= CURRENT_DATE - INTERVAL '7 days'\nGROUP BY anomaly_type, severity\nORDER BY severity DESC, occurrences DESC;"
        mockResults={[
          { anomaly_type: "constraint_violation", severity: "high", occurrences: 2, last_detected: "2024-11-03 15:22:11" },
          { anomaly_type: "volume_spike", severity: "medium", occurrences: 1, last_detected: "2024-11-02 09:14:33" },
          { anomaly_type: "missing_field", severity: "low", occurrences: 15, last_detected: "2024-11-05 14:30:28" },
          { anomaly_type: "invalid_format", severity: "low", occurrences: 8, last_detected: "2024-11-04 18:30:52" },
        ]}
      />

      <BlockMarkdown>
        <h3>Anomaly Detail View</h3>
        <p>
          Each anomaly includes context for debugging:
        </p>
      </BlockMarkdown>

      <SQLBlock 
        defaultQuery="SELECT \n  batch_id,\n  anomaly_type,\n  details,\n  detected_at\nFROM anomaly_log\nWHERE severity = 'high'\nORDER BY detected_at DESC\nLIMIT 5;"
        mockResults={[
          { 
            batch_id: "batch_20241103_152211", 
            anomaly_type: "constraint_violation", 
            details: "Foreign key violation: client_id 99999 not found in clients table", 
            detected_at: "2024-11-03 15:22:11" 
          },
          { 
            batch_id: "batch_20241101_093045", 
            anomaly_type: "constraint_violation", 
            details: "Duplicate key violation: caregiver source_id CG-12345 already exists", 
            detected_at: "2024-11-01 09:30:45" 
          },
        ]}
      />

      <BlockMarkdown>
        <h2>Pipeline Health Dashboard</h2>
        <p>
          Real-time health metrics aggregated from logs and metadata:
        </p>
      </BlockMarkdown>

      <TerminalBlock 
        command="npm run health:check"
        output={`Pipeline Health Check
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Overall Status: ✓ Healthy

Batch Success Rate (7d):  98.7%
Average Batch Duration:   10.2s
Total Rows Processed:     142,450
Failed Rows (7d):         187 (0.13%)

Recent Anomalies:
  High severity:    0
  Medium severity:  1
  Low severity:     23

Last Successful Batch:
  ID:        batch_20241105_143022
  Rows:      12,450
  Duration:  12.4s
  Completed: 2024-11-05 14:30:34

Recommendations:
  ✓ All systems operating normally
  ℹ Consider investigating low-severity anomalies`}
      />

      <BlockMarkdown>
        <h2>Alerting (Future Enhancement)</h2>
        <p>
          The current logging infrastructure supports future alerting:
        </p>
        <ul>
          <li><strong>Batch failures:</strong> Notify on-call when status equals failed</li>
          <li><strong>High-severity anomalies:</strong> Immediate Slack/PagerDuty alert</li>
          <li><strong>Performance degradation:</strong> Alert if duration exceeds 2x baseline</li>
          <li><strong>Volume anomalies:</strong> Flag unexpected row count changes</li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default Observability;
