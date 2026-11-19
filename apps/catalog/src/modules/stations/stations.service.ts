import { Injectable } from '@nestjs/common';
import { GetStationsDto, GetStationsResponseDto } from './dtos/get-stations.dto';
import { GetStationsUseCase } from './use-cases';

@Injectable()
export class StationsService {
    constructor(private readonly getStationsUseCase: GetStationsUseCase) { }

    getStations(dto: GetStationsDto): Promise<GetStationsResponseDto> {
        return this.getStationsUseCase.execute(dto);
    }
}