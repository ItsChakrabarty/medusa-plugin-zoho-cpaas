import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261206084752 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "zoho_cpaas_config" ("id" text not null, "region" text not null default 'in', "default_country_code" text null, "email_enabled" boolean not null default false, "email_api_key" text null, "email_from" text null, "email_bounce_address" text null, "email_templates" jsonb null, "sms_enabled" boolean not null default false, "sms_api_key" text null, "sms_sender_key" text null, "sms_templates" jsonb null, "whatsapp_enabled" boolean not null default false, "whatsapp_api_key" text null, "whatsapp_from" text null, "whatsapp_agent_id" text null, "whatsapp_templates" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "zoho_cpaas_config_pkey" primary key ("id"));`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_zoho_cpaas_config_deleted_at" ON "zoho_cpaas_config" ("deleted_at") WHERE deleted_at IS NULL;`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "zoho_cpaas_config" cascade;`)
  }
}
