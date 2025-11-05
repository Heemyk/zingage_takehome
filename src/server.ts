import express, { Request, Response } from 'express';
import cors from 'cors';
import { exec } from 'child_process';
import { promisify } from 'util';
import { db, closeDb } from './lib/db';
import { logger } from './lib/logger';
import { runETLPipeline } from './etl/orchestrator';
import { mergeVisits } from './etl/jobs/merge_visits';
import { mergeCaregivers } from './etl/jobs/merge_caregivers';
import { ingestCsvStaging } from './etl/jobs/ingest_csv_staging';
import { computeDailyHours } from './etl/jobs/compute_daily_hours';
import { anomalyChecks } from './etl/jobs/anomaly_checks';
import { updateFreshnessStatus } from './etl/jobs/freshness_status';
import { detectDuplicateVisits } from './etl/jobs/detect_duplicate_visits';
import { detectDuplicateCaregivers } from './etl/jobs/detect_duplicate_caregivers';
import { resolveOrphanedVisits } from './etl/jobs/resolve_orphaned_visits';

const execAsync = promisify(exec);

// Simple in-process lock to ensure single-writer semantics for ETL mutations
let etlLock: Promise<void> | null = null;

function withEtlLock(task: () => Promise<void>): Promise<{ success: boolean; logs: string[] }> {
  if (etlLock) {
    return Promise.resolve({ success: false, logs: ['Another ETL task is currently running'] });
  }

  const logs: string[] = [];
  const originalInfo = logger.info.bind(logger);
  const originalWarn = logger.warn.bind(logger);
  const originalError = logger.error.bind(logger);

  // Capture logs produced by ETL jobs
  (logger as any).info = (...args: unknown[]) => {
    try { logs.push(String(args[0] ?? '')); } catch {}
    return (originalInfo as any).apply(logger, args as unknown[]);
  };
  (logger as any).warn = (...args: unknown[]) => {
    try { logs.push(String(args[0] ?? '')); } catch {}
    return (originalWarn as any).apply(logger, args as unknown[]);
  };
  (logger as any).error = (...args: unknown[]) => {
    try { logs.push(String(args[0] ?? '')); } catch {}
    return (originalError as any).apply(logger, args as unknown[]);
  };

  etlLock = task()
    .catch((e) => {
      logs.push(`Error: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    })
    .finally(() => {
      // restore logger
      (logger as any).info = originalInfo;
      (logger as any).warn = originalWarn;
      (logger as any).error = originalError;
      etlLock = null;
    });

  return etlLock.then(
    () => ({ success: true, logs }),
    () => ({ success: false, logs })
  );
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// Very basic SQL guard: allow only read-only statements
function isAllowedSql(sql: string): boolean {
  const s = sql.trim().toLowerCase();
  // Allow: select, with, explain, show
  if (s.startsWith('select') || s.startsWith('with') || s.startsWith('explain') || s.startsWith('show')) return true;
  // Disallow everything else by default for safety
  return false;
}

app.post('/api/sql/execute', async (req: Request, res: Response) => {
  try {
    const { sql } = req.body as { sql?: string };
    if (!sql || typeof sql !== 'string') {
      return res.status(400).json({ error: 'Missing sql' });
    }
    if (!isAllowedSql(sql)) {
      return res.status(400).json({ error: 'Only read-only SELECT/WITH/EXPLAIN/SHOW are allowed' });
    }
    const result = await db.raw(sql);
    // pg via knex returns { rows }
    const rows = (result as any)?.rows ?? result;
    res.json({ rows });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

type EtlMode = 'full' | 'ingest' | 'duplicates' | 'merge_caregivers' | 'merge_visits' | 'resolve' | 'derived' | 'anomalies' | 'freshness';

app.post('/api/etl/run', async (req: Request, res: Response) => {
  const { mode } = (req.body || {}) as { mode?: EtlMode };
  try {
    const task = async () => {
      switch (mode) {
        case 'ingest':
          await ingestCsvStaging();
          break;
        case 'duplicates':
          await detectDuplicateCaregivers();
          await detectDuplicateVisits();
          break;
        case 'merge_caregivers':
          await mergeCaregivers();
          break;
        case 'merge_visits':
          await mergeVisits();
          break;
        case 'resolve':
          await resolveOrphanedVisits();
          break;
        case 'derived':
          await computeDailyHours();
          break;
        case 'anomalies':
          await anomalyChecks();
          break;
        case 'freshness':
          await updateFreshnessStatus();
          break;
        case 'full':
        default:
          await runETLPipeline();
      }
    };

    const result = await withEtlLock(task);
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, logs: [e instanceof Error ? e.message : String(e)] });
  }
});

app.post('/api/system/cleanup', async (req: Request, res: Response) => {
  const logs: string[] = [];
  
  try {
    logs.push('Starting full system cleanup...');
    
    // Step 1: Stop and remove containers
    logs.push('Stopping Docker containers...');
    try {
      await execAsync('docker-compose down', { cwd: process.cwd() });
      logs.push('✓ Containers stopped and removed');
    } catch (e: any) {
      logs.push(`⚠️  Warning: ${e.message}`);
    }
    
    // Step 2: Remove volumes
    logs.push('Removing Docker volumes...');
    try {
      await execAsync('docker-compose down -v', { cwd: process.cwd() });
      logs.push('✓ Volumes removed');
    } catch (e: any) {
      logs.push(`⚠️  Warning: ${e.message}`);
    }
    
    // Step 3: Remove orphaned containers and volumes
    logs.push('Cleaning up orphaned resources...');
    try {
      await execAsync('docker container prune -f');
      await execAsync('docker volume prune -f');
      logs.push('✓ Orphaned resources cleaned');
    } catch (e: any) {
      logs.push(`⚠️  Warning: ${e.message}`);
    }
    
    // Step 4: Start containers again
    logs.push('Starting containers with fresh volumes...');
    try {
      await execAsync('docker-compose up -d', { cwd: process.cwd() });
      logs.push('✓ Containers started');
    } catch (e: any) {
      logs.push(`⚠️  Error starting containers: ${e.message}`);
      return res.status(500).json({ success: false, logs });
    }
    
    // Step 5: Wait for PostgreSQL to be ready (with retries)
    logs.push('Waiting for PostgreSQL to be ready...');
    let dbReady = false;
    for (let i = 0; i < 10; i++) {
      try {
        await db.raw('SELECT 1');
        dbReady = true;
        logs.push('✓ PostgreSQL is ready');
        break;
      } catch (e) {
        await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2 seconds between retries
      }
    }
    
    if (!dbReady) {
      logs.push('⚠️  Warning: Could not connect to PostgreSQL. Tables will be recreated by migrations anyway.');
    } else {
      // Step 6: Drop all tables
      logs.push('Dropping all tables...');
      try {
        // Get all table names
        const tables = await db.raw(`
          SELECT tablename 
          FROM pg_tables 
          WHERE schemaname = 'public'
        `);
        
        const tableNames = (tables.rows || []).map((t: any) => t.tablename);
        
        if (tableNames.length > 0) {
          // Drop all tables
          await db.raw(`DROP TABLE IF EXISTS ${tableNames.map((t: string) => `"${t}"`).join(', ')} CASCADE`);
          logs.push(`✓ Dropped ${tableNames.length} tables`);
        } else {
          logs.push('✓ No tables to drop');
        }
      } catch (e: any) {
        logs.push(`⚠️  Warning: ${e.message}`);
        logs.push('Note: Tables will be recreated by migrations anyway');
      }
    }
    
    // Step 7: Re-run migrations
    logs.push('Running migrations...');
    try {
      await execAsync('npm run migrate', { cwd: process.cwd() });
      logs.push('✓ Migrations completed');
    } catch (e: any) {
      logs.push(`⚠️  Error running migrations: ${e.message}`);
      return res.status(500).json({ success: false, logs });
    }
    
    logs.push('✅ Full system cleanup completed successfully!');
    res.json({ success: true, logs });
  } catch (e) {
    logs.push(`❌ Error: ${e instanceof Error ? e.message : String(e)}`);
    res.status(500).json({ success: false, logs });
  }
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  await closeDb().catch(() => void 0);
  process.exit(0);
});
process.on('SIGINT', async () => {
  await closeDb().catch(() => void 0);
  process.exit(0);
});

const port = process.env.API_PORT ? Number(process.env.API_PORT) : 4000;
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`API server running on http://localhost:${port}`);
});


