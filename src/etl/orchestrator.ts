import { ingestCsvStaging } from './jobs/ingest_csv_staging';
import { detectDuplicateCaregivers } from './jobs/detect_duplicate_caregivers';
import { detectDuplicateVisits } from './jobs/detect_duplicate_visits';
import { mergeCaregivers } from './jobs/merge_caregivers';
import { mergeVisits } from './jobs/merge_visits';
import { resolveOrphanedVisits } from './jobs/resolve_orphaned_visits';
import { computeDailyHours } from './jobs/compute_daily_hours';
import { anomalyChecks } from './jobs/anomaly_checks';
import { updateFreshnessStatus } from './jobs/freshness_status';
import { logger } from '@lib/logger';
import { closeDb } from '@lib/db';

/**
 * ETL Orchestrator: Executes the full ETL DAG
 * 
 * Job DAG:
 * 1. ingest_csv_staging
 * 2. detect_duplicate_caregivers (depends on 1) - NEW
 * 3. detect_duplicate_visits (depends on 1) - NEW
 * 4. merge_caregivers (depends on 1, 2)
 * 5. merge_visits (depends on 1, 3, 4)
 * 6. resolve_orphaned_visits (depends on 5) - NEW
 * 7. compute_daily_hours (depends on 5, 6)
 * 8. anomaly_checks (depends on 4, 5)
 * 9. freshness_status (depends on all)
 */
export async function runETLPipeline(): Promise<void> {
  logger.info('Starting ETL Pipeline Orchestration');
  const startTime = Date.now();

  try {
    // Step 1: Ingest CSV to staging
    logger.info('=== Step 1: CSV Ingestion ===');
    await ingestCsvStaging();

    // Step 2: Detect duplicate caregivers (exact + semantic)
    logger.info('=== Step 2: Duplicate Caregiver Detection ===');
    await detectDuplicateCaregivers();

    // Step 3: Detect duplicate visits (exact + overlapping)
    logger.info('=== Step 3: Duplicate Visit Detection ===');
    await detectDuplicateVisits();

    // Step 4: Merge caregivers
    logger.info('=== Step 4: Merge Caregivers ===');
    await mergeCaregivers();

    // Step 5: Merge visits (depends on caregivers for FK)
    logger.info('=== Step 5: Merge Visits ===');
    await mergeVisits();

    // Step 6: Resolve orphaned visits
    logger.info('=== Step 6: Resolve Orphaned Visits ===');
    await resolveOrphanedVisits();

    // Step 7: Re-merge visits to pick up auto-resolved caregiver_ids
    logger.info('=== Step 7: Re-Merge Visits (apply resolutions) ===');
    await mergeVisits();

    // Step 8: Compute derived metrics
    logger.info('=== Step 8: Compute Daily Hours ===');
    await computeDailyHours();

    // Step 9: Anomaly checks
    logger.info('=== Step 9: Anomaly Checks ===');
    await anomalyChecks();

    // Step 10: Update freshness status
    logger.info('=== Step 10: Freshness Status Update ===');
    await updateFreshnessStatus();

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    logger.info(`ETL Pipeline completed successfully in ${duration}s`);
  } catch (error) {
    logger.error('ETL Pipeline failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  runETLPipeline()
    .then(async () => {
      await closeDb();
      process.exit(0);
    })
    .catch(async (error) => {
      logger.error('ETL Pipeline execution failed', { error });
      await closeDb();
      process.exit(1);
    });
}

