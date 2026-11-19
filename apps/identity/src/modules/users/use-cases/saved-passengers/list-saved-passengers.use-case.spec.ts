import { DataSource } from 'typeorm';
import { ListSavedPassengersUseCase, MAX_EXTRA_PASSENGERS } from './list-saved-passengers.use-case';
import { SavedPassengerMapper } from './saved-passenger.mapper';
import { SavedPassenger } from '../../entities/saved-passenger.entity';

describe('ListSavedPassengersUseCase', () => {
    let useCase: ListSavedPassengersUseCase;
    let repo: { find: jest.Mock };
    let dataSource: { getRepository: jest.Mock };
    let mapper: { toDto: jest.Mock };

    beforeEach(() => {
        repo = { find: jest.fn() };
        dataSource = { getRepository: jest.fn().mockReturnValue(repo) };
        mapper = {
            toDto: jest.fn((p) => ({
                id: p.id,
                firstName: p.first_name,
                isSelf: p.is_self,
            })),
        };

        useCase = new ListSavedPassengersUseCase(dataSource as unknown as DataSource, mapper as unknown as SavedPassengerMapper);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should return mapped passengers ordered by is_self DESC and count only extra passengers', async () => {
        const records = [
            { id: 'p-self', user_id: 'u-1', first_name: 'Self', is_self: true },
            { id: 'p-1', user_id: 'u-1', first_name: 'Extra 1', is_self: false },
            { id: 'p-2', user_id: 'u-1', first_name: 'Extra 2', is_self: false },
        ] as SavedPassenger[];
        repo.find.mockResolvedValue(records);

        const result = await useCase.execute('u-1');

        expect(dataSource.getRepository).toHaveBeenCalledWith(SavedPassenger);
        expect(repo.find).toHaveBeenCalledWith({
            where: { user_id: 'u-1' },
            order: { is_self: 'DESC', created_at: 'ASC' },
        });
        expect(result).toEqual({
            items: [
                { id: 'p-self', firstName: 'Self', isSelf: true },
                { id: 'p-1', firstName: 'Extra 1', isSelf: false },
                { id: 'p-2', firstName: 'Extra 2', isSelf: false },
            ],
            count: 2,
            maxAllowed: MAX_EXTRA_PASSENGERS,
        });
    });

    it('should return empty items and 0 count when user has no saved passengers', async () => {
        repo.find.mockResolvedValue([]);

        const result = await useCase.execute('u-empty');

        expect(result).toEqual({
            items: [],
            count: 0,
            maxAllowed: MAX_EXTRA_PASSENGERS,
        });
    });
});