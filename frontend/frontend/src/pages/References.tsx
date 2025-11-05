import { NotebookShell } from "@/components/NotebookShell";
import { BlockMarkdown } from "@/components/BlockMarkdown";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const References = () => {
  return (
    <NotebookShell 
      title="Reference Documentation" 
      description="Technical specifications and design documents"
    >
      <BlockMarkdown>
        <h2>Documentation Index</h2>
        <p>
          This section contains the formal technical documentation that guided the pipeline's implementation.
        </p>
      </BlockMarkdown>

      <Tabs defaultValue="architecture" className="w-full">
        <TabsList className="grid w-full grid-cols-3 mb-6">
          <TabsTrigger value="architecture">Architecture</TabsTrigger>
          <TabsTrigger value="streaming">Streaming</TabsTrigger>
          <TabsTrigger value="setup">Setup Guide</TabsTrigger>
        </TabsList>

        <TabsContent value="architecture">
          <div className="bg-card border border-border rounded-lg p-6">
            <h3 className="text-xl font-bold mb-4 text-primary">Formal Pipeline Architecture</h3>
            <div className="space-y-4 text-muted-foreground">
              <p>
                The ETL pipeline implements a layered architecture with clear separation between 
                ingestion, transformation, and analytical layers.
              </p>
              
              <h4 className="text-lg font-semibold text-foreground mt-6">Core Components</h4>
              <ul className="list-disc ml-6 space-y-2">
                <li><strong>Ingestion Layer:</strong> Handles streaming CSV parsing and staging table population</li>
                <li><strong>Transformation Layer:</strong> Implements MERGE logic for idempotent updates</li>
                <li><strong>Analytics Layer:</strong> Provides optimized views and query interfaces</li>
                <li><strong>Observability Layer:</strong> Tracks metadata, logs, and anomalies</li>
              </ul>

              <h4 className="text-lg font-semibold text-foreground mt-6">Data Flow</h4>
              <ol className="list-decimal ml-6 space-y-2">
                <li>CSV files arrive in the input directory</li>
                <li>File checksum calculated and compared against batch_metadata</li>
                <li>If new, stream processing begins with backpressure control</li>
                <li>Records batched and inserted into staging tables</li>
                <li>MERGE operations transfer data to core tables with conflict resolution</li>
                <li>Analytical views updated automatically via database triggers</li>
              </ol>

              <h4 className="text-lg font-semibold text-foreground mt-6">Design Principles</h4>
              <ul className="list-disc ml-6 space-y-2">
                <li><strong>Idempotency:</strong> Re-running the same input produces the same output</li>
                <li><strong>Observability:</strong> Every operation logged with structured metadata</li>
                <li><strong>Scalability:</strong> Constant memory usage via streaming</li>
                <li><strong>Reliability:</strong> Transactions ensure atomicity of batch operations</li>
              </ul>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="streaming">
          <div className="bg-card border border-border rounded-lg p-6">
            <h3 className="text-xl font-bold mb-4 text-primary">Streaming Explanation</h3>
            <div className="space-y-4 text-muted-foreground">
              <p>
                Traditional CSV parsers read entire files into memory, causing issues with large datasets. 
                This pipeline uses Node.js streams for constant memory usage.
              </p>

              <h4 className="text-lg font-semibold text-foreground mt-6">Why Streaming?</h4>
              <ul className="list-disc ml-6 space-y-2">
                <li><strong>Memory Efficiency:</strong> Process gigabyte files with megabytes of RAM</li>
                <li><strong>Backpressure:</strong> Automatic flow control prevents overwhelming downstream systems</li>
                <li><strong>Early Processing:</strong> Begin transforming data before file fully downloaded</li>
                <li><strong>Crash Recovery:</strong> Batch tracking enables resumption from checkpoint</li>
              </ul>

              <h4 className="text-lg font-semibold text-foreground mt-6">Stream Pipeline</h4>
              <div className="bg-code border border-code-border rounded p-4 my-4">
                <pre className="text-sm font-mono text-primary">
{`fs.createReadStream(filePath)           // Read file in chunks
  .pipe(csv.parse({ headers: true }))   // Parse CSV incrementally
  .pipe(new BatchTransform(1000))       // Accumulate into batches
  .pipe(new DatabaseWriter(connection)) // Write to database
  .on('finish', () => console.log('✓')); // Complete`}
                </pre>
              </div>

              <h4 className="text-lg font-semibold text-foreground mt-6">Batch Transform</h4>
              <p>
                The BatchTransform stream accumulates records until reaching a threshold (e.g., 1000 rows), 
                then emits a batch for database insertion. This balances transaction overhead with memory usage.
              </p>

              <h4 className="text-lg font-semibold text-foreground mt-6">Backpressure Handling</h4>
              <p>
                If the database can't keep up with the stream, Node.js automatically pauses the file read 
                until the write buffer drains. This prevents memory exhaustion without manual coordination.
              </p>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="setup">
          <div className="bg-card border border-border rounded-lg p-6">
            <h3 className="text-xl font-bold mb-4 text-primary">Fresh Start Guide</h3>
            <div className="space-y-4 text-muted-foreground">
              <p>
                Complete setup instructions for running the pipeline from scratch.
              </p>

              <h4 className="text-lg font-semibold text-foreground mt-6">Prerequisites</h4>
              <ul className="list-disc ml-6 space-y-2">
                <li>Node.js 18+ and npm/bun</li>
                <li>PostgreSQL 14+</li>
                <li>Git for version control</li>
              </ul>

              <h4 className="text-lg font-semibold text-foreground mt-6">Installation</h4>
              <div className="bg-terminal border border-terminal-border rounded p-4 my-4">
                <pre className="text-sm font-mono">
{`# Clone repository
git clone <repo-url>
cd etl-pipeline

# Install dependencies
npm install

# Setup database
npm run db:create
npm run db:migrate

# Configure environment
cp .env.example .env
# Edit .env with your database credentials

# Verify setup
npm run health:check`}
                </pre>
              </div>

              <h4 className="text-lg font-semibold text-foreground mt-6">Running Ingestion</h4>
              <div className="bg-terminal border border-terminal-border rounded p-4 my-4">
                <pre className="text-sm font-mono">
{`# Ingest caregivers
npm run ingest:caregivers -- --file=data/caregivers.csv

# Ingest visits
npm run ingest:visits -- --file=data/visits.csv

# Ingest clients
npm run ingest:clients -- --file=data/clients.csv`}
                </pre>
              </div>

              <h4 className="text-lg font-semibold text-foreground mt-6">Running Transforms</h4>
              <div className="bg-terminal border border-terminal-border rounded p-4 my-4">
                <pre className="text-sm font-mono">
{`# Execute merge operations
npm run transform

# Verify data
npm run analytics:test`}
                </pre>
              </div>

              <h4 className="text-lg font-semibold text-foreground mt-6">Monitoring</h4>
              <div className="bg-terminal border border-terminal-border rounded p-4 my-4">
                <pre className="text-sm font-mono">
{`# Check pipeline health
npm run health:check

# View recent logs
npm run logs:tail

# Check for anomalies
npm run anomalies:report`}
                </pre>
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <BlockMarkdown>
        <h2>Additional Resources</h2>
        <ul>
          <li><strong>Source Code:</strong> Available in the project repository</li>
          <li><strong>Database Migrations:</strong> Located in <code>migrations/</code> directory</li>
          <li><strong>Test Suite:</strong> <code>testAnalyticalQueries.ts</code> for all analytical tests</li>
          <li><strong>Configuration:</strong> Environment variables documented in <code>.env.example</code></li>
        </ul>
      </BlockMarkdown>
    </NotebookShell>
  );
};

export default References;
