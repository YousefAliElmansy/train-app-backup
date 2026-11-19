import { DataSource, QueryFailedError } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { AddSavedPassengerUseCase } from './add-saved-passenger.use-case';
import { SavedPassengerMapper } from './saved-passenger.mapper';
import { MAX_EXTRA_PASSENGERS } from './list-saved-passengers.use-case';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { SavedPassenger } from '../../entities/saved-passenger.entity';

describe('AddSavedPassengerUseCase', () => {
    let useCase: AddSavedPassengerUseCase;
    let dataSource: { transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let validator: EgyptianIdentityValidator;
    let mapper: SavedPassengerMapper;
    let manager: {
        createQueryBuilder: jest.Mock;
        find: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let qb: any;

    const VALID_INPUT = {
        userId: 'user-1',
        firstName: 'Ahmed',
        lastName: 'Ali',
        nationalId: '29901011234567',
    };

    beforeEach(() => {
        qb = {
            setLock: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue({ id: 'user-1' }),
        };

        manager = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockImplementation((_, dto) => ({ id: 'new-pass-1', ...dto })),
            save: jest.fn().mockImplementation((_, entity) => Promise.resolve(entity)),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            hashNationalId: jest.fn().mockReturnValue(Buffer.from('hash-new')),
            encryptNationalId: jest.fn().mockReturnValue(Buffer.from('enc-new')),
            decryptNationalId: jest.fn().mockReturnValue('29901011234567'),
        } as any;

        validator = new EgyptianIdentityValidator();
        jest.spyOn(validator, 'validateName').mockImplementation((v) => v.trim());
        jest.spyOn(validator, 'normalizeAndValidateNationalId').mockImplementation((v) => v.trim());

        mapper = new SavedPassengerMapper(usersService, validator);
        useCase = new AddSavedPassengerUseCase(
            dataSource as unknown as DataSource,
            usersService,
            validator,
            mapper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    it('should create and save a new extra passenger inside a pessimistic_write transaction', async () => {
        const result = await useCase.execute(VALID_INPUT);

        expect(qb.setLock).toHaveBeenCalledWith('pessimistic_write');
        expect(manager.create).toHaveBeenCalledWith(SavedPassenger, {
            user_id: 'user-1',
            first_name: 'Ahmed',
            last_name: 'Ali',
            national_id_enc: Buffer.from('enc-new'),
            national_id_hash: Buffer.from('hash-new'),
            is_self: false,
            is_locked: false,
        });
        expect(result).toEqual({
            id: 'new-pass-1',
            firstName: 'Ahmed',
            lastName: 'Ali',
            maskedNationalId: '29**********67',
            isSelf: false,
            isLocked: false,
        });
    });

    it('should throw NOT_FOUND when user does not exist', async () => {
        qb.getOne.mockResolvedValue(null);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.NOT_FOUND);
        }
    });

    it('should throw FAILED_PRECONDITION when user already has 10 extra passengers (excluding is_self)', async () => {
        const existing = [
            { id: 'self', is_self: true, national_id_hash: Buffer.from('self-hash') },
            ...Array.from({ length: MAX_EXTRA_PASSENGERS }, (_, i) => ({
                id: `p-${i}`,
                is_self: false,
                national_id_hash: Buffer.from(`hash-${i}`),
            })),
        ];
        manager.find.mockResolvedValue(existing);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(errorObj.message).toContain(ErrorCode.SAVED_PASSENGERS_LIMIT_REACHED);
        }
    });

    it('should throw ALREADY_EXISTS when National ID hash matches an existing saved passenger', async () => {
        manager.find.mockResolvedValue([
            { id: 'p-1', is_self: false, national_id_hash: Buffer.from('hash-new') },
        ]);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(errorObj.message).toContain(ErrorCode.PASSENGER_NATIONAL_ID_DUPLICATE);
        }
    });

    it('should map database unique constraint error (23505) to ALREADY_EXISTS', async () => {
        const pgError = new QueryFailedError('INSERT', [], new Error('duplicate'));
        (pgError as any).code = '23505';
        manager.save.mockRejectedValue(pgError);

        try {
            await useCase.execute(VALID_INPUT);
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.ALREADY_EXISTS);
        }
    });
});