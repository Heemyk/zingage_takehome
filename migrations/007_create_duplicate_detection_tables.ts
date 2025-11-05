import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Table for tracking duplicate visit detection
  await knex.schema.createTable('visit_duplicates', (table) => {
    table.increments('id').primary();
    table.string('carelog_id_1', 255).notNullable();
    table.string('carelog_id_2', 255).notNullable();
    table.string('duplicate_type', 50).notNullable(); // 'exact_duplicate', 'overlapping', 'near_duplicate', 'potential_duplicate'
    table.decimal('confidence_score', 5, 2).notNullable(); // 0-100
    table.decimal('overlap_percentage', 5, 2).nullable(); // Percentage of time overlap
    table.integer('overlap_minutes').nullable(); // Minutes of overlap
    table.string('resolution_status', 20).notNullable().defaultTo('pending'); // 'auto_merged', 'manual_review', 'ignored', 'pending'
    table.string('kept_carelog_id', 255).nullable(); // Which visit was kept
    table.string('merged_carelog_id', 255).nullable(); // If merged into new ID
    table.timestamp('resolved_at').nullable();
    table.string('resolved_by', 50).defaultTo('system');
    table.text('notes').nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('carelog_id_1');
    table.index('carelog_id_2');
    table.index('duplicate_type');
    table.index('resolution_status');
    table.index('confidence_score');
    
    // Ensure we don't have duplicate pairs
    table.unique(['carelog_id_1', 'carelog_id_2']);
  });

  // Table for tracking duplicate caregiver detection
  await knex.schema.createTable('caregiver_duplicates', (table) => {
    table.increments('id').primary();
    table.string('caregiver_id_1', 255).notNullable();
    table.string('caregiver_id_2', 255).notNullable();
    table.string('duplicate_type', 50).notNullable(); // 'exact_duplicate', 'same_email', 'same_phone', 'same_external_id'
    table.decimal('confidence_score', 5, 2).notNullable(); // 0-100
    table.string('match_field', 50).nullable(); // Which field matched: 'email', 'phone', 'external_id', 'multiple'
    table.string('resolution_status', 20).notNullable().defaultTo('pending'); // 'auto_merged', 'manual_review', 'ignored', 'pending'
    table.string('kept_caregiver_id', 255).nullable(); // Which caregiver was kept
    table.string('merged_caregiver_id', 255).nullable(); // If merged into new ID
    table.timestamp('resolved_at').nullable();
    table.string('resolved_by', 50).defaultTo('system');
    table.text('notes').nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('caregiver_id_1');
    table.index('caregiver_id_2');
    table.index('duplicate_type');
    table.index('resolution_status');
    table.index('confidence_score');
    
    // Ensure we don't have duplicate pairs
    table.unique(['caregiver_id_1', 'caregiver_id_2']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('visit_duplicates');
  await knex.schema.dropTableIfExists('caregiver_duplicates');
}

