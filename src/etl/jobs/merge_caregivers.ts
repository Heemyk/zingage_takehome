import { db } from '@lib/db';
import { logger } from '@lib/logger';
import { generateRowHash } from '@lib/hash';
import { CaregiverStaging, CaregiverWarehouse } from '@lib/types';

/**
 * Job 2: Idempotent merge of caregivers from staging to warehouse
 * Uses hash-based change detection to only update when data changes
 * Enforces EMR ownership (never overwrites EMR fields)
 */
export async function mergeCaregivers(): Promise<void> {
  logger.info('Starting caregiver merge job');

  try {
    const BATCH_SIZE = 10000; // Process in batches of 10k
    let totalProcessed = 0;
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    // Get total count for progress tracking
    const totalCount = await db('caregivers_staging').count('* as count').first();
    const total = parseInt(totalCount?.count as string) || 0;
    logger.info(`Processing ${total} caregiver records from staging in batches of ${BATCH_SIZE}`);

    // Process in batches
    for (let offset = 0; offset < total; offset += BATCH_SIZE) {
      // Get batch of staging records
      const stagingBatch = await db<CaregiverStaging>('caregivers_staging')
        .select('*')
        .limit(BATCH_SIZE)
        .offset(offset);

      if (stagingBatch.length === 0) break;

      // Get all existing records for this batch in one query
      const caregiverIds = stagingBatch.map(r => r.caregiver_id).filter(Boolean); // Filter out nulls
      if (caregiverIds.length === 0) {
        // All null caregiver_ids - skip batch
        continue;
      }
      
      const existingRecords = await db('caregivers')
        .whereIn('caregiver_id', caregiverIds)
        .select('caregiver_id', 'source_hash');

      // Create a map for fast lookup
      const existingMap = new Map(
        existingRecords.map(r => [r.caregiver_id, r.source_hash])
      );
      
      // Log lookup stats for debugging
      if (offset === 0) {
        logger.info(`Lookup found ${existingMap.size} existing records out of ${caregiverIds.length} in first batch`);
      }

      // Prepare inserts and updates
      const toInsert: any[] = [];
      const toUpdate: any[] = [];

      for (const staging of stagingBatch) {
        // Generate hash for EMR-owned fields
        const emrFields: Record<string, any> = {
          franchisor_id: staging.franchisor_id,
          agency_id: staging.agency_id,
          profile_id: staging.profile_id,
          caregiver_id: staging.caregiver_id,
          external_id: staging.external_id,
          first_name: staging.first_name,
          last_name: staging.last_name,
          email: staging.email,
          phone_number: staging.phone_number,
          gender: staging.gender,
          applicant: staging.applicant,
          birthday_date: staging.birthday_date,
          onboarding_date: staging.onboarding_date,
          location_name: staging.location_name,
          locations_id: staging.locations_id,
          applicant_status: staging.applicant_status,
          status: staging.status
        };
        const sourceHash = generateRowHash(emrFields);

        const existingHash = existingMap.get(staging.caregiver_id);

        if (!existingHash) {
          // New record - add to insert batch
          toInsert.push({
            franchisor_id: staging.franchisor_id,
            agency_id: staging.agency_id,
            profile_id: staging.profile_id,
            caregiver_id: staging.caregiver_id,
            external_id: staging.external_id,
            first_name: staging.first_name,
            last_name: staging.last_name,
            email: staging.email,
            phone_number: staging.phone_number,
            gender: staging.gender,
            applicant: staging.applicant,
            birthday_date: staging.birthday_date,
            onboarding_date: staging.onboarding_date,
            location_name: staging.location_name,
            locations_id: staging.locations_id,
            applicant_status: staging.applicant_status,
            status: staging.status,
            source_hash: sourceHash,
            created_at: new Date(),
            updated_at: new Date()
          });
        } else if (existingHash !== sourceHash) {
          // Changed record - add to update batch
          const updateData: Record<string, any> = {
            source_hash: sourceHash,
            updated_at: new Date()
          };

          // Update all EMR fields (only if provided)
          Object.keys(emrFields).forEach(key => {
            const value = (staging as any)[key];
            if (value !== null && value !== undefined) {
              updateData[key] = value;
            }
          });

          toUpdate.push({
            caregiver_id: staging.caregiver_id,
            ...updateData
          });
        } else {
          // Hash matches - data unchanged, skip for idempotency
          skipped++;
        }
      }

      // Bulk insert new records
      if (toInsert.length > 0) {
        // Check which records actually exist before inserting (handles cases where lookup missed them)
        const insertCaregiverIds = toInsert.map(r => r.caregiver_id);
        const existingInInsert = await db('caregivers')
          .whereIn('caregiver_id', insertCaregiverIds)
          .select('caregiver_id');
        const existingInsertIds = new Set(existingInInsert.map(r => r.caregiver_id));
        
        // Filter out records that already exist (idempotency safeguard)
        const actuallyNew = toInsert.filter(r => !existingInsertIds.has(r.caregiver_id));
        const shouldSkip = toInsert.length - actuallyNew.length;
        
        if (shouldSkip > 0) {
          skipped += shouldSkip;
          logger.info(`Found ${shouldSkip} records in toInsert that already exist (lookup missed them - counting as skipped)`);
        }
        
        if (actuallyNew.length > 0) {
          // Insert in chunks to avoid parameter limits
          const INSERT_CHUNK = 200;
          for (let i = 0; i < actuallyNew.length; i += INSERT_CHUNK) {
            const chunk = actuallyNew.slice(i, i + INSERT_CHUNK);
            await db('caregivers')
              .insert(chunk)
              .onConflict('caregiver_id')
              .ignore();
          }
          inserted += actuallyNew.length;
        }
      }

      // Bulk update changed records
      if (toUpdate.length > 0) {
        // Use PostgreSQL's bulk update capability
        for (const update of toUpdate) {
          const { caregiver_id, ...updateData } = update;
          await db('caregivers')
            .where('caregiver_id', caregiver_id)
            .update(updateData);
        }
        updated += toUpdate.length;
      }

      totalProcessed += stagingBatch.length;
      if (totalProcessed % 50000 === 0 || totalProcessed === total) {
        logger.info(`Progress: ${totalProcessed}/${total} processed (${inserted} inserted, ${updated} updated, ${skipped} skipped [no changes])`);
      }
    }

    logger.info(`Caregiver merge completed: ${inserted} inserted, ${updated} updated, ${skipped} skipped (hash unchanged - idempotent)`);
  } catch (error) {
    logger.error('Caregiver merge failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// CLI execution
if (require.main === module) {
  mergeCaregivers()
    .then(() => {
      logger.info('Caregiver merge job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Caregiver merge job failed', { error });
      process.exit(1);
    });
}

