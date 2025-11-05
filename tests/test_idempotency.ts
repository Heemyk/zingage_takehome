import { db } from '../src/lib/db';
import { ingestCsvStaging } from '../src/etl/jobs/ingest_csv_staging';
import { mergeCaregivers } from '../src/etl/jobs/merge_caregivers';
import { mergeVisits } from '../src/etl/jobs/merge_visits';
import { logger } from '../src/lib/logger';
import { closeDb } from '../src/lib/db';

/**
 * Test idempotency: running the same data twice should not create duplicates
 */
async function testIdempotency() {
  logger.info('Starting Idempotency Test');

  try {
    // First run
    logger.info('=== First Run ===');
    await ingestCsvStaging();
    await mergeCaregivers();
    await mergeVisits();

    const firstCaregiverCount = await db('caregivers').count('* as count').first();
    const firstVisitCount = await db('visits').count('* as count').first();
    logger.info(`After first run: ${firstCaregiverCount?.count} caregivers, ${firstVisitCount?.count} visits`);

    // Second run with same data
    logger.info('=== Second Run (Same Data) ===');
    await ingestCsvStaging();
    await mergeCaregivers();
    await mergeVisits();

    const secondCaregiverCount = await db('caregivers').count('* as count').first();
    const secondVisitCount = await db('visits').count('* as count').first();
    logger.info(`After second run: ${secondCaregiverCount?.count} caregivers, ${secondVisitCount?.count} visits`);

    // Verify counts are the same
    if (
      firstCaregiverCount?.count === secondCaregiverCount?.count &&
      firstVisitCount?.count === secondVisitCount?.count
    ) {
      logger.info('✅ Idempotency test passed: No duplicate records created');
    } else {
      throw new Error('Idempotency test failed: Record counts changed');
    }

    // Verify hash-based updates work
    logger.info('=== Testing Hash-Based Updates ===');
    // Modify a staging record
    await db('caregivers_staging')
      .where('caregiver_id', 'CG001')
      .update({ first_name: 'JohnUpdated' });

    await mergeCaregivers();

    const updatedCaregiver = await db('caregivers')
      .where('caregiver_id', 'CG001')
      .first();
    
    if (updatedCaregiver?.first_name === 'JohnUpdated') {
      logger.info('✅ Hash-based update test passed: Changes detected and applied');
    } else {
      throw new Error('Hash-based update test failed: Changes not applied');
    }

    logger.info('Idempotency test completed successfully');
  } catch (error) {
    logger.error('Idempotency test failed', { error });
    throw error;
  } finally {
    await closeDb();
  }
}

if (require.main === module) {
  testIdempotency()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Test execution failed', { error });
      process.exit(1);
    });
}

