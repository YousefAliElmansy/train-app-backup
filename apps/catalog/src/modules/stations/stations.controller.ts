import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { Metadata } from '@grpc/grpc-js';
import { StationsService } from './stations.service';
import { GetStationsDto } from './dtos/get-stations.dto';

@Controller()
export class StationsController {
    constructor(private readonly stationsService: StationsService) { }

    @GrpcMethod('CatalogService', 'GetStations')
    getStations(data: GetStationsDto, metadata?: Metadata) {

        const metaLang = metadata?.get('x-language')?.[0]?.toString();
        return this.stationsService.getStations({
            query: data?.query,
            language: data?.language || metaLang || 'ar',
        });
    }
}