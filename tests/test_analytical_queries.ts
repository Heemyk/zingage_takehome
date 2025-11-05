import { db } from '../src/lib/db';
import { logger } from '../src/lib/logger';
import { closeDb } from '../src/lib/db';

/**
 * Comprehensive query tests for analytical queries
 * Tests all business-critical queries defined in requirements
 */
async function testAnalyticalQueries() {
  logger.info('Starting Analytical Query Tests');

  try {
    // ============================================
    // 1. CAREGIVER RELIABILITY & ATTENDANCE
    // ============================================
    
    logger.info('\n=== 1. CAREGIVER RELIABILITY & ATTENDANCE ===');

    // Top Performers - Completed Visits
    logger.info('\n--- Top Performers (Completed Visits) ---');
    logger.info('Definition: Has clock_in AND clock_out, duration > 5min, status not null/negative');
    
    const topPerformers = await db('visits')
      .select(
        'visits.caregiver_id',
        db.raw(`caregivers.first_name || ' ' || caregivers.last_name as caregiver_name`),
        db.raw('COUNT(*) as completed_visits')
      )
      .join('caregivers', 'visits.caregiver_id', 'caregivers.caregiver_id')
      .whereNotNull('visits.clock_in_actual_datetime')
      .whereNotNull('visits.clock_out_actual_datetime')
      .where('visits.duration_minutes', '>', 5)
      .where(function() {
        this.whereNotNull('visits.status').andWhere('visits.status', '>=', 0);
      })
      .groupBy('visits.caregiver_id', 'caregivers.first_name', 'caregivers.last_name')
      .orderBy('completed_visits', 'desc')
      .limit(10);
    
    logger.info(`Found ${topPerformers.length} top performers`);
    topPerformers.forEach((p, i) => {
      logger.info(`${i + 1}. ${p.caregiver_name} (${p.caregiver_id}): ${p.completed_visits} completed visits`);
    });

    // Reliability Issues
    logger.info('\n--- Reliability Issues ---');
    logger.info('Criteria: Missing clock-out, Late starts (>10min), No-shows');
    
    const reliabilityIssues = await db('visits')
      .select(
        'visits.caregiver_id',
        db.raw(`caregivers.first_name || ' ' || caregivers.last_name as caregiver_name`),
        db.raw(`COUNT(*) FILTER (WHERE visits.clock_out_actual_datetime IS NULL 
          AND visits.clock_in_actual_datetime IS NOT NULL) as missing_checkout`),
        db.raw(`COUNT(*) FILTER (WHERE visits.is_late_start = true) as late_starts`),
        db.raw(`COUNT(*) FILTER (WHERE visits.is_no_show = true) as no_shows`),
        db.raw(`COUNT(*) as total_visits`)
      )
      .join('caregivers', 'visits.caregiver_id', 'caregivers.caregiver_id')
      .groupBy('visits.caregiver_id', 'caregivers.first_name', 'caregivers.last_name')
      .havingRaw(
        `COUNT(*) FILTER (WHERE visits.clock_out_actual_datetime IS NULL 
          AND visits.clock_in_actual_datetime IS NOT NULL) > 0 
          OR COUNT(*) FILTER (WHERE visits.is_late_start = true) > 0 
          OR COUNT(*) FILTER (WHERE visits.is_no_show = true) > 0`
      )
      .orderBy('missing_checkout', 'desc')
      .limit(10);
    
    logger.info(`Found ${reliabilityIssues.length} caregivers with reliability issues`);
    reliabilityIssues.forEach((c, i) => {
      logger.info(`${i + 1}. ${c.caregiver_name}: ${c.missing_checkout} missing checkout, ${c.late_starts} late starts, ${c.no_shows} no-shows (${c.total_visits} total)`);
    });

    // ============================================
    // 2. VISIT DURATION & OPERATIONAL EFFICIENCY
    // ============================================
    
    logger.info('\n=== 2. VISIT DURATION & OPERATIONAL EFFICIENCY ===');

    // Average Duration
    logger.info('\n--- Average Visit Duration ---');
    
    const avgDuration = await db('visits')
      .select(
        db.raw('AVG(duration_minutes) as avg_duration_minutes'),
        db.raw('AVG(duration_minutes) / 60.0 as avg_duration_hours'),
        db.raw('COUNT(*) FILTER (WHERE duration_minutes IS NOT NULL) as visits_with_duration'),
        db.raw('COUNT(*) as total_visits')
      )
      .whereNotNull('duration_minutes')
      .where('duration_minutes', '>', 0)
      .first();
    
    // PostgreSQL returns numeric values as strings, so parse them
    const avgMinutes = parseFloat(avgDuration?.avg_duration_minutes || '0') || 0;
    const avgHours = parseFloat(avgDuration?.avg_duration_hours || '0') || 0;
    
    logger.info(`Average duration: ${avgMinutes.toFixed(2)} minutes (${avgHours.toFixed(2)} hours)`);
    logger.info(`Visits with duration: ${avgDuration?.visits_with_duration} / ${avgDuration?.total_visits}`);

    // Duration Outliers (IQR Method)
    logger.info('\n--- Duration Outliers (IQR Method) ---');
    
    const durationStats = await db('visits')
      .select(
        db.raw('PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY duration_minutes) as q1'),
        db.raw('PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY duration_minutes) as median'),
        db.raw('PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY duration_minutes) as q3')
      )
      .whereNotNull('duration_minutes')
      .where('duration_minutes', '>', 0)
      .first();
    
    const q1 = parseFloat(durationStats?.q1 || '0');
    const median = parseFloat(durationStats?.median || '0');
    const q3 = parseFloat(durationStats?.q3 || '0');
    const iqr = q3 - q1;
    const lowerBound = q1 - 1.5 * iqr;
    const upperBound = q3 + 1.5 * iqr;
    
    logger.info(`Duration stats: Q1=${q1.toFixed(2)}, Median=${median.toFixed(2)}, Q3=${q3.toFixed(2)}, IQR=${iqr.toFixed(2)}`);
    logger.info(`Outlier bounds: < ${lowerBound.toFixed(2)} min or > ${upperBound.toFixed(2)} min`);

    const outliers = await db('visits')
      .select(
        'carelog_id',
        'caregiver_id',
        'start_datetime',
        'duration_minutes',
        db.raw(`CASE WHEN duration_minutes::numeric < ? THEN 'short' ELSE 'long' END as outlier_type`, [lowerBound])
      )
      .whereNotNull('duration_minutes')
      .where(function() {
        this.whereRaw('duration_minutes::numeric < ?', [lowerBound])
          .orWhereRaw('duration_minutes::numeric > ?', [upperBound]);
      })
      .orderBy('duration_minutes', 'desc')
      .limit(10);
    
    logger.info(`Found ${outliers.length} outlier visits (showing top 10)`);
    outliers.forEach((o, i) => {
      logger.info(`${i + 1}. Visit ${o.carelog_id}: ${o.duration_minutes} min (${o.outlier_type} outlier)`);
    });

    // ============================================
    // 3. DOCUMENTATION PATTERNS & DATA QUALITY
    // ============================================
    
    logger.info('\n=== 3. DOCUMENTATION PATTERNS & DATA QUALITY ===');

    // Detailed Documentation Providers
    logger.info('\n--- Detailed Documentation Providers ---');
    logger.info('Criteria: ≥100 chars in ≥70% of visits');
    
    const detailedDocProviders = await db('visits')
      .select(
        'visits.caregiver_id',
        db.raw(`caregivers.first_name || ' ' || caregivers.last_name as caregiver_name`),
        db.raw(`COUNT(*) FILTER (WHERE visits.general_comment_char_count >= 100) as detailed_comments`),
        db.raw(`COUNT(*) as total_visits`),
        db.raw(`AVG(visits.general_comment_char_count) as avg_comment_length`),
        db.raw(`COUNT(*) FILTER (WHERE visits.general_comment_char_count >= 100)::float / COUNT(*)::float as detailed_ratio`)
      )
      .join('caregivers', 'visits.caregiver_id', 'caregivers.caregiver_id')
      .whereNotNull('visits.general_comment_char_count')
      .groupBy('visits.caregiver_id', 'caregivers.first_name', 'caregivers.last_name')
      .havingRaw('COUNT(*) FILTER (WHERE visits.general_comment_char_count >= 100)::float / COUNT(*)::float >= 0.7')
      .orderBy('detailed_ratio', 'desc')
      .limit(10);
    
    logger.info(`Found ${detailedDocProviders.length} caregivers with detailed documentation`);
    detailedDocProviders.forEach((c, i) => {
      // Parse numeric values from PostgreSQL
      const detailedRatio = parseFloat(String(c.detailed_ratio || '0')) || 0;
      const avgCommentLength = parseFloat(String(c.avg_comment_length || '0')) || 0;
      logger.info(`${i + 1}. ${c.caregiver_name}: ${c.detailed_comments}/${c.total_visits} visits (${(detailedRatio * 100).toFixed(1)}%) - avg ${avgCommentLength.toFixed(0)} chars`);
    });

    // Data Quality Check
    logger.info('\n--- Documentation Data Quality Issues ---');
    
    const dataQualityIssues = await db('anomaly_log')
      .select(
        'issue_type',
        'severity',
        db.raw('COUNT(*) as count')
      )
      .where(function() {
        this.where('issue_type', 'like', '%duration%')
          .orWhere('issue_type', 'like', '%documentation%')
          .orWhere('issue_type', 'like', '%missing%');
      })
      .groupBy('issue_type', 'severity')
      .orderBy('count', 'desc');
    
    logger.info(`Found ${dataQualityIssues.length} types of data quality issues:`);
    dataQualityIssues.forEach((issue, i) => {
      logger.info(`${i + 1}. ${issue.issue_type} (${issue.severity}): ${issue.count} occurrences`);
    });

    // ============================================
    // 4. CAREGIVER OVERTIME ANALYSIS
    // ============================================
    
    logger.info('\n=== 4. CAREGIVER OVERTIME ANALYSIS ===');

    // Weekly Overtime (40+ hours)
    logger.info('\n--- Overtime Identification (40+ hours/week) ---');
    
    const overtimeCaregivers = await db('caregiver_daily_hours')
      .select(
        'caregiver_daily_hours.caregiver_id',
        db.raw(`caregivers.first_name || ' ' || caregivers.last_name as caregiver_name`),
        'caregivers.agency_id',
        db.raw(`DATE_TRUNC('week', caregiver_daily_hours.date) as week_start`),
        db.raw('SUM(caregiver_daily_hours.total_minutes) / 60.0 as weekly_hours'),
        db.raw('SUM(caregiver_daily_hours.visit_count) as weekly_visits'),
        db.raw('COUNT(DISTINCT caregiver_daily_hours.date) as days_worked')
      )
      .join('caregivers', 'caregiver_daily_hours.caregiver_id', 'caregivers.caregiver_id')
      .where('caregiver_daily_hours.date', '>=', db.raw("NOW() - INTERVAL '4 weeks'"))
      .groupBy('caregiver_daily_hours.caregiver_id', 'caregivers.first_name', 'caregivers.last_name', 'caregivers.agency_id', db.raw("DATE_TRUNC('week', caregiver_daily_hours.date)"))
      .havingRaw('SUM(caregiver_daily_hours.total_minutes) > 40 * 60')
      .orderBy('weekly_hours', 'desc')
      .limit(10);
    
    logger.info(`Found ${overtimeCaregivers.length} caregivers with overtime (showing top 10)`);
    overtimeCaregivers.forEach((c, i) => {
      // Parse numeric values from PostgreSQL
      const weeklyHours = parseFloat(String(c.weekly_hours || '0')) || 0;
      logger.info(`${i + 1}. ${c.caregiver_name} (${c.agency_id}): ${weeklyHours.toFixed(2)} hours/week, ${c.weekly_visits} visits, ${c.days_worked} days`);
    });

    // Overtime Patterns by Agency
    logger.info('\n--- Overtime Patterns by Agency ---');
    
    const agencyOvertime = await db.raw(`
      WITH overtime_caregivers AS (
        SELECT 
          caregiver_id, 
          DATE_TRUNC('week', date) as week_start,
          SUM(total_minutes) / 60.0 as weekly_hours
        FROM caregiver_daily_hours
        WHERE date >= NOW() - INTERVAL '4 weeks'
        GROUP BY caregiver_id, DATE_TRUNC('week', date)
        HAVING SUM(total_minutes) > 40 * 60
      )
      SELECT 
        c.agency_id,
        oc.week_start,
        COUNT(DISTINCT oc.caregiver_id) as caregivers_with_overtime,
        AVG(oc.weekly_hours) as avg_overtime_hours
      FROM overtime_caregivers oc
      JOIN caregivers c ON oc.caregiver_id = c.caregiver_id
      GROUP BY c.agency_id, oc.week_start
      ORDER BY caregivers_with_overtime DESC
    `);
    
    const agencyOvertimeRows = agencyOvertime.rows || [];
    logger.info(`Found ${agencyOvertimeRows.length} agency/week combinations with overtime patterns`);
    agencyOvertimeRows.forEach((a: any, i: number) => {
      // Parse numeric values from PostgreSQL
      const avgOvertimeHours = parseFloat(String(a.avg_overtime_hours || '0')) || 0;
      const weekStart = a.week_start ? new Date(a.week_start).toISOString().split('T')[0] : 'N/A';
      logger.info(`${i + 1}. Agency ${a.agency_id} (week ${weekStart}): ${a.caregivers_with_overtime} caregivers, avg ${avgOvertimeHours.toFixed(2)} hours/week`);
    });

    // ============================================
    // 5. SCHEDULE PATTERNS & OVERTIME CORRELATION
    // ============================================
    
    logger.info('\n=== 5. SCHEDULE PATTERNS & OVERTIME CORRELATION ===');

    // Compare schedule patterns for caregivers with vs without overtime
    logger.info('\n--- Schedule Patterns: Overtime vs Non-Overtime Caregivers ---');
    
    const schedulePatterns = await db.raw(`
      WITH caregiver_weekly_hours AS (
        SELECT 
          cdh.caregiver_id,
          DATE_TRUNC('week', cdh.date) as week_start,
          SUM(cdh.total_minutes) / 60.0 as weekly_hours
        FROM caregiver_daily_hours cdh
        WHERE cdh.date >= NOW() - INTERVAL '4 weeks'
        GROUP BY cdh.caregiver_id, DATE_TRUNC('week', cdh.date)
      ),
      overtime_flag AS (
        SELECT 
          caregiver_id,
          week_start,
          CASE WHEN weekly_hours > 40 THEN true ELSE false END as has_overtime
        FROM caregiver_weekly_hours
      ),
      visit_patterns AS (
        SELECT 
          v.caregiver_id,
          of.week_start,
          of.has_overtime,
          -- Time of day patterns
          EXTRACT(HOUR FROM v.start_datetime) as start_hour,
          EXTRACT(DOW FROM v.start_datetime) as day_of_week, -- 0=Sunday, 6=Saturday
          v.duration_minutes,
          -- Shift length categories
          CASE 
            WHEN v.duration_minutes < 240 THEN 'short (<4hrs)'
            WHEN v.duration_minutes < 480 THEN 'medium (4-8hrs)'
            ELSE 'long (>8hrs)'
          END as shift_category,
          -- Time of day categories
          CASE 
            WHEN EXTRACT(HOUR FROM v.start_datetime) < 6 THEN 'night (12am-6am)'
            WHEN EXTRACT(HOUR FROM v.start_datetime) < 12 THEN 'morning (6am-12pm)'
            WHEN EXTRACT(HOUR FROM v.start_datetime) < 18 THEN 'afternoon (12pm-6pm)'
            ELSE 'evening (6pm-12am)'
          END as time_of_day
        FROM visits v
        JOIN overtime_flag of ON v.caregiver_id = of.caregiver_id
          AND DATE_TRUNC('week', v.start_datetime) = of.week_start
        WHERE v.start_datetime >= NOW() - INTERVAL '4 weeks'
          AND v.duration_minutes IS NOT NULL
          AND v.duration_minutes > 0
      )
      SELECT 
        has_overtime,
        -- Day of week patterns
        COUNT(*) FILTER (WHERE day_of_week IN (0, 6)) as weekend_visits,
        COUNT(*) FILTER (WHERE day_of_week BETWEEN 1 AND 5) as weekday_visits,
        COUNT(*) FILTER (WHERE day_of_week IN (0, 6))::float / NULLIF(COUNT(*), 0) as weekend_ratio,
        -- Time of day patterns
        COUNT(*) FILTER (WHERE time_of_day = 'morning (6am-12pm)') as morning_visits,
        COUNT(*) FILTER (WHERE time_of_day = 'afternoon (12pm-6pm)') as afternoon_visits,
        COUNT(*) FILTER (WHERE time_of_day = 'evening (6pm-12am)') as evening_visits,
        COUNT(*) FILTER (WHERE time_of_day = 'night (12am-6am)') as night_visits,
        -- Shift duration patterns
        COUNT(*) FILTER (WHERE shift_category = 'short (<4hrs)') as short_shifts,
        COUNT(*) FILTER (WHERE shift_category = 'medium (4-8hrs)') as medium_shifts,
        COUNT(*) FILTER (WHERE shift_category = 'long (>8hrs)') as long_shifts,
        AVG(duration_minutes) as avg_shift_duration,
        AVG(start_hour) as avg_start_hour,
        COUNT(*) as total_visits
      FROM visit_patterns
      GROUP BY has_overtime
      ORDER BY has_overtime DESC
    `);

    const patterns = schedulePatterns.rows || [];
    logger.info(`Schedule pattern comparison:`);
    patterns.forEach((p: any) => {
      const status = p.has_overtime ? 'WITH OVERTIME' : 'NO OVERTIME';
      const weekendRatio = parseFloat(String(p.weekend_ratio || '0')) || 0;
      const avgShiftDuration = parseFloat(String(p.avg_shift_duration || '0')) || 0;
      const avgStartHour = parseFloat(String(p.avg_start_hour || '0')) || 0;
      
      logger.info(`\n${status}:`);
      logger.info(`  Total visits: ${p.total_visits}`);
      logger.info(`  Weekend ratio: ${(weekendRatio * 100).toFixed(1)}% (${p.weekend_visits} weekend, ${p.weekday_visits} weekday)`);
      logger.info(`  Time of day: Morning ${p.morning_visits}, Afternoon ${p.afternoon_visits}, Evening ${p.evening_visits}, Night ${p.night_visits}`);
      logger.info(`  Shift duration: Short ${p.short_shifts}, Medium ${p.medium_shifts}, Long ${p.long_shifts}`);
      logger.info(`  Avg shift duration: ${(avgShiftDuration / 60).toFixed(2)} hours`);
      logger.info(`  Avg start hour: ${avgStartHour.toFixed(1)}:00`);
    });

    // Day of week overtime correlation
    logger.info('\n--- Overtime by Day of Week ---');
    
    const dayOfWeekOvertime = await db.raw(`
      WITH caregiver_weekly_hours AS (
        SELECT 
          cdh.caregiver_id,
          DATE_TRUNC('week', cdh.date) as week_start,
          SUM(cdh.total_minutes) / 60.0 as weekly_hours
        FROM caregiver_daily_hours cdh
        WHERE cdh.date >= NOW() - INTERVAL '4 weeks'
        GROUP BY cdh.caregiver_id, DATE_TRUNC('week', cdh.date)
      ),
      overtime_caregivers AS (
        SELECT DISTINCT caregiver_id, week_start
        FROM caregiver_weekly_hours
        WHERE weekly_hours > 40
      ),
      visit_days AS (
        SELECT 
          v.caregiver_id,
          DATE(v.start_datetime) as visit_date,
          EXTRACT(DOW FROM v.start_datetime) as day_of_week,
          CASE WHEN oc.caregiver_id IS NOT NULL THEN true ELSE false END as has_overtime
        FROM visits v
        LEFT JOIN overtime_caregivers oc ON v.caregiver_id = oc.caregiver_id
          AND DATE_TRUNC('week', v.start_datetime) = oc.week_start
        WHERE v.start_datetime >= NOW() - INTERVAL '4 weeks'
          AND v.duration_minutes IS NOT NULL
          AND v.duration_minutes > 0
      )
      SELECT 
        CASE day_of_week
          WHEN 0 THEN 'Sunday'
          WHEN 1 THEN 'Monday'
          WHEN 2 THEN 'Tuesday'
          WHEN 3 THEN 'Wednesday'
          WHEN 4 THEN 'Thursday'
          WHEN 5 THEN 'Friday'
          WHEN 6 THEN 'Saturday'
        END as day_name,
        day_of_week,
        COUNT(*) FILTER (WHERE has_overtime = true) as visits_with_overtime_caregivers,
        COUNT(*) FILTER (WHERE has_overtime = false) as visits_without_overtime_caregivers,
        COUNT(*) FILTER (WHERE has_overtime = true)::float / NULLIF(COUNT(*), 0) as overtime_ratio
      FROM visit_days
      GROUP BY day_of_week
      ORDER BY day_of_week
    `);

    const dayPatterns = dayOfWeekOvertime.rows || [];
    logger.info(`Overtime visits by day of week:`);
    dayPatterns.forEach((d: any) => {
      const overtimeRatio = parseFloat(String(d.overtime_ratio || '0')) || 0;
      logger.info(`  ${d.day_name}: ${(overtimeRatio * 100).toFixed(1)}% overtime (${d.visits_with_overtime_caregivers} with overtime, ${d.visits_without_overtime_caregivers} without)`);
    });

    // Consecutive days pattern
    logger.info('\n--- Consecutive Days Worked vs Overtime ---');
    
    const consecutiveDaysPattern = await db.raw(`
      WITH caregiver_weekly_hours AS (
        SELECT 
          cdh.caregiver_id,
          DATE_TRUNC('week', cdh.date) as week_start,
          SUM(cdh.total_minutes) / 60.0 as weekly_hours
        FROM caregiver_daily_hours cdh
        WHERE cdh.date >= NOW() - INTERVAL '4 weeks'
        GROUP BY cdh.caregiver_id, DATE_TRUNC('week', cdh.date)
      ),
      overtime_flag AS (
        SELECT 
          caregiver_id,
          week_start,
          CASE WHEN weekly_hours > 40 THEN true ELSE false END as has_overtime
        FROM caregiver_weekly_hours
      ),
      daily_work AS (
        SELECT 
          cdh.caregiver_id,
          cdh.date,
          of.has_overtime,
          ROW_NUMBER() OVER (PARTITION BY cdh.caregiver_id, of.has_overtime ORDER BY cdh.date) as rn,
          cdh.date - (ROW_NUMBER() OVER (PARTITION BY cdh.caregiver_id, of.has_overtime ORDER BY cdh.date) || ' days')::interval as grp
        FROM caregiver_daily_hours cdh
        JOIN overtime_flag of ON cdh.caregiver_id = of.caregiver_id
          AND DATE_TRUNC('week', cdh.date) = of.week_start
        WHERE cdh.date >= NOW() - INTERVAL '4 weeks'
      ),
      consecutive_days AS (
        SELECT 
          caregiver_id,
          has_overtime,
          COUNT(*) as consecutive_days_count
        FROM daily_work
        GROUP BY caregiver_id, has_overtime, grp
      )
      SELECT 
        has_overtime,
        AVG(consecutive_days_count) as avg_consecutive_days,
        PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY consecutive_days_count) as median_consecutive_days,
        MAX(consecutive_days_count) as max_consecutive_days,
        COUNT(*) as caregivers_analyzed
      FROM consecutive_days
      GROUP BY has_overtime
      ORDER BY has_overtime DESC
    `);

    const consecutivePatterns = consecutiveDaysPattern.rows || [];
    logger.info(`Consecutive days worked patterns:`);
    consecutivePatterns.forEach((c: any) => {
      const status = c.has_overtime ? 'WITH OVERTIME' : 'NO OVERTIME';
      const avgDays = parseFloat(String(c.avg_consecutive_days || '0')) || 0;
      const medianDays = parseFloat(String(c.median_consecutive_days || '0')) || 0;
      logger.info(`  ${status}:`);
      logger.info(`    Avg consecutive days: ${avgDays.toFixed(1)}`);
      logger.info(`    Median consecutive days: ${medianDays.toFixed(1)}`);
      logger.info(`    Max consecutive days: ${c.max_consecutive_days}`);
      logger.info(`    Caregivers analyzed: ${c.caregivers_analyzed}`);
    });

    logger.info('\n=== All Query Tests Completed Successfully ===');
  } catch (error) {
    logger.error('Query test failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    await closeDb();
  }
}

if (require.main === module) {
  testAnalyticalQueries()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Query test execution failed', { error });
      process.exit(1);
    });
}

