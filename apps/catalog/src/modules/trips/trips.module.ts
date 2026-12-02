import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { OutboxEvent, OutboxModule } from 'libs/outbox/src';
import { CoachClass } from './entities/coach-class.entity';
import { Train } from './entities/train.entity';
import { Coach } from './entities/coach.entity';
import { Seat } from './entities/seat.entity';
import { Schedule } from './entities/schedule.entity';
import { ScheduleStop } from './entities/schedule-stop.entity';
import { ScheduledTrip } from './entities/scheduled-trip.entity';
import { TripFare } from './entities/trip-fare.entity';
import { Station } from '../stations/entities/station.entity';
import { StationsModule } from '../stations/stations.module';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';
import { TripsCacheService } from './trips-cache.service';
import { TripsSeedService } from './seed/trips.seed';
import { TripSchedulerService } from './services/trip-scheduler.service';
import { CatalogOutboxProcessor } from './processors/catalog-outbox.processor';
import { TripsQueryRepository } from './repositories/trips-query.repository';
import { SearchTripsValidator } from './validators/search-trips.validator';
import { SeatAvailabilitySeam } from './seams/seat-availability.seam';
import { SearchTripsUseCase } from './use-cases/search-trips.use-case';
import { GetTripDetailsUseCase } from './use-cases/get-trip-details.use-case';
import { RecentSearch } from './entities/recent-search.entity';
import { SearchReturnTripsUseCase } from './use-cases/search-return-trips.use-case';
import { GetTripStopsUseCase } from './use-cases/get-trip-stops.use-case';
import { GetRecentSearchesUseCase } from './use-cases/get-recent-searches.use-case';
import { RecentSearchesRepository } from './repositories/recent-searches.repository';
import { CacheInvalidationProcessor } from './processors/cache-invalidation.processor';
import { GetAuditLogsUseCase } from './use-cases/operator/get-audit-logs.use-case';
import { CancelTripUseCase } from './use-cases/operator/cancel-trip.use-case';
import { UpdateTripFareUseCase } from './use-cases/operator/update-trip-fare.use-case';
import { PublishTripUseCase } from './use-cases/operator/publish-trip.use-case';
import { OperatorAuditOutboxHelper } from './helpers/operator-audit-outbox.helper';
import { GetTrainLayoutUseCase } from './use-cases/get-train-layout.use-case';
import { InventoryAvailabilityProcessor } from './processors/inventory-availability.processor';
import { AvailabilityCoalescerService } from './services/availability-coalescer.service';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            CoachClass,
            Train,
            Coach,
            Seat,
            Schedule,
            ScheduleStop,
            ScheduledTrip,
            TripFare,
            Station,
            RecentSearch,
            OutboxEvent,
        ]),
        ClientsModule.registerAsync([
            {
                name: 'INVENTORY_PACKAGE',
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'inventory',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/inventory.proto'),
                        url: config.get<string>('INVENTORY_GRPC_URL', 'localhost:50053'),
                        loader: {
                            keepCase: true,
                        },
                    },
                }),
            },
        ]),
        StationsModule,
        OutboxModule,
    ],
    controllers: [TripsController],
    providers: [
        TripsService,
        TripsCacheService,
        TripsSeedService,
        TripSchedulerService,
        CatalogOutboxProcessor,
        CacheInvalidationProcessor,
        TripsQueryRepository,
        SearchTripsValidator,
        SeatAvailabilitySeam,
        SearchTripsUseCase,
        GetTripDetailsUseCase,
        SearchReturnTripsUseCase,
        GetTripStopsUseCase,
        GetRecentSearchesUseCase,
        RecentSearchesRepository,
        GetAuditLogsUseCase,
        CancelTripUseCase,
        UpdateTripFareUseCase,
        PublishTripUseCase,
        OperatorAuditOutboxHelper,
        GetTrainLayoutUseCase,
        AvailabilityCoalescerService,
        InventoryAvailabilityProcessor,
    ],
})
export class TripsModule { }