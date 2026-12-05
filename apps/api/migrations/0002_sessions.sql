CREATE TABLE "identity"."session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizer_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "session_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "org"."organizer" ADD COLUMN "slug" text NOT NULL;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD CONSTRAINT "session_organizer_id_organizer_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "org"."organizer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD CONSTRAINT "session_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "identity"."session" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "org"."organizer" ADD CONSTRAINT "organizer_slug_unique" UNIQUE("slug");