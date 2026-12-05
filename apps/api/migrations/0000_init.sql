CREATE SCHEMA "access";
--> statement-breakpoint
CREATE SCHEMA "audit";
--> statement-breakpoint
CREATE SCHEMA "cashier";
--> statement-breakpoint
CREATE SCHEMA "catalog";
--> statement-breakpoint
CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE SCHEMA "org";
--> statement-breakpoint
CREATE SCHEMA "sales";
--> statement-breakpoint
CREATE SCHEMA "tickets";
--> statement-breakpoint
CREATE TABLE "identity"."app_user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"document" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text,
	"pin_hash" text,
	"active" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_user_org_document_uq" UNIQUE("organizer_id","document"),
	CONSTRAINT "app_user_role_ck" CHECK ("identity"."app_user"."role" in ('admin','cashier','gate','supervisor','support','auditor','external_organizer'))
);
--> statement-breakpoint
CREATE TABLE "audit"."log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"before" jsonb,
	"after" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cashier"."cash_shift" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"opening_amount" bigint DEFAULT 0 NOT NULL,
	"declared_amount" bigint,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "catalog"."checkpoint" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'gate' NOT NULL,
	CONSTRAINT "checkpoint_kind_ck" CHECK ("catalog"."checkpoint"."kind" in ('gate','zone'))
);
--> statement-breakpoint
CREATE TABLE "catalog"."checkpoint_sector" (
	"organizer_id" uuid NOT NULL,
	"checkpoint_id" uuid NOT NULL,
	"sector_id" uuid NOT NULL,
	CONSTRAINT "checkpoint_sector_checkpoint_id_sector_id_pk" PRIMARY KEY("checkpoint_id","sector_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."device" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"app_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access"."entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"checkpoint_id" uuid NOT NULL,
	"device_id" uuid,
	"operator_id" uuid,
	"outcome" text NOT NULL,
	"offline" boolean DEFAULT false NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_outcome_ck" CHECK ("access"."entry"."outcome" in ('accepted','conflict'))
);
--> statement-breakpoint
CREATE TABLE "catalog"."event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"max_tickets_per_document" integer DEFAULT 10 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_status_ck" CHECK ("catalog"."event"."status" in ('draft','on_sale','closed'))
);
--> statement-breakpoint
CREATE TABLE "catalog"."event_sector" (
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"sector_id" uuid NOT NULL,
	"require_document" boolean DEFAULT false NOT NULL,
	CONSTRAINT "event_sector_event_id_sector_id_pk" PRIMARY KEY("event_id","sector_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."event_session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"idx" smallint NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "event_session_idx_uq" UNIQUE("event_id","idx"),
	CONSTRAINT "event_session_idx_ck" CHECK ("catalog"."event_session"."idx" between 0 and 15)
);
--> statement-breakpoint
CREATE TABLE "sales"."orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"cash_shift_id" uuid,
	"buyer_name" text NOT NULL,
	"buyer_document" text NOT NULL,
	"total" bigint NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_idem_uq" UNIQUE("organizer_id","idempotency_key"),
	CONSTRAINT "order_status_ck" CHECK ("sales"."orders"."status" in ('completed','voided')),
	CONSTRAINT "order_total_ck" CHECK ("sales"."orders"."total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "org"."organizer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tax_id" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount" bigint NOT NULL,
	"reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_method_ck" CHECK ("sales"."payment"."method" in ('cash','pos','transfer','courtesy')),
	CONSTRAINT "payment_reference_ck" CHECK ("sales"."payment"."method" not in ('pos','transfer') or coalesce("sales"."payment"."reference", '') <> ''),
	CONSTRAINT "payment_courtesy_ck" CHECK ("sales"."payment"."method" <> 'courtesy' or "sales"."payment"."amount" = 0),
	CONSTRAINT "payment_amount_ck" CHECK ("sales"."payment"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "access"."presence" (
	"organizer_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"checkpoint_id" uuid NOT NULL,
	"entered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "presence_ticket_id_session_id_pk" PRIMARY KEY("ticket_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."rate" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"sector_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"price" bigint NOT NULL,
	"quota" integer NOT NULL,
	"sold" integer DEFAULT 0 NOT NULL,
	"session_mask" integer NOT NULL,
	"valid_from" timestamp with time zone,
	"valid_until" timestamp with time zone,
	CONSTRAINT "rate_no_oversell_ck" CHECK ("catalog"."rate"."sold" >= 0 and "catalog"."rate"."sold" <= "catalog"."rate"."quota"),
	CONSTRAINT "rate_price_ck" CHECK ("catalog"."rate"."price" >= 0),
	CONSTRAINT "rate_mask_ck" CHECK ("catalog"."rate"."session_mask" between 1 and 65535)
);
--> statement-breakpoint
CREATE TABLE "access"."scan_attempt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"ticket_id" uuid,
	"checkpoint_id" uuid,
	"device_id" uuid,
	"operator_id" uuid,
	"result" text NOT NULL,
	"reason" text,
	"offline" boolean DEFAULT false NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scan_attempt_result_ck" CHECK ("access"."scan_attempt"."result" in ('accepted','rejected','conflict'))
);
--> statement-breakpoint
CREATE TABLE "catalog"."sector" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"capacity" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org"."signing_key" (
	"organizer_id" uuid NOT NULL,
	"key_id" smallint NOT NULL,
	"public_key" "bytea" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signing_key_organizer_id_key_id_pk" PRIMARY KEY("organizer_id","key_id")
);
--> statement-breakpoint
CREATE TABLE "tickets"."ticket" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"sector_id" uuid NOT NULL,
	"rate_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"holder_name" text NOT NULL,
	"holder_document" text NOT NULL,
	"session_mask" integer NOT NULL,
	"revision" smallint DEFAULT 0 NOT NULL,
	"key_id" smallint DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'issued' NOT NULL,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_status_ck" CHECK ("tickets"."ticket"."status" in ('issued','void')),
	CONSTRAINT "ticket_revision_ck" CHECK ("tickets"."ticket"."revision" between 0 and 255),
	CONSTRAINT "ticket_void_reason_ck" CHECK ("tickets"."ticket"."status" <> 'void' or coalesce("tickets"."ticket"."void_reason", '') <> '')
);
--> statement-breakpoint
CREATE TABLE "catalog"."venue" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address" text
);
--> statement-breakpoint
ALTER TABLE "identity"."app_user" ADD CONSTRAINT "app_user_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit"."log" ADD CONSTRAINT "log_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashier"."cash_shift" ADD CONSTRAINT "cash_shift_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cashier"."cash_shift" ADD CONSTRAINT "cash_shift_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."checkpoint" ADD CONSTRAINT "checkpoint_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."checkpoint" ADD CONSTRAINT "checkpoint_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "catalog"."venue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."checkpoint_sector" ADD CONSTRAINT "checkpoint_sector_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."checkpoint_sector" ADD CONSTRAINT "checkpoint_sector_checkpoint_id_checkpoint_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "catalog"."checkpoint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."checkpoint_sector" ADD CONSTRAINT "checkpoint_sector_sector_id_sector_id_fk" FOREIGN KEY ("sector_id") REFERENCES "catalog"."sector"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."device" ADD CONSTRAINT "device_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_ticket_id_ticket_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "tickets"."ticket"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_session_id_event_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "catalog"."event_session"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_checkpoint_id_checkpoint_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "catalog"."checkpoint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "identity"."device"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."entry" ADD CONSTRAINT "entry_operator_id_app_user_id_fk" FOREIGN KEY ("operator_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event" ADD CONSTRAINT "event_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event" ADD CONSTRAINT "event_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "catalog"."venue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event_sector" ADD CONSTRAINT "event_sector_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event_sector" ADD CONSTRAINT "event_sector_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event_sector" ADD CONSTRAINT "event_sector_sector_id_sector_id_fk" FOREIGN KEY ("sector_id") REFERENCES "catalog"."sector"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event_session" ADD CONSTRAINT "event_session_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."event_session" ADD CONSTRAINT "event_session_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_seller_id_app_user_id_fk" FOREIGN KEY ("seller_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."orders" ADD CONSTRAINT "orders_cash_shift_id_cash_shift_id_fk" FOREIGN KEY ("cash_shift_id") REFERENCES "cashier"."cash_shift"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."payment" ADD CONSTRAINT "payment_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."payment" ADD CONSTRAINT "payment_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."presence" ADD CONSTRAINT "presence_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."presence" ADD CONSTRAINT "presence_ticket_id_ticket_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "tickets"."ticket"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."presence" ADD CONSTRAINT "presence_session_id_event_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "catalog"."event_session"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."presence" ADD CONSTRAINT "presence_checkpoint_id_checkpoint_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "catalog"."checkpoint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."rate" ADD CONSTRAINT "rate_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."rate" ADD CONSTRAINT "rate_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."rate" ADD CONSTRAINT "rate_sector_id_sector_id_fk" FOREIGN KEY ("sector_id") REFERENCES "catalog"."sector"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."scan_attempt" ADD CONSTRAINT "scan_attempt_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access"."scan_attempt" ADD CONSTRAINT "scan_attempt_checkpoint_id_checkpoint_id_fk" FOREIGN KEY ("checkpoint_id") REFERENCES "catalog"."checkpoint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."sector" ADD CONSTRAINT "sector_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."sector" ADD CONSTRAINT "sector_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "catalog"."venue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."signing_key" ADD CONSTRAINT "signing_key_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD CONSTRAINT "ticket_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD CONSTRAINT "ticket_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "catalog"."event"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD CONSTRAINT "ticket_sector_id_sector_id_fk" FOREIGN KEY ("sector_id") REFERENCES "catalog"."sector"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD CONSTRAINT "ticket_rate_id_rate_id_fk" FOREIGN KEY ("rate_id") REFERENCES "catalog"."rate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets"."ticket" ADD CONSTRAINT "ticket_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."venue" ADD CONSTRAINT "venue_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit"."log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_shift_one_open_per_user" ON "cashier"."cash_shift" USING btree ("user_id") WHERE "cashier"."cash_shift"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "entry_ticket_idx" ON "access"."entry" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "order_event_buyer_idx" ON "sales"."orders" USING btree ("event_id","buyer_document");--> statement-breakpoint
CREATE INDEX "scan_attempt_ticket_idx" ON "access"."scan_attempt" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "ticket_event_idx" ON "tickets"."ticket" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "ticket_order_idx" ON "tickets"."ticket" USING btree ("order_id");