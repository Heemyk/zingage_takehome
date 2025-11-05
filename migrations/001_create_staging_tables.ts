import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Staging table for caregivers (matches actual CSV structure)
  await knex.schema.createTable('caregivers_staging', (table) => {
    table.increments('id').primary();
    table.string('franchisor_id', 255).nullable();
    table.string('agency_id', 255).nullable();
    table.string('subdomain', 255).nullable();
    table.string('profile_id', 255).nullable();
    table.string('caregiver_id', 255).notNullable();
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
    table.string('status', 50).nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('caregiver_id');
    table.index('profile_id');
    table.index('email'); // For duplicate detection
    table.index('phone_number'); // For duplicate detection
    table.index('external_id'); // For duplicate detection
  });

  // Staging table for visits (matches actual CSV structure - carelog data)
  await knex.schema.createTable('visits_staging', (table) => {
    table.increments('id').primary();
    table.string('franchisor_id', 255).nullable();
    table.string('agency_id', 255).nullable();
    table.string('carelog_id', 255).notNullable();
    table.string('caregiver_id', 255).notNullable();
    table.string('parent_id', 255).nullable();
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
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index('carelog_id');
    table.index('caregiver_id');
    table.index('agency_id');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('visits_staging');
  await knex.schema.dropTableIfExists('caregivers_staging');
}

