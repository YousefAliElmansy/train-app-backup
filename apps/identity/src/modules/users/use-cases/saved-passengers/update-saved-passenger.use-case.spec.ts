import { DataSource } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { UpdateSavedPassengerUseCase } from './update-saved-passenger.use-case';
import { SavedPassengerMapper } from './saved-passenger.mapper';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { User } from '../../entities/user.entity';

describe('UpdateSavedPassengerUseCase', () => {
    let useCase: UpdateSavedPassengerUseCase;
    let dataSource: { transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let validator: EgyptianIdentityValidator;
    let mapper: SavedPassengerMapper;
    let manager: {
        createQueryBuilder: jest.Mock;
        save: jest.Mock;
        update: jest.Mock;
    };
    let qb: any;

    const makePassenger = (overrides = {}) => ({
        id: 'pass-1',
        user_id: 'user-1',
        first_name: 'OldFirst',
        last_name: 'OldLast',
        national_id_hash: Buffer.from('hash-old'),
        national_id_enc: Buffer.from('enc-old'),
        is_self: false,
        is_locked: false,
        ...overrides,
    });

    beforeEach(() => {
        qb = {
            setLock: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getOne: jest.fn(),
        };

        manager = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
            save: jest.fn().mockImplementation((_, entity) => Promise.resolve(entity)),
            update: jest.fn().mockResolvedValue(undefined),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            hashNationalId: jest.fn().mockReturnValue(Buffer.from('hash-new')),
            encryptNationalId: jest.fn().mockReturnValue(Buffer.from('enc-new')),
            decryptNationalId: jest.fn().mockReturnValue('29901011234567'),
            findByNationalId: jest.fn().mockResolvedValue(null),
        } as any;

        validator = new EgyptianIdentityValidator();
        jest.spyOn(validator, 'validateName').mockImplementation((v) => v.trim());
        jest.spyOn(validator, 'normalizeAndValidateNationalId').mockImplementation((v) => v.trim());

        mapper = new SavedPassengerMapper(usersService, validator);
        useCase = new UpdateSavedPassengerUseCase(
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

    it('should throw NOT_FOUND when passenger does not exist or belongs to another user', async () => {
        qb.getOne.mockResolvedValue(null);

        try {
            await useCase.execute({ userId: 'user-1', passengerId: 'missing', firstName: 'New' });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.NOT_FOUND);
        }
    });

    it('should allow updating name of a locked passenger when National ID is unchanged', async () => {
        usersService.hashNationalId.mockReturnValue(Buffer.from('hash-old'));
        qb.getOne.mockResolvedValue(makePassenger({ is_locked: true }));

        const res = await useCase.execute({
            userId: 'user-1',
            passengerId: 'pass-1',
            firstName: 'UpdatedFirst',
            nationalId: '29901011234567',
        });

        expect(res.firstName).toBe('UpdatedFirst');
        expect(manager.update).not.toHaveBeenCalled();
    });

    it('should throw NATIONAL_ID_IMMUTABLE when changing National ID of a locked passenger', async () => {
        qb.getOne.mockResolvedValue(makePassenger({ is_locked: true }));

        try {
            await useCase.execute({
                userId: 'user-1',
                passengerId: 'pass-1',
                nationalId: '30001011234567',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(errorObj.message).toContain(ErrorCode.NATIONAL_ID_IMMUTABLE);
        }
    });

    it('should throw AUTH_NATIONAL_ID_TAKEN when updating is_self passenger with a National ID owned by another user', async () => {
        qb.getOne.mockResolvedValue(makePassenger({ is_self: true }));
        usersService.findByNationalId.mockResolvedValue({ id: 'other-user-99' } as any);

        try {
            await useCase.execute({
                userId: 'user-1',
                passengerId: 'pass-1',
                nationalId: '30001011234567',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(errorObj.message).toContain(ErrorCode.AUTH_NATIONAL_ID_TAKEN);
        }
    });

    it('should sync User table when updating an is_self passenger', async () => {
        qb.getOne.mockResolvedValue(makePassenger({ is_self: true }));

        await useCase.execute({
            userId: 'user-1',
            passengerId: 'pass-1',
            firstName: 'Yousef',
            lastName: 'Elmansy',
            nationalId: '30001011234567',
        });

        expect(manager.update).toHaveBeenCalledWith(
            User,
            { id: 'user-1' },
            {
                first_name: 'Yousef',
                last_name: 'Elmansy',
                national_id_hash: Buffer.from('hash-new'),
                national_id_enc: Buffer.from('enc-new'),
            },
        );
    });
});