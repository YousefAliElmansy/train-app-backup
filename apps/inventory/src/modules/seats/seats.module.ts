import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { InboxModule } from 'libs/inbox/src';
import { SeatsController } from './seats.controller';
import { SeatsService } from './seats.service';
import { SegmentValidator } from './validators/segment.validator';
import { GetAvailabilityUseCase } from './use-cases/get-availability.use-case';
import { SyncTripPublicationUseCase } from './use-cases/sync-trip-publication.use-case';
import { CatalogLayoutSeam } from './seams/catalog-layout.seam';
import { TripPublishedProcessor } from './processors/trip-published.processor';
import { SeatAllocatorService } from './services/seat-allocator.service';

@Module({
    imports: [
        InboxModule,
        ClientsModule.registerAsync([
            {
                name: 'CATALOG_PACKAGE',
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'catalog',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/catalog.proto'),
                        url: config.get<string>('inventory.grpc.catalogUrl', 'localhost:50052'),
                    },
                }),
            },
        ]),
    ],
    controllers: [SeatsController],
    providers: [
        SeatsService,
        SegmentValidator,
        GetAvailabilityUseCase,
        SyncTripPublicationUseCase,
        CatalogLayoutSeam,
        TripPublishedProcessor,
        SeatAllocatorService
    ],
    exports: [SeatsService, SegmentValidator, SeatAllocatorService],
})
export class SeatsModule { }