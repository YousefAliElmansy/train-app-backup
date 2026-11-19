import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { SavedPassengerMapper } from './saved-passenger.mapper';

export const MAX_EXTRA_PASSENGERS = 10;

@Injectable()
export class ListSavedPassengersUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly mapper: SavedPassengerMapper,
    ) { }

    async execute(userId: string) {
        const items = await this.dataSource.getRepository(SavedPassenger).find({
            where: { user_id: userId },
            order: { is_self: 'DESC', created_at: 'ASC' },
        });

        const extraCount = items.filter((p) => !p.is_self).length;
        return {
            items: items.map((p) => this.mapper.toDto(p)),
            count: extraCount,
            maxAllowed: MAX_EXTRA_PASSENGERS,
        };
    }
}