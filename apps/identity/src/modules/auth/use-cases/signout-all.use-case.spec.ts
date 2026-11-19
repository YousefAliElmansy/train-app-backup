import { Test, TestingModule } from '@nestjs/testing';
import { SignOutAllUseCase } from './signout-all.use-case';
import { SessionService } from '../services/session.service';

describe('SignOutAllUseCase', () => {
    let useCase: SignOutAllUseCase;
    let sessionService: jest.Mocked<SessionService>;

    beforeEach(async () => {
        const mockSessionService = {
            revokeAllForUser: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                SignOutAllUseCase,
                { provide: SessionService, useValue: mockSessionService },
            ],
        }).compile();

        useCase = module.get(SignOutAllUseCase);
        sessionService = module.get(SessionService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(useCase).toBeDefined();
    });

    it('should revoke all sessions for the given userId and return { success: true }', async () => {
        const result = await useCase.execute({ userId: '11111111-1111-4111-8111-111111111111' });

        expect(sessionService.revokeAllForUser).toHaveBeenCalledTimes(1);
        expect(sessionService.revokeAllForUser).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
        );
        expect(result).toEqual({ success: true });
    });

    it('should propagate errors thrown by SessionService.revokeAllForUser', async () => {
        sessionService.revokeAllForUser.mockRejectedValueOnce(new Error('Database error'));

        await expect(
            useCase.execute({ userId: '11111111-1111-4111-8111-111111111111' }),
        ).rejects.toThrow('Database error');
    });
});