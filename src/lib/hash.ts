import crypto from 'crypto';

/**
 * Generate a deterministic hash for a row to detect changes
 * Uses SHA-256 hash of sorted key-value pairs
 * Normalizes dates to ISO strings for consistent hashing
 */
export function generateRowHash(row: Record<string, any>): string {
  // Sort keys to ensure deterministic hashing
  const sortedKeys = Object.keys(row).sort();
  const hashInput = sortedKeys
    .map(key => {
      let value = row[key];
      // Normalize dates to ISO strings for consistent hashing
      if (value instanceof Date) {
        value = value.toISOString();
      } else if (value === null || value === undefined) {
        // Normalize null/undefined to null string for consistency
        value = null;
      }
      return `${key}:${JSON.stringify(value)}`;
    })
    .join('|');
  
  return crypto.createHash('sha256').update(hashInput).digest('hex');
}

/**
 * Generate hash for a subset of fields (for ownership enforcement)
 */
export function generateFieldHash(row: Record<string, any>, fields: string[]): string {
  const relevantFields = fields
    .filter(field => row.hasOwnProperty(field))
    .sort()
    .map(field => `${field}:${JSON.stringify(row[field])}`)
    .join('|');
  
  return crypto.createHash('sha256').update(relevantFields).digest('hex');
}

