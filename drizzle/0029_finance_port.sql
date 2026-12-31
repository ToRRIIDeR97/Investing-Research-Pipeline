CREATE TABLE IF NOT EXISTS "fundamental_snapshots" (
	"symbol" text PRIMARY KEY NOT NULL,
	"primary_origin" text NOT NULL,
	"fundamentals_json" jsonb NOT NULL,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "portfolio_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "portfolio_events_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"changes_json" jsonb NOT NULL,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "portfolio_holdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"broker" text DEFAULT '' NOT NULL,
	"currency" text NOT NULL,
	"asset_class" text DEFAULT 'Equity' NOT NULL,
	"quantity" numeric NOT NULL,
	"unit_cost" numeric,
	"manual_price" numeric,
	"priced_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portfolio_holdings_amounts_check" CHECK ("portfolio_holdings"."quantity" >= 0 AND ("portfolio_holdings"."unit_cost" IS NULL OR "portfolio_holdings"."unit_cost" >= 0) AND ("portfolio_holdings"."manual_price" IS NULL OR "portfolio_holdings"."manual_price" >= 0))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "portfolio_snapshots" (
	"day" date NOT NULL,
	"currency" text NOT NULL,
	"value" numeric NOT NULL,
	"cost" numeric,
	"holdings" integer NOT NULL,
	CONSTRAINT "portfolio_snapshots_day_currency_pk" PRIMARY KEY("day","currency")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saved_screens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"definition_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "screener_rows" (
	"symbol" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sector" text,
	"industry" text,
	"country" text,
	"currency" text,
	"primary_origin" text,
	"metrics_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_identities" (
	"yahoo_symbol" text PRIMARY KEY NOT NULL,
	"name" text,
	"exchange_suffix" text,
	"mic" text,
	"country" text,
	"local_code" text,
	"filing_source" text,
	"entity_scheme" text,
	"entity_id" text,
	"warehouse_key" bigint,
	"match" text DEFAULT 'none' NOT NULL,
	"status" text NOT NULL,
	"candidates_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_identities_status_check" CHECK ("security_identities"."status" IN ('mapped', 'ambiguous', 'unmapped'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"metric" text NOT NULL,
	"direction" text NOT NULL,
	"threshold" numeric NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_value" numeric,
	"checked_at" timestamp with time zone,
	"triggered_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_alerts_direction_check" CHECK ("stock_alerts"."direction" IN ('above', 'below'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "portfolio_events_sequence_idx" ON "portfolio_events" USING btree ("sequence");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "portfolio_holdings_position_idx" ON "portfolio_holdings" USING btree ("symbol","broker","currency");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "saved_screens_name_idx" ON "saved_screens" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "screener_rows_sector_idx" ON "screener_rows" USING btree ("sector");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_identities_entity_idx" ON "security_identities" USING btree ("filing_source","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stock_alerts_rule_idx" ON "stock_alerts" USING btree ("symbol","metric","direction","threshold");