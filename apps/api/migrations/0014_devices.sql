ALTER TABLE "identity"."device" ADD COLUMN "public_key" jsonb;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD COLUMN "device_id" uuid;