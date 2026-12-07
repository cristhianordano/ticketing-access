CREATE TABLE "identity"."role_assignment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"event_id" uuid,
	"expires_at" timestamp with time zone,
	"granted_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_assignment_role_ck" CHECK ("identity"."role_assignment"."role" in ('admin','cashier','gate','supervisor','support','auditor','external_organizer')),
	CONSTRAINT "role_assignment_external_ck" CHECK ("identity"."role_assignment"."role" <> 'external_organizer' or "identity"."role_assignment"."event_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "identity"."role_assignment" ADD CONSTRAINT "role_assignment_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."role_assignment" ADD CONSTRAINT "role_assignment_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."role_assignment" ADD CONSTRAINT "role_assignment_granted_by_app_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "role_assignment_user_idx" ON "identity"."role_assignment" USING btree ("user_id");