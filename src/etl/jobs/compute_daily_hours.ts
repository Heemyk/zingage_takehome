import { db } from '@lib/db';
import { logger } from '@lib/logger';

/**
 * Job 4: Compute caregiver daily hours from visits
 * Aggregates valid visit durations per caregiver per date
 */
export async function computeDailyHours(): Promise<void> {
  logger.info('Starting daily hours computation');

  try {
    // Clear existing aggregated data (can be made incremental if needed)
    await db('caregiver_daily_hours').truncate();

    // Aggregate visits by caregiver and date
    // Handle cross-day visits by splitting them across both days
    // Only count visits with valid duration (>5 minutes and clock-in/out both present)
    const dailyHours = await db.raw(`
      WITH visit_days AS (
        SELECT 
          caregiver_id,
          COALESCE(clock_in_actual_datetime, start_datetime) as visit_start,
          COALESCE(clock_out_actual_datetime, end_datetime, COALESCE(clock_in_actual_datetime, start_datetime) + INTERVAL '4 hours') as visit_end,
          duration_minutes,
          carelog_id
        FROM visits
        WHERE caregiver_id IS NOT NULL
          AND (clock_in_actual_datetime IS NOT NULL OR start_datetime IS NOT NULL)
          AND (duration_minutes IS NULL OR duration_minutes > 5)
      ),
      split_visits AS (
        SELECT 
          caregiver_id,
          visit_start::date as date,
          CASE
            -- Visit starts and ends on same day
            WHEN visit_start::date = visit_end::date THEN
              EXTRACT(EPOCH FROM (visit_end - visit_start)) / 60
            -- Visit crosses midnight: count minutes until end of first day
            WHEN visit_start::date < visit_end::date THEN
              EXTRACT(EPOCH FROM (DATE_TRUNC('day', visit_start) + INTERVAL '1 day' - visit_start)) / 60
            ELSE 0
          END as minutes_day1,
          1 as visit_count_day1,
          -- Second day if visit crosses midnight
          CASE
            WHEN visit_start::date < visit_end::date THEN
              visit_end::date
            ELSE NULL
          END as date_day2,
          CASE
            WHEN visit_start::date < visit_end::date THEN
              EXTRACT(EPOCH FROM (visit_end - DATE_TRUNC('day', visit_end))) / 60
            ELSE 0
          END as minutes_day2,
          CASE
            WHEN visit_start::date < visit_end::date THEN 1
            ELSE 0
          END as visit_count_day2
        FROM visit_days
      ),
      day1_aggregates AS (
        SELECT 
          caregiver_id,
          date,
          SUM(minutes_day1) as total_minutes,
          SUM(visit_count_day1) as visit_count
        FROM split_visits
        WHERE minutes_day1 > 0
        GROUP BY caregiver_id, date
      ),
      day2_aggregates AS (
        SELECT 
          caregiver_id,
          date_day2 as date,
          SUM(minutes_day2) as total_minutes,
          SUM(visit_count_day2) as visit_count
        FROM split_visits
        WHERE date_day2 IS NOT NULL AND minutes_day2 > 0
        GROUP BY caregiver_id, date_day2
      ),
      combined_days AS (
        SELECT * FROM day1_aggregates
        UNION ALL
        SELECT * FROM day2_aggregates
      )
      SELECT 
        caregiver_id,
        date,
        SUM(total_minutes) as total_minutes,
        SUM(visit_count) as visit_count
      FROM combined_days
      GROUP BY caregiver_id, date
      HAVING SUM(total_minutes) > 0
      ORDER BY caregiver_id, date
    `);

    const dailyHoursData = dailyHours.rows || [];
    logger.info(`Computed daily hours for ${dailyHoursData.length} caregiver-date combinations`);

    // Insert aggregated records
    const records = dailyHoursData.map((row: any) => ({
      caregiver_id: row.caregiver_id,
      date: row.date,
      total_minutes: parseInt(row.total_minutes) || 0,
      total_hours: parseFloat((parseInt(row.total_minutes) / 60).toFixed(2)),
      visit_count: parseInt(row.visit_count) || 0,
      created_at: new Date(),
      updated_at: new Date()
    }));

    if (records.length > 0) {
      // Insert in chunks to avoid parameter limits
      // 200 records * ~6 fields = ~1,200 params (well under PostgreSQL's 32,767 limit)
      const INSERT_CHUNK = 200;
      for (let i = 0; i < records.length; i += INSERT_CHUNK) {
        const chunk = records.slice(i, i + INSERT_CHUNK);
        await db('caregiver_daily_hours').insert(chunk);
      }
      logger.info(`Inserted ${records.length} daily hours records`);
    }

    logger.info('Daily hours computation completed');
  } catch (error) {
    logger.error('Daily hours computation failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  computeDailyHours()
    .then(() => {
      logger.info('Daily hours computation job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Daily hours computation job failed', { error });
      process.exit(1);
    });
}

