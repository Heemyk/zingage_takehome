import { db } from '@lib/db';
import { logger } from '@lib/logger';
import { FreshnessStatus } from '@lib/types';

/**
 * Job 6: Update freshness metadata and SLA status
 * Tracks ingestion lag, transform lag, and source event age
 */
export async function updateFreshnessStatus(): Promise<void> {
  logger.info('Starting freshness status update');

  try {
    const now = new Date();

    // Get latest timestamps from source data
    const maxVisitTimestamp = await db('visits')
      .max('start_datetime as max_time')
      .first();

    const maxCaregiverTimestamp = await db('caregivers')
      .max('updated_at as max_time')
      .first();

    const sourceMaxTimestamp = maxVisitTimestamp?.max_time || maxCaregiverTimestamp?.max_time || null;

    // Get freshness metadata
    const freshness = await db('freshness_metadata')
      .where('source_name', 'csv_ingestion')
      .first();

    if (!freshness) {
      logger.warn('Freshness metadata not found, creating initial record');
      await db('freshness_metadata').insert({
        source_name: 'csv_ingestion',
        last_ingested_at: now,
        last_transformed_at: now,
        source_max_timestamp: sourceMaxTimestamp,
        freshness_status: FreshnessStatus.FRESH,
        created_at: now,
        updated_at: now
      });
      return;
    }

    // Calculate lags
    const ingestionLag = freshness.last_ingested_at
      ? Math.round((now.getTime() - freshness.last_ingested_at.getTime()) / (1000 * 60))
      : null;

    const transformLag = freshness.last_transformed_at
      ? Math.round((now.getTime() - freshness.last_transformed_at.getTime()) / (1000 * 60))
      : null;

    // Determine freshness status based on SLAs
    let freshnessStatus: FreshnessStatus = FreshnessStatus.FRESH;

    // App UX: ≤ 15 mins stale ok
    // Ops dashboard: hourly budget
    // Payroll: daily strict boundary
    if (ingestionLag !== null) {
      if (ingestionLag > 1440) { // > 24 hours (payroll boundary)
        freshnessStatus = FreshnessStatus.CRITICAL;
      } else if (ingestionLag > 60) { // > 1 hour (ops dashboard)
        freshnessStatus = FreshnessStatus.STALE;
      }
    }

    if (transformLag !== null) {
      if (transformLag > 1440) {
        freshnessStatus = FreshnessStatus.CRITICAL;
      } else if (transformLag > 60 && freshnessStatus === FreshnessStatus.FRESH) {
        freshnessStatus = FreshnessStatus.STALE;
      }
    }

    // Update freshness metadata
    await db('freshness_metadata')
      .where('source_name', 'csv_ingestion')
      .update({
        last_transformed_at: now,
        source_max_timestamp: sourceMaxTimestamp,
        ingestion_lag_minutes: ingestionLag,
        transform_lag_minutes: transformLag,
        freshness_status: freshnessStatus,
        updated_at: now
      });

    logger.info(`Freshness status updated: ${freshnessStatus} (ingestion lag: ${ingestionLag} min, transform lag: ${transformLag} min)`);
  } catch (error) {
    logger.error('Freshness status update failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  updateFreshnessStatus()
    .then(() => {
      logger.info('Freshness status update job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Freshness status update job failed', { error });
      process.exit(1);
    });
}

