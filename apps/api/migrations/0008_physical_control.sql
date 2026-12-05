ALTER TABLE "tickets"."physical_ticket" DROP CONSTRAINT "physical_status_ck";--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD COLUMN "sold_by" uuid;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD COLUMN "cash_shift_id" uuid;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD COLUMN "void_reason" text;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_assigned_to_app_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_sold_by_app_user_id_fk" FOREIGN KEY ("sold_by") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_ticket_cash_shift_id_cash_shift_id_fk" FOREIGN KEY ("cash_shift_id") REFERENCES "cashier"."cash_shift"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_void_reason_ck" CHECK ("tickets"."physical_ticket"."status" <> 'void' or coalesce("tickets"."physical_ticket"."void_reason", '') <> '');--> statement-breakpoint
ALTER TABLE "tickets"."physical_ticket" ADD CONSTRAINT "physical_status_ck" CHECK ("tickets"."physical_ticket"."status" in ('available','assigned','sold','void'));