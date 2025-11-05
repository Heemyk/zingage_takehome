import { parse } from 'csv-parse';
import { createReadStream, existsSync, readdirSync } from 'fs';
import * as path from 'path';
import { db } from '@lib/db';
import { logger } from '@lib/logger';
import { CaregiverStaging, VisitStaging } from '@lib/types';

interface CSVRow {
  [key: string]: string;
}

/**
 * Job 1: Ingest CSV files into staging tables
 * Handles caregivers.csv and visits.csv
 */
export async function ingestCsvStaging(): Promise<void> {
  logger.info('Starting CSV ingestion to staging tables');
  
  const dataDir = process.env.CSV_DATA_DIR || './data';
  const rootDir = process.cwd(); // Root directory where CSV files might be
  
  try {
    // Clear staging tables AND anomaly_log (anomaly_log acts as staging for orphaned visits)
    await db('caregivers_staging').truncate();
    await db('visits_staging').truncate();
    await db('anomaly_log').where('issue_type', 'missing_foreign_key').delete(); // Clear orphaned visit anomalies only
    // Note: Other anomaly types (from anomaly_checks) can persist for historical analysis
    
    // Ingest caregivers - try root directory first (where actual files are), then data directory
    const caregiverPaths = [
      path.join(rootDir, 'caregiver_data_20250415_sanitized.csv'),
      path.join(dataDir, 'caregiver_data_20250415_sanitized.csv'),
      path.join(rootDir, 'caregiver_data*.csv'),
      path.join(dataDir, 'caregiver_data*.csv'),
      path.join(dataDir, 'caregivers.csv')
    ];
    
    let caregiversPath: string | null = null;
    for (const pattern of caregiverPaths) {
      if (pattern.includes('*')) {
        // Try to find files matching pattern in root or data directory
        const searchDir = pattern.includes(rootDir) ? rootDir : dataDir;
        if (existsSync(searchDir)) {
          const files = readdirSync(searchDir).filter((f: string) => f.startsWith('caregiver_data') && f.endsWith('.csv'));
          if (files.length > 0) {
            caregiversPath = path.join(searchDir, files[0]);
            break;
          }
        }
      } else if (existsSync(pattern)) {
        caregiversPath = pattern;
        break;
      }
    }
    
    if (caregiversPath && existsSync(caregiversPath)) {
      await ingestCaregivers(caregiversPath);
    } else {
      logger.warn(`Caregivers CSV not found. Tried: ${caregiverPaths.join(', ')}`);
    }

    // Ingest visits (carelog data) - try root directory first, then data directory
    const visitPaths = [
      path.join(rootDir, 'carelog_data_20250415_sanitized.csv'),
      path.join(dataDir, 'carelog_data_20250415_sanitized.csv'),
      path.join(rootDir, 'carelog_data*.csv'),
      path.join(dataDir, 'carelog_data*.csv'),
      path.join(dataDir, 'visits.csv')
    ];
    
    let visitsPath: string | null = null;
    for (const pattern of visitPaths) {
      if (pattern.includes('*')) {
        const searchDir = pattern.includes(rootDir) ? rootDir : dataDir;
        if (existsSync(searchDir)) {
          const files = readdirSync(searchDir).filter((f: string) => f.startsWith('carelog_data') && f.endsWith('.csv'));
          if (files.length > 0) {
            visitsPath = path.join(searchDir, files[0]);
            break;
          }
        }
      } else if (existsSync(pattern)) {
        visitsPath = pattern;
        break;
      }
    }
    
    if (visitsPath && existsSync(visitsPath)) {
      await ingestVisits(visitsPath);
    } else {
      logger.warn(`Visits CSV not found. Tried: ${visitPaths.join(', ')}`);
    }

    // Update freshness metadata
    await updateIngestionFreshness();

    logger.info('CSV ingestion completed successfully');
  } catch (error) {
    logger.error('CSV ingestion failed', { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

async function ingestCaregivers(filePath: string): Promise<void> {
  logger.info(`Ingesting caregivers from ${filePath}`);
  
  // Clear staging table
  await db('caregivers_staging').truncate();

  const BATCH_SIZE = 5000; // Accumulate up to 5k records before inserting (reduces pause/resume overhead)
  const INSERT_CHUNK_SIZE = 1000; // Insert in chunks of 1000 (1000 * 17 fields = 17,000 params, well under PostgreSQL's 32,767 limit)
  let batch: any[] = [];
  let totalProcessed = 0;

  return new Promise(async (resolve, reject) => {
    const parser = createReadStream(filePath)
      .pipe(parse({
        columns: true,
        skip_empty_lines: true,
        trim: true
      }));

    let isProcessing = false;

    parser.on('data', (row: CSVRow) => {
      const stagingRecord = {
        franchisor_id: row.franchisor_id || null,
        agency_id: row.agency_id || null,
        subdomain: row.subdomain || null,
        profile_id: row.profile_id || null,
        caregiver_id: row.caregiver_id || null,
        external_id: row.external_id || null,
        first_name: row.first_name || null,
        last_name: row.last_name || null,
        email: row.email || null,
        phone_number: row.phone_number || null,
        gender: row.gender || null,
        applicant: row.applicant === 'True' || row.applicant === 'true' ? true : (row.applicant === 'False' || row.applicant === 'false' ? false : null),
        birthday_date: row.birthday_date ? parseDate(row.birthday_date) : null,
        onboarding_date: row.onboarding_date ? parseDate(row.onboarding_date) : null,
        location_name: row.location_name || null,
        locations_id: row.locations_id || null,
        applicant_status: row.applicant_status || null,
        status: row.status || null,
        created_at: new Date(),
        updated_at: new Date()
      };

      batch.push(stagingRecord);

      if (batch.length >= BATCH_SIZE && !isProcessing) {
        parser.pause();
        isProcessing = true;
        
        (async () => {
          try {
            // Insert in chunks - parallelize for better performance
            const chunks: any[][] = [];
            for (let i = 0; i < batch.length; i += INSERT_CHUNK_SIZE) {
              chunks.push(batch.slice(i, i + INSERT_CHUNK_SIZE));
            }
            
            // Insert all chunks in parallel (much faster than sequential)
            await Promise.all(chunks.map(chunk => db('caregivers_staging').insert(chunk)));
            
            totalProcessed += batch.length;
            logger.info(`Inserted ${totalProcessed} caregiver records...`);
            batch = [];
            isProcessing = false;
            parser.resume();
          } catch (error) {
            parser.destroy();
            reject(error);
          }
        })();
      }
    });

    parser.on('end', async () => {
      // Wait for any pending batch to complete (use Promise-based waiting)
      const waitForProcessing = async () => {
        while (isProcessing) {
          await new Promise(resolve => setTimeout(resolve, 10)); // Reduced to 10ms for faster polling
        }
      };
      await waitForProcessing();
      
      // Insert remaining records in chunks (parallelize if multiple chunks)
      if (batch.length > 0) {
        try {
          const chunks: any[][] = [];
          for (let i = 0; i < batch.length; i += INSERT_CHUNK_SIZE) {
            chunks.push(batch.slice(i, i + INSERT_CHUNK_SIZE));
          }
          
          // Insert chunks in parallel for better performance
          await Promise.all(chunks.map(chunk => db('caregivers_staging').insert(chunk)));
          totalProcessed += batch.length;
        } catch (error) {
          reject(error);
          return;
        }
      }
      logger.info(`Completed: Inserted ${totalProcessed} total caregiver records into caregivers_staging`);
      resolve(undefined);
    });

    parser.on('error', (error) => {
      reject(error);
    });
  });
}

async function ingestVisits(filePath: string): Promise<void> {
  logger.info(`Ingesting visits from ${filePath}`);
  
  // Clear staging table
  await db('visits_staging').truncate();

  const BATCH_SIZE = 5000; // Accumulate up to 5k records before inserting (reduces pause/resume overhead)
  const INSERT_CHUNK_SIZE = 1000; // Insert in chunks of 1000 (1000 * 17 fields = 17,000 params, well under PostgreSQL's 32,767 limit)
  let batch: any[] = [];
  let totalProcessed = 0;

  return new Promise(async (resolve, reject) => {
    const parser = createReadStream(filePath)
      .pipe(parse({
        columns: true,
        skip_empty_lines: true,
        trim: true
      }));

    let isProcessing = false;

    parser.on('data', (row: CSVRow) => {
      const stagingRecord = {
        franchisor_id: row.franchisor_id || null,
        agency_id: row.agency_id || null,
        carelog_id: row.carelog_id || null,
        caregiver_id: row.caregiver_id || null,
        parent_id: row.parent_id || null,
        start_datetime: row.start_datetime ? parseTimestamp(row.start_datetime) : null,
        end_datetime: row.end_datetime ? parseTimestamp(row.end_datetime) : null,
        clock_in_actual_datetime: row.clock_in_actual_datetime ? parseTimestamp(row.clock_in_actual_datetime) : null,
        clock_out_actual_datetime: row.clock_out_actual_datetime ? parseTimestamp(row.clock_out_actual_datetime) : null,
        clock_in_method: row.clock_in_method ? parseInt(row.clock_in_method) : null,
        clock_out_method: row.clock_out_method ? parseInt(row.clock_out_method) : null,
        status: row.status ? parseInt(row.status) : null,
        split: row.split === 'True' || row.split === 'true' || row.split === '1',
        documentation: row.documentation || null,
        general_comment_char_count: row.general_comment_char_count ? parseInt(row.general_comment_char_count) : null,
        created_at: new Date(),
        updated_at: new Date()
      };

      batch.push(stagingRecord);

      if (batch.length >= BATCH_SIZE && !isProcessing) {
        parser.pause();
        isProcessing = true;
        
        (async () => {
          try {
            // Insert in chunks - parallelize for better performance
            const chunks: any[][] = [];
            for (let i = 0; i < batch.length; i += INSERT_CHUNK_SIZE) {
              chunks.push(batch.slice(i, i + INSERT_CHUNK_SIZE));
            }
            
            // Insert all chunks in parallel (much faster than sequential)
            await Promise.all(chunks.map(chunk => db('visits_staging').insert(chunk)));
            
            totalProcessed += batch.length;
            logger.info(`Inserted ${totalProcessed} visit records...`);
            batch = [];
            isProcessing = false;
            parser.resume();
          } catch (error) {
            parser.destroy();
            reject(error);
          }
        })();
      }
    });

    parser.on('end', async () => {
      // Wait for any pending batch to complete (use Promise-based waiting)
      const waitForProcessing = async () => {
        while (isProcessing) {
          await new Promise(resolve => setTimeout(resolve, 10)); // Reduced to 10ms for faster polling
        }
      };
      await waitForProcessing();
      
      // Insert remaining records in chunks (parallelize if multiple chunks)
      if (batch.length > 0) {
        try {
          const chunks: any[][] = [];
          for (let i = 0; i < batch.length; i += INSERT_CHUNK_SIZE) {
            chunks.push(batch.slice(i, i + INSERT_CHUNK_SIZE));
          }
          
          // Insert chunks in parallel for better performance
          await Promise.all(chunks.map(chunk => db('visits_staging').insert(chunk)));
          totalProcessed += batch.length;
        } catch (error) {
          reject(error);
          return;
        }
      }
      logger.info(`Completed: Inserted ${totalProcessed} total visit records into visits_staging`);
      resolve(undefined);
    });

    parser.on('error', (error) => {
      reject(error);
    });
  });
}

function parseTimestamp(value: string): Date | null {
  if (!value || value.trim() === '') return null;
  try {
    // Handle format: "2026-04-08 21:30:00"
    const normalized = value.replace(' ', 'T');
    const date = new Date(normalized);
    if (!isNaN(date.getTime())) {
      return date;
    }
    // Try ISO format directly
    return new Date(value);
  } catch {
    return null;
  }
}

function parseDate(value: string): Date | null {
  if (!value || value.trim() === '') return null;
  try {
    // Handle format: "2023-10-11 00:00:00" or "2023-10-11"
    const dateStr = value.split(' ')[0]; // Take just the date part
    const date = new Date(dateStr);
    if (!isNaN(date.getTime())) {
      return date;
    }
    return null;
  } catch {
    return null;
  }
}

async function updateIngestionFreshness(): Promise<void> {
  const now = new Date();
  
  await db('freshness_metadata')
    .insert({
      source_name: 'csv_ingestion',
      last_ingested_at: now,
      updated_at: now
    })
    .onConflict('source_name')
    .merge({
      last_ingested_at: now,
      updated_at: now
    });
}

// CLI execution
if (require.main === module) {
  ingestCsvStaging()
    .then(() => {
      logger.info('Ingestion job completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Ingestion job failed', { error });
      process.exit(1);
    });
}

