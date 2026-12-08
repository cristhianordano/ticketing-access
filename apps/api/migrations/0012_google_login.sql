CREATE TABLE "identity"."invitation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "identity"."app_user" ALTER COLUMN "document" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."app_user" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "identity"."app_user" ADD COLUMN "google_sub" text;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD COLUMN "auth_method" text DEFAULT 'password' NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."invitation" ADD CONSTRAINT "invitation_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."invitation" ADD CONSTRAINT "invitation_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."invitation" ADD CONSTRAINT "invitation_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invitation_user_idx" ON "identity"."invitation" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "identity"."app_user" ADD CONSTRAINT "app_user_org_email_uq" UNIQUE("organizer_id","email");--> statement-breakpoint
ALTER TABLE "identity"."app_user" ADD CONSTRAINT "app_user_org_google_uq" UNIQUE("organizer_id","google_sub");