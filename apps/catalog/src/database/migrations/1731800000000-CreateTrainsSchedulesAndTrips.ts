import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTrainsSchedulesAndTrips1731800000000
  implements MigrationInterface {
  name = 'CreateTrainsSchedulesAndTrips1731800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "coach_classes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" varchar(30) NOT NULL,
        "name_ar" varchar(100) NOT NULL,
        "name_en" varchar(100) NOT NULL,
        "display_order" int NOT NULL DEFAULT 1,
        CONSTRAINT "PK_coach_classes" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_coach_classes_code" UNIQUE ("code")
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "trains" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "train_number" varchar(20) NOT NULL,
        "train_type" varchar(30) NOT NULL,
        "name_ar" varchar(150) NOT NULL,
        "name_en" varchar(150) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_trains" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_trains_train_number" UNIQUE ("train_number")
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "coaches" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "train_id" uuid NOT NULL,
        "coach_class_id" uuid NOT NULL,
        "coach_number" int NOT NULL,
        "seat_count" int NOT NULL,
        "seat_layout" varchar(10) NOT NULL DEFAULT '2+2',
        CONSTRAINT "PK_coaches" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_coaches_train_number" UNIQUE ("train_id", "coach_number"),
        CONSTRAINT "FK_coaches_train" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_coaches_class" FOREIGN KEY ("coach_class_id") REFERENCES "coach_classes"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "seats" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "coach_id" uuid NOT NULL,
        "seat_number" varchar(10) NOT NULL,
        "row_number" int NOT NULL DEFAULT 1,
        "seat_column" varchar(2) NOT NULL DEFAULT 'A',
        "position" varchar(20) NOT NULL,
        "adjacent_seat_number" varchar(10) NULL,
        CONSTRAINT "PK_seats" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_seats_coach_number" UNIQUE ("coach_id", "seat_number"),
        CONSTRAINT "FK_seats_coach" FOREIGN KEY ("coach_id") REFERENCES "coaches"("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "schedules" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "train_id" uuid NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_schedules" PRIMARY KEY ("id"),
        CONSTRAINT "FK_schedules_train" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "schedule_stops" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "schedule_id" uuid NOT NULL,
        "station_id" uuid NOT NULL,
        "stop_order" int NOT NULL,
        "arrival_time" time NULL,
        "departure_time" time NULL,
        "day_offset" int NOT NULL DEFAULT 0,
        CONSTRAINT "PK_schedule_stops" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_schedule_stops_order" UNIQUE ("schedule_id", "stop_order"),
        CONSTRAINT "UQ_schedule_stops_station" UNIQUE ("schedule_id", "station_id"),
        CONSTRAINT "FK_schedule_stops_schedule" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_schedule_stops_station" FOREIGN KEY ("station_id") REFERENCES "stations"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "scheduled_trips" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "schedule_id" uuid NOT NULL,
        "train_id" uuid NOT NULL,
        "service_date" date NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'SCHEDULED',
        "delay_minutes" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_scheduled_trips" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_scheduled_trips_date" UNIQUE ("schedule_id", "service_date"),
        CONSTRAINT "FK_scheduled_trips_schedule" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_scheduled_trips_train" FOREIGN KEY ("train_id") REFERENCES "trains"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "trip_fares" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "trip_id" uuid NOT NULL,
        "origin_station_id" uuid NOT NULL,
        "destination_station_id" uuid NOT NULL,
        "coach_class_id" uuid NOT NULL,
        "price_piasters" int NOT NULL,
        "effective_from" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PK_trip_fares" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_trip_fares_segment_class_effective" UNIQUE ("trip_id", "origin_station_id", "destination_station_id", "coach_class_id", "effective_from"),
        CONSTRAINT "FK_trip_fares_trip" FOREIGN KEY ("trip_id") REFERENCES "scheduled_trips"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_trip_fares_origin" FOREIGN KEY ("origin_station_id") REFERENCES "stations"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_trip_fares_dest" FOREIGN KEY ("destination_station_id") REFERENCES "stations"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_trip_fares_class" FOREIGN KEY ("coach_class_id") REFERENCES "coach_classes"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "recent_searches" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "origin_station_id" uuid NOT NULL,
        "destination_station_id" uuid NOT NULL,
        "departure_date" date NOT NULL,
        "return_date" date NULL,
        "is_round_trip" boolean NOT NULL DEFAULT false,
        "coach_class" varchar(30) NOT NULL,
        "passengers" int NOT NULL DEFAULT 1,
        "train_number" varchar(20) NOT NULL DEFAULT '',
        "searched_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_recent_searches" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_recent_searches_user_dedup" UNIQUE ("user_id", "origin_station_id", "destination_station_id", "coach_class", "is_round_trip", "train_number"),
        CONSTRAINT "FK_recent_searches_origin" FOREIGN KEY ("origin_station_id") REFERENCES "stations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_recent_searches_dest" FOREIGN KEY ("destination_station_id") REFERENCES "stations"("id") ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS "IDX_recent_searches_user_searched_at" ON "recent_searches" ("user_id", "searched_at" DESC);
    `);

    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_schedule_stops_station" ON "schedule_stops" ("station_id", "stop_order");`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_scheduled_trips_service_date" ON "scheduled_trips" ("service_date", "status");`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_trip_fares_lookup" ON "trip_fares" ("trip_id", "origin_station_id", "destination_station_id", "effective_from");`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "trip_fares";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "scheduled_trips";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "schedule_stops";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "schedules";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "seats";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "coaches";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "trains";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "coach_classes";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "recent_searches";`);
  }
}