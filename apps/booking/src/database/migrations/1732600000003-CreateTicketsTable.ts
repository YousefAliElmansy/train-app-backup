import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTicketsTable1764400000000 implements MigrationInterface {
    name = 'CreateTicketsTable1764400000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tickets_status_enum') THEN
                    CREATE TYPE "public"."tickets_status_enum" AS ENUM('ISSUED', 'USED', 'CANCELLED');
                END IF;
            END
            $$;
        `);

        await queryRunner.query(`
            CREATE TABLE "tickets" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "ticket_number" character varying(32) NOT NULL,
                "booking_id" uuid NOT NULL,
                "booking_leg_id" uuid NOT NULL,
                "booking_passenger_id" uuid NOT NULL,
                "traveller_id" uuid NOT NULL,
                "booking_reference" character varying(20) NOT NULL,
                "status" "public"."tickets_status_enum" NOT NULL DEFAULT 'ISSUED',
                "passenger_index" integer NOT NULL,
                "passenger_first_name" character varying(100) NOT NULL,
                "passenger_last_name" character varying(100) NOT NULL,
                "masked_national_id" character varying(32) NOT NULL,
                "leg_index" integer NOT NULL,
                "trip_id" uuid NOT NULL,
                "train_number" character varying(32) NOT NULL,
                "train_type" character varying(64) NOT NULL,
                "origin_station_id" uuid NOT NULL,
                "origin_station_name" character varying(150) NOT NULL,
                "destination_station_id" uuid NOT NULL,
                "destination_station_name" character varying(150) NOT NULL,
                "departure_date" character varying(16) NOT NULL,
                "departure_time" character varying(16) NOT NULL,
                "arrival_time" character varying(16) NOT NULL,
                "class_code" character varying(32) NOT NULL,
                "class_name" character varying(100) NOT NULL,
                "fare_piasters" integer NOT NULL,
                "coach_number" integer,
                "seat_number" character varying(24),
                "qr_payload" jsonb NOT NULL,
                "qr_signature" character varying(128) NOT NULL,
                "issued_at" TIMESTAMP WITH TIME ZONE NOT NULL,
                "used_at" TIMESTAMP WITH TIME ZONE,
                "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                CONSTRAINT "PK_tickets_id" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_tickets_ticket_number" UNIQUE ("ticket_number"),
                CONSTRAINT "UQ_tickets_leg_passenger" UNIQUE ("booking_leg_id", "booking_passenger_id")
            )
        `);

        await queryRunner.query(`
            CREATE INDEX "IDX_tickets_booking_id" ON "tickets" ("booking_id")
        `);
        await queryRunner.query(`
            CREATE INDEX "IDX_tickets_traveller_id" ON "tickets" ("traveller_id")
        `);

        await queryRunner.query(`
            ALTER TABLE "tickets"
            ADD CONSTRAINT "FK_tickets_booking_id"
            FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `);
        await queryRunner.query(`
            ALTER TABLE "tickets"
            ADD CONSTRAINT "FK_tickets_booking_leg_id"
            FOREIGN KEY ("booking_leg_id") REFERENCES "booking_legs"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `);
        await queryRunner.query(`
            ALTER TABLE "tickets"
            ADD CONSTRAINT "FK_tickets_booking_passenger_id"
            FOREIGN KEY ("booking_passenger_id") REFERENCES "booking_passengers"("id") ON DELETE CASCADE ON UPDATE NO ACTION
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "tickets" DROP CONSTRAINT "FK_tickets_booking_passenger_id"`);
        await queryRunner.query(`ALTER TABLE "tickets" DROP CONSTRAINT "FK_tickets_booking_leg_id"`);
        await queryRunner.query(`ALTER TABLE "tickets" DROP CONSTRAINT "FK_tickets_booking_id"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_tickets_traveller_id"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_tickets_booking_id"`);
        await queryRunner.query(`DROP TABLE "tickets"`);
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."tickets_status_enum"`);
    }
}