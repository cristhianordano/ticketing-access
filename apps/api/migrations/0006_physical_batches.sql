CREATE TABLE "tickets"."physical_ticket" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"rate_id" uuid NOT NULL,
	"sector_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"price" bigint NOT NULL,
	"session_mask" integer NOT NULL,
	"key_id" smallint NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"printed_at" timestamp with time zone,
	"sold_at" timestamp with time zone,
	CONSTRAINT "physical_number_uq" UNIQUE("event_id","number"),
	CONSTRAINT "physical_status_ck" CHECK ("tickets"."physical_ticket"."status" in ('available','sold'))
);
--> statement-breakpoint
CREATE TABLE "tickets"."batch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"rate_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"first_number" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "batch_quantity_ck" CHECK ("tickets"."batch"."quantity" between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "catalog"."rate" ADD COLUMN "physical" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_batch_id_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "tickets"."batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_rate_id_rate_id_fk" FOREIGN KEY ("rate_id") REFERENCES "catalog"."rate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_sector_id_sector_id_fk" FOREIGN KEY ("sector_id") REFERENCES "catalog"."sector"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."batch" ADD CONSTRAINT "batch_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."batch" ADD CONSTRAINT "batch_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."batch" ADD CONSTRAINT "batch_rate_id_rate_id_fk" FOREIGN KEY ("rate_id") REFERENCES "catalog"."rate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."batch" ADD CONSTRAINT "batch_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "physical_rate_status_idx" ON "tickets"."physical_ticket" USING btree ("rate_id","status");