CREATE TABLE "sales"."refund" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"cash_shift_id" uuid,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_ticket_id_unique" UNIQUE("ticket_id"),
	CONSTRAINT "refund_method_ck" CHECK ("sales"."refund"."method" in ('cash','pos','transfer')),
	CONSTRAINT "refund_amount_ck" CHECK ("sales"."refund"."amount" >= 0),
	CONSTRAINT "refund_reference_ck" CHECK ("sales"."refund"."method" = 'cash' or coalesce("sales"."refund"."reference", '') <> '')
);
--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD COLUMN "price" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "sales"."refund" ADD CONSTRAINT "refund_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."refund" ADD CONSTRAINT "refund_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."refund" ADD CONSTRAINT "refund_cash_shift_id_cash_shift_id_fk" FOREIGN KEY ("cash_shift_id") REFERENCES "cashier"."cash_shift"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."refund" ADD CONSTRAINT "refund_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_updated_idx" ON "tickets"."ticket" USING btree ("organizer_id","updated_at");