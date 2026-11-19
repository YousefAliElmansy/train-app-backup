import { DataSource, QueryFailedError } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';
import { CompleteProfileUseCase } from './complete-profile.use-case';
import { ProfileMapper } from './profile.mapper';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { User } from '../../entities/user.entity';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UserStatus, UserRole } from '../../../../enums/identity.enum';

describe('CompleteProfileUseCase', () => {
    let useCase: CompleteProfileUseCase;
    let userRepo: { findOne: jest.Mock };
    let dataSource: { getRepository: jest.Mock; transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let validator: EgyptianIdentityValidator;
    let outboxService: jest.Mocked<OutboxService>;
    let mapper: ProfileMapper;
    let manager: {
        createQueryBuilder: jest.Mock;
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let qb: any;

    const VALID_INPUT = {
        userId: 'user-1',
        firstName: 'Yousef',
        lastName: 'Elmansy',
        phone: '01012345678',
        nationalId: '29901011234567',
        correlationId: 'corr-123',
    };

    const makeUser = (overrides = {}) =>
        ({
            id: 'user-1',
            email: 'yousef@example.com',
            first_name: 'OldFirst',
            last_name: 'OldLast',
            phone: null,
            national_id_hash: null,
            national_id_enc: null,
            profile_completed_at: null,
            locale: 'ar',
            status: UserStatus.ACTIVE,
            role: UserRole.TRAVELLER,
            ...overrides,
        }) as unknown as User;

    beforeEach(() => {
        userRepo = {
            findOne: jest.fn().mockResolvedValue(makeUser()),
        };

        qb = {
            setLock: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getOneOrFail: jest.fn().mockResolvedValue(makeUser()),
        };

        manager = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_, dto) => ({ id: 'self-pass-1', ...dto })),
            save: jest.fn().mockImplementation((_, entity) => Promise.resolve(entity)),
        };

        dataSource = {
            getRepository: jest.fn().mockReturnValue(userRepo),
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            hashNationalId: jest.fn().mockReturnValue(Buffer.from('hash-new')),
            encryptNationalId: jest.fn().mockReturnValue(Buffer.from('enc-new')),
            decryptNationalId: jest.fn().mockReturnValue('29901011234567'),
            findByPhone: jest.fn().mockResolvedValue(null),
            findByNationalId: jest.fn().mockResolvedValue(null),
        } as any;

        outboxService = {
            emit: jest.fn().mockResolvedValue(undefined),
        } as any;

        validator = new EgyptianIdentityValidator();
        jest.spyOn(validator, 'normalizeAndValidatePhone').mockImplementation((v) => v.trim());
        jest.spyOn(validator, 'normalizeAndValidateNationalId').mockImplementation((v) => v.trim());
        jest.spyOn(validator, 'validateName').mockImplementation((v) => v.trim());

        mapper = new ProfileMapper(usersService, validator);
        useCase = new CompleteProfileUseCase(
            dataSource as unknown as DataSource,
            usersService,
            validator,
            outboxService,
            mapper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    it('should complete profile for first time, create self SavedPassenger, and emit outbox event', async () => {
        const result = await useCase.execute(VALID_INPUT);

        expect(qb.setLock).toHaveBeenCalledWith('pessimistic_write');
        expect(manager.create).toHaveBeenCalledWith(
            SavedPassenger,
            expect.objectContaining({
                user_id: 'user-1',
                first_name: 'Yousef',
                last_name: 'Elmansy',
                is_self: true,
                is_locked: false,
            }),
        );
        expect(outboxService.emit).toHaveBeenCalledWith(
            manager,
            expect.objectContaining({
                eventType: 'user.profile.completed',
                routingKey: 'identity.profile.completed',
                aggregateId: 'user-1',
                headers: { correlationId: 'corr-123' },
            }),
        );
        expect(result).toMatchObject({
            id: 'user-1',
            firstName: 'Yousef',
            lastName: 'Elmansy',
            phone: '01012345678',
            maskedNationalId: '29**********67',
            isProfileCompleted: true,
            isBookable: true,
        });
    });

    it('should update existing self passenger and NOT re-emit outbox event if profile was already completed', async () => {
        const completedDate = new Date('2026-10-01T10:00:00.000Z');
        const alreadyCompletedUser = makeUser({
            phone: '01000000000',
            national_id_hash: Buffer.from('hash-old'),
            national_id_enc: Buffer.from('enc-old'),
            profile_completed_at: completedDate,
        });
        userRepo.findOne.mockResolvedValue(alreadyCompletedUser);
        qb.getOneOrFail.mockResolvedValue(alreadyCompletedUser);

        const existingSelf = {
            id: 'self-1',
            user_id: 'user-1',
            is_self: true,
            is_locked: false,
            national_id_hash: Buffer.from('hash-old'),
        };
        manager.findOne.mockResolvedValue(existingSelf);

        await useCase.execute({
            userId: 'user-1',
            phone: '01012345678',
            nationalId: '29901011234567',
        });

        expect(manager.create).not.toHaveBeenCalled();
        expect(manager.save).toHaveBeenCalledWith(
            SavedPassenger,
            expect.objectContaining({
                id: 'self-1',
                first_name: 'OldFirst',
                last_name: 'OldLast',
            }),
        );
        expect(outboxService.emit).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND when user does not exist', async () => {
        userRepo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.NOT_FOUND);
        }
    });

    it('should throw AUTH_PHONE_TAKEN when phone belongs to another user', async () => {
        usersService.findByPhone.mockResolvedValue({ id: 'other-user' } as User);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(errorObj.message).toContain(ErrorCode.AUTH_PHONE_TAKEN);
        }
    });

    it('should throw AUTH_NATIONAL_ID_TAKEN when National ID belongs to another user', async () => {
        usersService.findByNationalId.mockResolvedValue({ id: 'other-user' } as User);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(errorObj.message).toContain(ErrorCode.AUTH_NATIONAL_ID_TAKEN);
        }
    });

    it('should throw NATIONAL_ID_IMMUTABLE when self passenger is locked and National ID changes', async () => {
        manager.findOne.mockResolvedValue({
            id: 'self-1',
            is_self: true,
            is_locked: true,
            national_id_hash: Buffer.from('different-hash'),
        });

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(errorObj.message).toContain(ErrorCode.NATIONAL_ID_IMMUTABLE);
        }
    });

    it('should delegate database 23505 unique constraint errors to ProfileMapper', async () => {
        const pgError = new QueryFailedError('UPDATE', [], new Error('duplicate'));
        (pgError as any).code = '23505';
        (pgError as any).detail = 'Key (phone)=(01012345678) already exists.';
        manager.save.mockRejectedValueOnce(pgError);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(err.getError().message).toContain(ErrorCode.AUTH_PHONE_TAKEN);
        }
    });
});