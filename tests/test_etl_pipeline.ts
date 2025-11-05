import { db } from '../src/lib/db';
import { runETLPipeline } from '../src/etl/orchestrator';
import { logger } from '../src/lib/logger';
import { closeDb } from '../src/lib/db';

/**
 * Test script to verify ETL pipeline execution
 * Run with: npm run test:etl
 */
async function testETLPipeline() {
  logger.info('Starting ETL Pipeline Test');

  try {
    // Run the full pipeline
    await runETLPipeline();

    // Verify results
    logger.info('=== Verifying Results ===');

    // Check caregivers
    const caregiverCount = await db('caregivers').count('* as count').first();
    logger.info(`Caregivers in warehouse: ${caregiverCount?.count || 0}`);

    // Check visits
    const visitCount = await db('visits').count('* as count').first();
    logger.info(`Visits in warehouse: ${visitCount?.count || 0}`);

    // Check daily hours
    const dailyHoursCount = await db('caregiver_daily_hours').count('* as count').first();
    logger.info(`Daily hours records: ${dailyHoursCount?.count || 0}`);

    // Check anomalies
    const anomalyCount = await db('anomaly_log').count('* as count').first();
    logger.info(`Anomalies logged: ${anomalyCount?.count || 0}`);

    // Check freshness
    const freshness = await db('freshness_metadata')
      .where('source_name', 'csv_ingestion')
      .first();
    logger.info(`Freshness status: ${freshness?.freshness_status || 'unknown'}`);

    // Sample queries
    logger.info('=== Sample Queries ===');

    // Top caregivers by hours
    const topCaregivers = await db('caregiver_daily_hours')
      .select('caregiver_id', 'date', 'total_hours')
      .orderBy('total_hours', 'desc')
      .limit(5);
    logger.info('Top caregivers by hours:', topCaregivers);

    // Visits with issues
    const visitsWithIssues = await db('visits')
      .where(function() {
        this.where('is_late_start', true)
          .orWhere('is_missing_clock_out', true)
          .orWhere('is_no_show', true);
      })
      .select('carelog_id', 'is_late_start', 'is_missing_clock_out', 'is_no_show')
      .limit(5);
    logger.info('Visits with issues:', visitsWithIssues);

    logger.info('ETL Pipeline test completed successfully');
  } catch (error) {
    logger.error('ETL Pipeline test failed', { error });
    throw error;
  } finally {
    await closeDb();
  }
}

if (require.main === module) {
  testETLPipeline()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Test execution failed', { error });
      process.exit(1);
    });
}

