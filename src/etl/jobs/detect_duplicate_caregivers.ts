import { db } from '@lib/db';
import { logger } from '@lib/logger';

/**
 * Job 2.4: Detect duplicate caregivers in staging
 * Handles TWO types of duplicates:
 * 1. Exact duplicates: Same caregiver_id appearing multiple times in staging (idempotency check)
 * 2. Semantic duplicates: Different caregiver_ids but same email/phone/external_id
 * Runs after CSV ingestion, before merge_caregivers
 */
export async function detectDuplicateCaregivers(): Promise<void> {
  logger.info('Starting duplicate caregiver detection');

  try {
    let exactDuplicateCount = 0;
    let semanticDuplicateCount = 0;
    let autoResolvedCount = 0;
    let flaggedForReviewCount = 0;

    // STEP 1: Handle exact duplicates (same caregiver_id) within staging
    logger.info('Step 1: Finding exact duplicates (same caregiver_id)...');
    
    const exactDuplicates = await db.raw(`
      WITH ranked_caregivers AS (
        SELECT 
          id,
          caregiver_id,
          ROW_NUMBER() OVER (
            PARTITION BY caregiver_id 
            ORDER BY 
              CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 2 END,
              CASE WHEN phone_number IS NOT NULL AND phone_number != '' THEN 1 ELSE 2 END,
              updated_at DESC NULLS LAST
          ) as rn,
          COUNT(*) OVER (PARTITION BY caregiver_id) as occurrence_count
        FROM caregivers_staging
      )
      SELECT 
        id,
        caregiver_id,
        occurrence_count
      FROM ranked_caregivers
      WHERE rn > 1
    `);

    const exactDupRows = exactDuplicates.rows || [];
    logger.info(`Found ${exactDupRows.length} exact duplicate caregiver records to remove`);

    const exactDuplicatesToLog: any[] = [];
    const exactDuplicateIdsToRemove: number[] = [];
    const caregiverIdCounts = new Map<string, number>();

    for (const dup of exactDupRows) {
      const caregiverId = dup.caregiver_id;
      const dupId = parseInt(dup.id);
      
      exactDuplicateIdsToRemove.push(dupId);
      
      // Track counts for logging
      if (!caregiverIdCounts.has(caregiverId)) {
        caregiverIdCounts.set(caregiverId, 0);
      }
      caregiverIdCounts.set(caregiverId, caregiverIdCounts.get(caregiverId)! + 1);
      
      exactDuplicateCount++;
    }

    // Create log entries for each caregiver_id with duplicates
    for (const [caregiverId, count] of caregiverIdCounts.entries()) {
      exactDuplicatesToLog.push({
        caregiver_id_1: caregiverId,
        caregiver_id_2: caregiverId, // Same caregiver_id
        duplicate_type: 'exact_duplicate',
        confidence_score: 100.0, // Exact duplicates are 100% confident
        match_field: 'caregiver_id',
        resolution_status: 'auto_merged',
        kept_caregiver_id: caregiverId,
        notes: `Exact duplicate: ${count + 1} total occurrences, keeping most complete record`
      });
    }

    // Remove exact duplicates from staging (keep the best one)
    if (exactDuplicateIdsToRemove.length > 0) {
      logger.info(`Removing ${exactDuplicateIdsToRemove.length} exact duplicate caregiver records from staging...`);
      for (let i = 0; i < exactDuplicateIdsToRemove.length; i += 1000) {
        const chunk = exactDuplicateIdsToRemove.slice(i, i + 1000);
        await db('caregivers_staging').whereIn('id', chunk).delete();
      }
      autoResolvedCount += exactDuplicateIdsToRemove.length;
      logger.info(`Removed ${exactDuplicateIdsToRemove.length} exact duplicate records`);
    }

    // Log exact duplicates
    if (exactDuplicatesToLog.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < exactDuplicatesToLog.length; i += INSERT_CHUNK) {
        const chunk = exactDuplicatesToLog.slice(i, i + INSERT_CHUNK);
        await db('caregiver_duplicates').insert(chunk).onConflict(['caregiver_id_1', 'caregiver_id_2']).ignore();
      }
      logger.info(`Logged ${exactDuplicatesToLog.length} exact duplicate groups`);
    }

    // STEP 2: Handle semantic duplicates (same email/phone/external_id, different caregiver_id)
    // OPTIMIZED: Use GROUP BY + window functions instead of self-joins (O(n²) → O(n))
    // Split into separate queries for progress tracking
    logger.info('Step 2: Finding semantic duplicates (same email/phone/external_id)...');
    
    const startTime = Date.now();
    const allPairs: any[] = [];

    // 2a: Email duplicates
    logger.info('  2a. Processing email duplicates...');
    const emailStart = Date.now();
    const emailDuplicates = await db.raw(`
      WITH email_groups AS (
        SELECT 
          email,
          ARRAY_AGG(caregiver_id ORDER BY caregiver_id) as caregiver_ids,
          COUNT(*) as count
        FROM caregivers_staging
        WHERE email IS NOT NULL AND email != ''
        GROUP BY email
        HAVING COUNT(*) > 1
      ),
      email_pairs AS (
        SELECT 
          caregiver_ids[i] as caregiver_id_1,
          caregiver_ids[j] as caregiver_id_2,
          'email' as match_field
        FROM email_groups,
        LATERAL generate_series(1, array_length(caregiver_ids, 1) - 1) AS i,
        LATERAL generate_series(i + 1, array_length(caregiver_ids, 1)) AS j
        WHERE array_length(caregiver_ids, 1) > 1
      )
      SELECT caregiver_id_1, caregiver_id_2, match_field FROM email_pairs
    `);
    const emailPairs = emailDuplicates.rows || [];
    const emailTime = ((Date.now() - emailStart) / 1000).toFixed(2);
    logger.info(`  2a. Email duplicates: Found ${emailPairs.length} pairs in ${emailTime}s`);
    allPairs.push(...emailPairs);

    // 2b: Phone duplicates
    logger.info('  2b. Processing phone duplicates...');
    const phoneStart = Date.now();
    const phoneDuplicates = await db.raw(`
      WITH phone_groups AS (
        SELECT 
          phone_number,
          ARRAY_AGG(caregiver_id ORDER BY caregiver_id) as caregiver_ids,
          COUNT(*) as count
        FROM caregivers_staging
        WHERE phone_number IS NOT NULL AND phone_number != ''
        GROUP BY phone_number
        HAVING COUNT(*) > 1
      ),
      phone_pairs AS (
        SELECT 
          caregiver_ids[i] as caregiver_id_1,
          caregiver_ids[j] as caregiver_id_2,
          'phone' as match_field
        FROM phone_groups,
        LATERAL generate_series(1, array_length(caregiver_ids, 1) - 1) AS i,
        LATERAL generate_series(i + 1, array_length(caregiver_ids, 1)) AS j
        WHERE array_length(caregiver_ids, 1) > 1
      )
      SELECT caregiver_id_1, caregiver_id_2, match_field FROM phone_pairs
    `);
    const phonePairs = phoneDuplicates.rows || [];
    const phoneTime = ((Date.now() - phoneStart) / 1000).toFixed(2);
    logger.info(`  2b. Phone duplicates: Found ${phonePairs.length} pairs in ${phoneTime}s`);
    allPairs.push(...phonePairs);

    // NOTE: external_id is NOT used for deduplication - it's just a trait, not a unique identifier

    // 2d: Group and calculate confidence (OPTIMIZED: Process in batches to avoid memory issues)
    logger.info('  2d. Grouping duplicates and calculating confidence scores...');
    const groupStart = Date.now();
    
    // Group pairs in memory (process in batches to avoid stack overflow with large datasets)
    const pairMap = new Map<string, { pairs: string[], fields: string[] }>();
    const BATCH_SIZE = 100000; // Process 100k pairs at a time
    
    logger.info(`  2d. Processing ${allPairs.length} pairs in batches of ${BATCH_SIZE}...`);
    
    for (let i = 0; i < allPairs.length; i += BATCH_SIZE) {
      const batch = allPairs.slice(i, i + BATCH_SIZE);
      
      for (const pair of batch) {
        const key = `${pair.caregiver_id_1}|${pair.caregiver_id_2}`;
        if (!pairMap.has(key)) {
          pairMap.set(key, { pairs: [pair.caregiver_id_1, pair.caregiver_id_2], fields: [] });
        }
        pairMap.get(key)!.fields.push(pair.match_field);
      }
      
      if ((i + BATCH_SIZE) % (BATCH_SIZE * 10) === 0 || i + BATCH_SIZE >= allPairs.length) {
        logger.info(`  2d. Progress: Processed ${Math.min(i + BATCH_SIZE, allPairs.length)}/${allPairs.length} pairs, ${pairMap.size} unique pairs so far...`);
      }
    }

    // Process Map entries in batches to avoid stack overflow (don't convert entire Map to array at once)
    logger.info(`  2d. Converting ${pairMap.size} unique pairs to rows (in batches)...`);
    const semanticDupRows: any[] = [];
    const MAP_BATCH_SIZE = 50000; // Process 50k entries at a time
    const mapEntries: Array<[string, { pairs: string[], fields: string[] }]> = [];
    
    // Convert Map to array in batches
    let mapIndex = 0;
    for (const entry of pairMap.entries()) {
      mapEntries.push(entry);
      mapIndex++;
      
      // Process batch when it reaches size or at end
      if (mapEntries.length >= MAP_BATCH_SIZE || mapIndex === pairMap.size) {
        for (const [key, value] of mapEntries) {
          const [caregiver_id_1, caregiver_id_2] = value.pairs;
          const match_fields = [...new Set(value.fields)].sort().join(', ');
          const match_count = value.fields.length;
          
          let confidence_score = 60.0;
          if (match_count >= 2) {
            confidence_score = 90.0;
          } else if (match_count === 1) {
            if (match_fields.includes('email')) {
              confidence_score = 80.0;
            } else if (match_fields.includes('phone')) {
              confidence_score = 70.0;
            }
          }

          let duplicate_type = 'semantic_duplicate';
          if (match_count >= 2) {
            duplicate_type = 'multiple_fields';
          } else if (match_fields.includes('email')) {
            duplicate_type = 'same_email';
          } else if (match_fields.includes('phone')) {
            duplicate_type = 'same_phone';
          }

          semanticDupRows.push({
            caregiver_id_1,
            caregiver_id_2,
            match_count,
            match_fields,
            confidence_score,
            duplicate_type
          });
        }
        
        mapEntries.length = 0; // Clear batch
        if (mapIndex % (MAP_BATCH_SIZE * 10) === 0 || mapIndex === pairMap.size) {
          logger.info(`  2d. Progress: Converted ${mapIndex}/${pairMap.size} entries to rows...`);
        }
      }
    }
    
    // Sort the final array
    semanticDupRows.sort((a, b) => {
      // Sort by confidence desc, then match_count desc
      if (b.confidence_score !== a.confidence_score) {
        return b.confidence_score - a.confidence_score;
      }
      return b.match_count - a.match_count;
    });

    const groupTime = ((Date.now() - groupStart) / 1000).toFixed(2);
    const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
    logger.info(`  2d. Grouped ${semanticDupRows.length} unique pairs in ${groupTime}s`);
    logger.info(`  Step 2 total time: ${totalTime}s`);
    logger.info(`Found ${semanticDupRows.length} semantic duplicate pairs`);

    const semanticDuplicatesToLog: any[] = [];
    const semanticIdsToRemove: string[] = [];

    for (const dup of semanticDupRows) {
      const confidenceScore = typeof dup.confidence_score === 'number' ? dup.confidence_score : parseFloat(dup.confidence_score) || 0;
      
      // Prefer the caregiver_id that appears first (arbitrary but consistent)
      const keptId = dup.caregiver_id_1;
      const removedId = dup.caregiver_id_2;
      
      let resolutionStatus = 'pending';
      if (confidenceScore >= 85) {
        resolutionStatus = 'auto_merged';
        autoResolvedCount++;
        semanticIdsToRemove.push(removedId);
      } else if (confidenceScore >= 70) {
        resolutionStatus = 'manual_review';
        flaggedForReviewCount++;
      }

      semanticDuplicatesToLog.push({
        caregiver_id_1: dup.caregiver_id_1,
        caregiver_id_2: dup.caregiver_id_2,
        duplicate_type: dup.duplicate_type,
        confidence_score: confidenceScore,
        match_field: dup.match_fields,
        resolution_status: resolutionStatus,
        kept_caregiver_id: keptId,
        notes: `Semantic duplicate: matched on ${dup.match_fields} (${dup.match_count} fields)`
      });

      semanticDuplicateCount++;
    }

    // Bulk insert semantic duplicates
    if (semanticDuplicatesToLog.length > 0) {
      const INSERT_CHUNK = 200;
      for (let i = 0; i < semanticDuplicatesToLog.length; i += INSERT_CHUNK) {
        const chunk = semanticDuplicatesToLog.slice(i, i + INSERT_CHUNK);
        await db('caregiver_duplicates').insert(chunk).onConflict(['caregiver_id_1', 'caregiver_id_2']).ignore();
      }
      logger.info(`Logged ${semanticDuplicatesToLog.length} semantic duplicate pairs`);
    }

    // Auto-resolve high-confidence semantic duplicates by removing them from staging
    if (semanticIdsToRemove.length > 0) {
      logger.info(`Removing ${semanticIdsToRemove.length} high-confidence semantic duplicates from staging...`);
      
      for (let i = 0; i < semanticIdsToRemove.length; i += 1000) {
        const chunk = semanticIdsToRemove.slice(i, i + 1000);
        await db('caregivers_staging').whereIn('caregiver_id', chunk).delete();
      }

      logger.info(`Removed ${semanticIdsToRemove.length} semantic duplicate caregivers from staging`);
    }

    logger.info(`Duplicate caregiver detection completed: ${exactDuplicateCount} exact duplicates, ${semanticDuplicateCount} semantic duplicates, ${autoResolvedCount} auto-resolved, ${flaggedForReviewCount} flagged for review`);
  } catch (error) {
    logger.error('Duplicate caregiver detection failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  detectDuplicateCaregivers()
    .then(() => {
      logger.info('Duplicate caregiver detection job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Duplicate caregiver detection job failed', { error });
      process.exit(1);
    });
}

