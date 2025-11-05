import { db } from '@lib/db';
import { logger } from '@lib/logger';
import { generateRowHash } from '@lib/hash';

/**
 * Job 2.5: Detect duplicate/overlapping visits in staging
 * Handles TWO types of duplicates:
 * 1. Exact duplicates: Same carelog_id appearing multiple times in staging (idempotency check)
 * 2. Overlapping duplicates: Different carelog_ids with same caregiver + parent + overlapping time
 * Runs after CSV ingestion, before merge
 */
export async function detectDuplicateVisits(): Promise<void> {
  logger.info('Starting duplicate visit detection');

  try {
    let exactDuplicateCount = 0;
    let overlappingDuplicateCount = 0;
    let autoResolvedCount = 0;
    let flaggedForReviewCount = 0;

    // STEP 1: Handle exact duplicates (same carelog_id) within staging
    logger.info('Step 1: Finding exact duplicates (same carelog_id)...');
    
    const exactDuplicates = await db.raw(`
      WITH ranked_visits AS (
        SELECT 
          id,
          carelog_id,
          ROW_NUMBER() OVER (
            PARTITION BY carelog_id 
            ORDER BY 
              CASE WHEN clock_in_actual_datetime IS NOT NULL AND clock_out_actual_datetime IS NOT NULL THEN 1 ELSE 2 END,
              general_comment_char_count DESC NULLS LAST,
              updated_at DESC NULLS LAST
          ) as rn,
          COUNT(*) OVER (PARTITION BY carelog_id) as occurrence_count
        FROM visits_staging
        -- CRITICAL: Exclude visits already in warehouse (idempotency)
        WHERE NOT EXISTS (
          SELECT 1 FROM visits w WHERE w.carelog_id = visits_staging.carelog_id
        )
      )
      SELECT 
        id,
        carelog_id,
        occurrence_count
      FROM ranked_visits
      WHERE rn > 1
    `);

    const exactDupRows = exactDuplicates.rows || [];
    logger.info(`Found ${exactDupRows.length} exact duplicate records to remove`);

    const exactDuplicatesToLog: any[] = [];
    const exactDuplicateIdsToRemove: number[] = [];
    const carelogIdCounts = new Map<string, number>();

    for (const dup of exactDupRows) {
      const carelogId = dup.carelog_id;
      const dupId = parseInt(dup.id);
      
      exactDuplicateIdsToRemove.push(dupId);
      
      // Track counts for logging
      if (!carelogIdCounts.has(carelogId)) {
        carelogIdCounts.set(carelogId, 0);
      }
      carelogIdCounts.set(carelogId, carelogIdCounts.get(carelogId)! + 1);
      
      exactDuplicateCount++;
    }

    // Create log entries for each carelog_id with duplicates
    for (const [carelogId, count] of carelogIdCounts.entries()) {
      exactDuplicatesToLog.push({
        carelog_id_1: carelogId,
        carelog_id_2: carelogId, // Same carelog_id
        duplicate_type: 'exact_duplicate',
        confidence_score: 100.0, // Exact duplicates are 100% confident
        overlap_percentage: 100.0,
        overlap_minutes: null,
        resolution_status: 'auto_merged',
        kept_carelog_id: carelogId,
        notes: `Exact duplicate: ${count + 1} total occurrences, keeping most complete record`
      });
    }

    // Remove exact duplicates from staging (keep the best one)
    if (exactDuplicateIdsToRemove.length > 0) {
      logger.info(`Removing ${exactDuplicateIdsToRemove.length} exact duplicate records from staging...`);
      for (let i = 0; i < exactDuplicateIdsToRemove.length; i += 1000) {
        const chunk = exactDuplicateIdsToRemove.slice(i, i + 1000);
        await db('visits_staging').whereIn('id', chunk).delete();
      }
      autoResolvedCount += exactDuplicateIdsToRemove.length;
      logger.info(`Removed ${exactDuplicateIdsToRemove.length} exact duplicate records`);
    }

    // Log exact duplicates
    if (exactDuplicatesToLog.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < exactDuplicatesToLog.length; i += INSERT_CHUNK) {
        const chunk = exactDuplicatesToLog.slice(i, i + INSERT_CHUNK);
        await db('visit_duplicates').insert(chunk).onConflict(['carelog_id_1', 'carelog_id_2']).ignore();
      }
      logger.info(`Logged ${exactDuplicatesToLog.length} exact duplicate groups`);
    }

    // STEP 2: Handle overlapping duplicates (different carelog_ids, same caregiver+parent+overlapping time)
    // Also handles orphaned visits (invalid caregiver_id) with same parent+overlapping time
    logger.info('Step 2: Finding overlapping visits...');

    // Find overlapping visits using PostgreSQL's OVERLAPS operator
    // Cases:
    // 1. Same valid caregiver_id + parent_id + overlapping time (normal duplicates)
    // 2. Both have invalid caregiver_ids (NULL or not in warehouse) + same parent_id + overlapping time (orphaned duplicates)
    //    This catches orphaned visits even if they have different invalid caregiver_ids
    const overlappingVisits = await db.raw(`
      WITH valid_caregiver_ids AS (
        -- Get all valid caregiver_ids from staging (will be merged) OR warehouse (already merged)
        -- This matches the logic in merge_visits.ts: caregiver_id must exist in caregivers table
        -- But at Step 3, caregivers haven't been merged yet, so check both staging and warehouse
        SELECT DISTINCT caregiver_id 
        FROM caregivers 
        WHERE caregiver_id IS NOT NULL
        UNION
        SELECT DISTINCT caregiver_id
        FROM caregivers_staging
        WHERE caregiver_id IS NOT NULL
      ),
      visit_windows AS (
        SELECT 
          v.carelog_id,
          v.caregiver_id,
          v.parent_id,
          v.agency_id,
          v.start_datetime,
          COALESCE(v.end_datetime, v.start_datetime + INTERVAL '4 hours') as end_datetime,
          v.clock_in_actual_datetime,
          v.clock_out_actual_datetime,
          v.general_comment_char_count,
          -- Mark if caregiver_id is invalid (NULL or not in valid_caregiver_ids)
          CASE 
            WHEN v.caregiver_id IS NULL THEN true
            WHEN NOT EXISTS (SELECT 1 FROM valid_caregiver_ids c WHERE c.caregiver_id = v.caregiver_id) THEN true
            ELSE false
          END as is_invalid_caregiver
        FROM visits_staging v
        WHERE v.start_datetime IS NOT NULL
          AND v.parent_id IS NOT NULL
          -- CRITICAL: Exclude visits already in warehouse (from previous runs/resolutions)
          -- This ensures idempotency - if visit was already merged, don't duplicate-detect it
          AND NOT EXISTS (
            SELECT 1 FROM visits w WHERE w.carelog_id = v.carelog_id
          )
      ),
      overlap_pairs AS (
        SELECT 
          v1.carelog_id as carelog_id_1,
          v2.carelog_id as carelog_id_2,
          v1.caregiver_id,
          v1.parent_id,
          v1.agency_id,
          v1.is_invalid_caregiver as is_invalid_caregiver_1,
          v2.is_invalid_caregiver as is_invalid_caregiver_2,
          GREATEST(v1.start_datetime, v2.start_datetime) as overlap_start,
          LEAST(v1.end_datetime, v2.end_datetime) as overlap_end,
          EXTRACT(EPOCH FROM (LEAST(v1.end_datetime, v2.end_datetime) - GREATEST(v1.start_datetime, v2.start_datetime))) / 60 as overlap_minutes,
          -- Calculate overlap percentage: overlap duration / shorter of the two durations
          CASE
            WHEN LEAST(EXTRACT(EPOCH FROM (v1.end_datetime - v1.start_datetime)) / 60,
                       EXTRACT(EPOCH FROM (v2.end_datetime - v2.start_datetime)) / 60) > 0
            THEN (EXTRACT(EPOCH FROM (LEAST(v1.end_datetime, v2.end_datetime) - GREATEST(v1.start_datetime, v2.start_datetime))) / 60) /
                 LEAST(EXTRACT(EPOCH FROM (v1.end_datetime - v1.start_datetime)) / 60,
                       EXTRACT(EPOCH FROM (v2.end_datetime - v2.start_datetime)) / 60) * 100
            ELSE 0
          END as overlap_percentage,
          -- Calculate durations on the fly for comparison
          CASE
            WHEN v1.clock_in_actual_datetime IS NOT NULL AND v1.clock_out_actual_datetime IS NOT NULL
            THEN EXTRACT(EPOCH FROM (v1.clock_out_actual_datetime - v1.clock_in_actual_datetime)) / 60
            ELSE EXTRACT(EPOCH FROM (v1.end_datetime - v1.start_datetime)) / 60
          END as duration_1,
          CASE
            WHEN v2.clock_in_actual_datetime IS NOT NULL AND v2.clock_out_actual_datetime IS NOT NULL
            THEN EXTRACT(EPOCH FROM (v2.clock_out_actual_datetime - v2.clock_in_actual_datetime)) / 60
            ELSE EXTRACT(EPOCH FROM (v2.end_datetime - v2.start_datetime)) / 60
          END as duration_2,
          CASE 
            WHEN v1.clock_in_actual_datetime IS NOT NULL AND v1.clock_out_actual_datetime IS NOT NULL 
                 AND (v2.clock_in_actual_datetime IS NULL OR v2.clock_out_actual_datetime IS NULL)
            THEN 1
            WHEN v2.clock_in_actual_datetime IS NOT NULL AND v2.clock_out_actual_datetime IS NOT NULL 
                 AND (v1.clock_in_actual_datetime IS NULL OR v1.clock_out_actual_datetime IS NULL)
            THEN 2
            WHEN v1.general_comment_char_count > COALESCE(v2.general_comment_char_count, 0)
            THEN 1
            ELSE 2
          END as preferred_record
        FROM visit_windows v1
        JOIN visit_windows v2 ON 
          -- Match if:
          -- 1. Same valid caregiver_id (normal duplicates)
          -- 2. Both have invalid caregiver_ids (orphaned visits, even if different invalid IDs)
          --    This catches orphaned visits with different invalid caregiver_ids that should be deduplicated
          (
            (v1.caregiver_id = v2.caregiver_id AND NOT v1.is_invalid_caregiver AND NOT v2.is_invalid_caregiver)
            OR
            (v1.is_invalid_caregiver AND v2.is_invalid_caregiver)
          )
          AND v1.parent_id = v2.parent_id
          AND v1.carelog_id < v2.carelog_id
          AND (
            (v1.start_datetime, v1.end_datetime) OVERLAPS (v2.start_datetime, v2.end_datetime)
          )
        WHERE EXTRACT(EPOCH FROM (LEAST(v1.end_datetime, v2.end_datetime) - GREATEST(v1.start_datetime, v2.start_datetime))) / 60 > 30
      )
      SELECT 
        carelog_id_1,
        carelog_id_2,
        caregiver_id,
        parent_id,
        agency_id,
        is_invalid_caregiver_1,
        is_invalid_caregiver_2,
        overlap_minutes,
        overlap_percentage,
        duration_1,
        duration_2,
        preferred_record,
        CASE
          WHEN overlap_percentage >= 80 AND agency_id IS NOT NULL THEN 'overlapping'
          WHEN overlap_percentage >= 50 THEN 'near_duplicate'
          ELSE 'potential_duplicate'
        END as duplicate_type,
        CASE
          -- If both are invalid caregiver entries (i.e., both orphan-prone), force high confidence to auto-merge one
          WHEN is_invalid_caregiver_1 AND is_invalid_caregiver_2 THEN 95.0
          WHEN overlap_percentage >= 80 THEN 90.0
          WHEN overlap_percentage >= 60 THEN 70.0
          WHEN overlap_percentage >= 50 THEN 50.0
          ELSE 30.0
        END as confidence_score
      FROM overlap_pairs
      ORDER BY overlap_percentage DESC
    `);

    const overlappingDups = overlappingVisits.rows || [];

    logger.info(`Found ${overlappingDups.length} potential overlapping duplicate pairs`);

    // Process overlapping duplicates
    const overlappingToInsert: any[] = [];
    const overlappingIdsToRemove: string[] = [];

    for (const dup of overlappingDups) {
      const keptId = dup.preferred_record === 1 ? dup.carelog_id_1 : dup.carelog_id_2;
      const removedId = dup.preferred_record === 1 ? dup.carelog_id_2 : dup.carelog_id_1;
      
      const confidenceScore = parseFloat(dup.confidence_score) || 0;
      let resolutionStatus = 'pending';
      // If both records are invalid caregiver orphan-prone entries, always auto-merge one to ensure no dupes remain among orphans
      const bothInvalid = dup.is_invalid_caregiver_1 && dup.is_invalid_caregiver_2;
      if (bothInvalid || confidenceScore >= 90) {
        resolutionStatus = 'auto_merged';
        autoResolvedCount++;
        overlappingIdsToRemove.push(removedId);
      } else if (confidenceScore >= 50) {
        resolutionStatus = 'manual_review';
        flaggedForReviewCount++;
      }

      overlappingToInsert.push({
        carelog_id_1: dup.carelog_id_1,
        carelog_id_2: dup.carelog_id_2,
        duplicate_type: dup.duplicate_type,
        confidence_score: confidenceScore,
        overlap_percentage: parseFloat(dup.overlap_percentage) || 0,
        overlap_minutes: Math.round(parseFloat(dup.overlap_minutes) || 0),
        resolution_status: resolutionStatus,
        kept_carelog_id: keptId,
        notes: `Overlap: ${(parseFloat(dup.overlap_percentage) || 0).toFixed(1)}%, ${Math.round(parseFloat(dup.overlap_minutes) || 0)} minutes`
      });

      overlappingDuplicateCount++;
    }

    // Bulk insert overlapping duplicates
    if (overlappingToInsert.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < overlappingToInsert.length; i += INSERT_CHUNK) {
        const chunk = overlappingToInsert.slice(i, i + INSERT_CHUNK);
        await db('visit_duplicates').insert(chunk).onConflict(['carelog_id_1', 'carelog_id_2']).ignore();
      }
      logger.info(`Logged ${overlappingToInsert.length} overlapping duplicate pairs`);
    }

    // Auto-resolve high-confidence overlapping duplicates by removing them from staging
    if (overlappingIdsToRemove.length > 0) {
      logger.info(`Removing ${overlappingIdsToRemove.length} high-confidence overlapping duplicates from staging...`);
      
      for (let i = 0; i < overlappingIdsToRemove.length; i += 1000) {
        const chunk = overlappingIdsToRemove.slice(i, i + 1000);
        await db('visits_staging').whereIn('carelog_id', chunk).delete();
      }

      logger.info(`Removed ${overlappingIdsToRemove.length} overlapping duplicate visits from staging`);
    }

    logger.info(`Duplicate detection completed: ${exactDuplicateCount} exact duplicates, ${overlappingDuplicateCount} overlapping duplicates, ${autoResolvedCount} auto-resolved, ${flaggedForReviewCount} flagged for review`);
  } catch (error) {
    logger.error('Duplicate detection failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  detectDuplicateVisits()
    .then(() => {
      logger.info('Duplicate detection job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Duplicate detection job failed', { error });
      process.exit(1);
    });
}

