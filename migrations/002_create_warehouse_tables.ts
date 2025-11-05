import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Warehouse table for caregivers (source of truth - EMR-owned fields)
  await knex.schema.createTable('caregivers', (table) => {
    table.increments('id').primary();
    table.string('franchisor_id', 255).nullable();
    table.string('agency_id', 255).nullable();
    table.string('profile_id', 255).nullable();
    table.string('caregiver_id', 255).notNullable().unique();
    table.string('external_id', 255).nullable();
    table.string('first_name', 255).nullable();
    table.string('last_name', 255).nullable();
    table.string('email', 255).nullable();
    table.string('phone_number', 50).nullable();
    table.string('gender', 50).nullable();
    table.boolean('applicant').nullable();
    table.date('birthday_date').nullable();
    table.date('onboarding_date').nullable();
    table.string('location_name', 255).nullable();
    table.string('locations_id', 255).nullable();
    table.string('applicant_status', 100).nullable();
    table.string('status', 50).nullable(); // active/deactivated
    table.string('source_hash', 64).notNullable(); // SHA-256 hash for change detection
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('caregiver_id');
    table.index('profile_id');
    table.index('email');
    table.index('source_hash');
  });

  // Warehouse table for visits (EMR-owned raw fields + Zingage-derived fields)
  await knex.schema.createTable('visits', (table) => {
    table.increments('id').primary();
    table.string('franchisor_id', 255).nullable();
    table.string('agency_id', 255).nullable();
    table.string('carelog_id', 255).notNullable().unique();
    table.string('caregiver_id', 255).notNullable();
    table.string('parent_id', 255).nullable();
    
    // EMR-owned raw fields
    table.timestamp('start_datetime').nullable(); // scheduled start
    table.timestamp('end_datetime').nullable(); // scheduled end
    table.timestamp('clock_in_actual_datetime').nullable();
    table.timestamp('clock_out_actual_datetime').nullable();
    table.integer('clock_in_method').nullable();
    table.integer('clock_out_method').nullable();
    table.integer('status').nullable(); // status code
    table.boolean('split').defaultTo(false);
    table.text('documentation').nullable();
    table.integer('general_comment_char_count').nullable();
    
    // Derived fields (Zingage-owned)
    table.integer('duration_minutes').nullable();
    table.boolean('is_late_start').defaultTo(false);
    table.boolean('is_missing_clock_out').defaultTo(false);
    table.boolean('is_no_show').defaultTo(false);
    table.boolean('is_inferred').defaultTo(false);
    
    table.string('source_hash', 64).notNullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.foreign('caregiver_id').references('caregivers.caregiver_id').onDelete('CASCADE');
    table.index('carelog_id');
    table.index('caregiver_id');
    table.index('agency_id');
    table.index('start_datetime');
    table.index('source_hash');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('visits');
  await knex.schema.dropTableIfExists('caregivers');
}

