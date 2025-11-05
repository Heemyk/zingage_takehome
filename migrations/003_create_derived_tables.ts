import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // Derived table: caregiver_daily_hours
  await knex.schema.createTable('caregiver_daily_hours', (table) => {
    table.increments('id').primary();
    table.string('caregiver_id', 255).notNullable();
    table.date('date').notNullable();
    table.integer('total_minutes').defaultTo(0);
    table.decimal('total_hours', 10, 2).defaultTo(0);
    table.integer('visit_count').defaultTo(0);
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.foreign('caregiver_id').references('caregivers.caregiver_id').onDelete('CASCADE');
    table.unique(['caregiver_id', 'date']);
    table.index('caregiver_id');
    table.index('date');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('caregiver_daily_hours');
}

