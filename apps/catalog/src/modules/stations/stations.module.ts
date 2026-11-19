import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Governorate } from './entities/governorate.entity';
import { Station } from './entities/station.entity';
import { StationsCacheService } from './stations.cache.service';
import { StationsSeedService } from './seed/stations.seed';
import { StationsService } from './stations.service';
import { StationsController } from './stations.controller';
import { STATIONS_USE_CASES } from './use-cases';

@Module({
    imports: [TypeOrmModule.forFeature([Governorate, Station])],
    controllers: [StationsController],
    providers: [
        ...STATIONS_USE_CASES,
        StationsService,
        StationsCacheService,
        StationsSeedService,
    ],
    exports: [StationsService, StationsCacheService, StationsSeedService],
})
export class StationsModule { }