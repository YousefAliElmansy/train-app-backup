import { Test, TestingModule } from '@nestjs/testing';
import { SignOutUseCase } from './signout.use-case';
import { SessionService } from '../services/session.service';

describe('SignOutUseCase', () => {
    let useCase: SignOutUseCase;
    let sessionService: jest.Mocked<SessionService>;

    beforeEach(async () => {
        const mockSessionService = {
            revokeFamilyByToken: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                SignOutUseCase,
                { provide: SessionService, useValue: mockSessionService },
            ],
        }).compile();

        useCase = module.get(SignOutUseCase);
        sessionService = module.get(SessionService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(useCase).toBeDefined();
    });

    it('should revoke session family by refresh token and return { success: true }', async () => {
        const result = await useCase.execute({ refreshToken: 'raw-refresh-token-123' });

        expect(sessionService.revokeFamilyByToken).toHaveBeenCalledTimes(1);
        expect(sessionService.revokeFamilyByToken).toHaveBeenCalledWith('raw-refresh-token-123');
        expect(result).toEqual({ success: true });
    });

    it('should propagate errors thrown by SessionService.revokeFamilyByToken', async () => {
        sessionService.revokeFamilyByToken.mockRejectedValueOnce(new Error('Database error'));

        await expect(
            useCase.execute({ refreshToken: 'raw-refresh-token-123' }),
        ).rejects.toThrow('Database error');
    });
});