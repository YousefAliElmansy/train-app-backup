import { Injectable } from '@nestjs/common';
import { RecentSearchesRepository } from '../repositories/recent-searches.repository';

export interface GetRecentSearchesInput {
    user_id: string;
    language?: string;
    correlation_id?: string;
}

@Injectable()
export class GetRecentSearchesUseCase {
    constructor(private readonly recentSearchesRepo: RecentSearchesRepository) { }

    async execute(input: GetRecentSearchesInput) {
        const lang = (input.language || 'ar').toLowerCase() === 'en' ? 'en' : 'ar';
        const items = await this.recentSearchesRepo.findByUserId(input.user_id, lang);
        return { items };
    }
}