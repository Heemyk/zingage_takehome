import { db } from '@lib/db';
import { logger } from '@lib/logger';

/**
 * Job 5: Anomaly detection and logging
 * Flags data quality issues without corrupting source truth
 */
export async function anomalyChecks(): Promise<void> {
  logger.info('Starting anomaly checks');

  try {
    // Clear old anomalies (optional - could keep historical)
    // await db('anomaly_log').truncate();

    // Collect all anomalies first, then bulk insert
    const allAnomalies: any[] = [];

    // Check for missing caregivers in visits (note: already logged during merge, but check for completeness)
    logger.info('Checking for orphan visits...');
    const orphanVisits = await db('visits')
      .leftJoin('caregivers', 'visits.caregiver_id', 'caregivers.caregiver_id')
      .whereNull('caregivers.id')
      .select('visits.carelog_id', 'visits.caregiver_id');

    for (const visit of orphanVisits) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'caregiver_id',
        issue_type: 'missing_foreign_key',
        details: { caregiver_id: visit.caregiver_id },
        severity: 'error'
      });
    }
    logger.info(`Found ${orphanVisits.length} orphan visits`);

    // Check for negative or absurd durations
    logger.info('Checking for bad durations...');
    const badDurations = await db('visits')
      .where(function() {
        this.where('duration_minutes', '<', 0)
          .orWhere('duration_minutes', '>', 1440); // > 24 hours
      })
      .select('carelog_id', 'duration_minutes');

    for (const visit of badDurations) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'duration_minutes',
        issue_type: 'outlier_duration',
        details: { duration_minutes: visit.duration_minutes },
        severity: 'warning'
      });
    }
    logger.info(`Found ${badDurations.length} bad durations`);

    // Check for missing clock-out
    logger.info('Checking for missing clock-out...');
    const missingClockOut = await db('visits')
      .whereNotNull('clock_in_actual_datetime')
      .whereNull('clock_out_actual_datetime')
      .select('carelog_id', 'clock_in_actual_datetime');

    for (const visit of missingClockOut) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'clock_out_actual_datetime',
        issue_type: 'missing_clock_out',
        details: { clock_in_actual_datetime: visit.clock_in_actual_datetime },
        severity: 'warning'
      });
    }
    logger.info(`Found ${missingClockOut.length} missing clock-out records`);

    // Check for caregivers with missing email
    logger.info('Checking for missing emails...');
    const missingEmail = await db('caregivers')
      .whereNull('email')
      .select('caregiver_id');

    for (const caregiver of missingEmail) {
      allAnomalies.push({
        entity_type: 'caregiver',
        entity_id: caregiver.caregiver_id,
        field_name: 'email',
        issue_type: 'missing_field',
        details: {},
        severity: 'warning'
      });
    }
    logger.info(`Found ${missingEmail.length} missing emails`);

    // Check for visits with very short durations (< 5 minutes)
    logger.info('Checking for short durations...');
    const shortDurations = await db('visits')
      .whereNotNull('duration_minutes')
      .where('duration_minutes', '<', 5)
      .where('duration_minutes', '>', 0)
      .select('carelog_id', 'duration_minutes');

    for (const visit of shortDurations) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'duration_minutes',
        issue_type: 'short_duration',
        details: { duration_minutes: visit.duration_minutes },
        severity: 'warning'
      });
    }
    logger.info(`Found ${shortDurations.length} short duration visits`);

    // Check for simultaneous visits (same caregiver, overlapping time)
    logger.info('Checking for simultaneous visits...');
    const simultaneousVisits = await db.raw(`
      WITH visit_pairs AS (
        SELECT 
          v1.carelog_id as carelog_id_1,
          v2.carelog_id as carelog_id_2,
          v1.caregiver_id,
          GREATEST(v1.start_datetime, v2.start_datetime) as overlap_start,
          LEAST(
            COALESCE(v1.end_datetime, v1.start_datetime + INTERVAL '4 hours'),
            COALESCE(v2.end_datetime, v2.start_datetime + INTERVAL '4 hours')
          ) as overlap_end
        FROM visits v1
        JOIN visits v2 ON 
          v1.caregiver_id = v2.caregiver_id
          AND v1.carelog_id < v2.carelog_id
          AND (
            (v1.start_datetime, COALESCE(v1.end_datetime, v1.start_datetime + INTERVAL '4 hours'))
            OVERLAPS
            (v2.start_datetime, COALESCE(v2.end_datetime, v2.start_datetime + INTERVAL '4 hours'))
          )
        WHERE v1.start_datetime IS NOT NULL
          AND v2.start_datetime IS NOT NULL
      )
      SELECT DISTINCT carelog_id_1 as carelog_id FROM visit_pairs
      UNION
      SELECT DISTINCT carelog_id_2 as carelog_id FROM visit_pairs
    `);

    const simultaneous = simultaneousVisits.rows || [];
    for (const visit of simultaneous) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'start_datetime',
        issue_type: 'simultaneous_visit',
        details: { note: 'Caregiver has overlapping visits - possible data error or split assignment' },
        severity: 'warning'
      });
    }
    logger.info(`Found ${simultaneous.length} visits with simultaneous scheduling`);

    // Check for future-dated visits
    // NOTE: Check scheduled start_datetime OR actual clock_in_actual_datetime (whichever is more relevant)
    logger.info('Checking for future-dated visits...');
    const futureVisits = await db('visits')
      .where(function() {
        // Flag if scheduled start is in future OR clock-in is in future (either is suspicious)
        this.where('start_datetime', '>', db.raw('NOW()'))
          .orWhere(function() {
            this.whereNotNull('clock_in_actual_datetime')
              .where('clock_in_actual_datetime', '>', db.raw('NOW()'));
          });
      })
      .select('carelog_id', 'start_datetime', 'clock_in_actual_datetime');

    for (const visit of futureVisits) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'start_datetime',
        issue_type: 'future_dated',
        details: { start_datetime: visit.start_datetime },
        severity: 'warning'
      });
    }
    logger.info(`Found ${futureVisits.length} future-dated visits`);

    // Check for backdated visits (clock-in >24 hours after scheduled)
    logger.info('Checking for backdated visits...');
    const backdatedVisits = await db('visits')
      .whereNotNull('start_datetime')
      .whereNotNull('clock_in_actual_datetime')
      .whereRaw('EXTRACT(EPOCH FROM (clock_in_actual_datetime - start_datetime)) / 3600 > 24')
      .select('carelog_id', 'start_datetime', 'clock_in_actual_datetime');

    for (const visit of backdatedVisits) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'clock_in_actual_datetime',
        issue_type: 'backdated_visit',
        details: { 
          start_datetime: visit.start_datetime,
          clock_in_actual_datetime: visit.clock_in_actual_datetime,
          hours_late: '>24'
        },
        severity: 'warning'
      });
    }
    logger.info(`Found ${backdatedVisits.length} backdated visits`);

    // Check for status inconsistencies (cancelled but has clock-in)
    logger.info('Checking for status inconsistencies...');
    const statusInconsistencies = await db('visits')
      .whereNotNull('clock_in_actual_datetime')
      .where(function() {
        this.where('status', '<', 0) // Assuming negative status = cancelled
          .orWhere('status', '=', 0); // Or status 0 = cancelled
      })
      .select('carelog_id', 'status', 'clock_in_actual_datetime');

    for (const visit of statusInconsistencies) {
      allAnomalies.push({
        entity_type: 'visit',
        entity_id: visit.carelog_id,
        field_name: 'status',
        issue_type: 'status_inconsistency',
        details: { 
          status: visit.status,
          note: 'Visit marked as cancelled but has clock-in time'
        },
        severity: 'warning'
      });
    }
    logger.info(`Found ${statusInconsistencies.length} status inconsistencies`);

    // Bulk insert all anomalies in chunks
    if (allAnomalies.length > 0) {
      logger.info(`Inserting ${allAnomalies.length} anomalies in chunks...`);
      const INSERT_CHUNK = 200;
      for (let i = 0; i < allAnomalies.length; i += INSERT_CHUNK) {
        const chunk = allAnomalies.slice(i, i + INSERT_CHUNK);
        await db('anomaly_log').insert(chunk);
      }
      logger.info(`Inserted ${allAnomalies.length} anomalies`);
    }

    logger.info(`Anomaly checks completed: ${allAnomalies.length} anomalies logged`);
  } catch (error) {
    logger.error('Anomaly checks failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  anomalyChecks()
    .then(() => {
      logger.info('Anomaly checks job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Anomaly checks job failed', { error });
      process.exit(1);
    });
}

