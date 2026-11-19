import { QueryFailedError } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SavedPassengerMapper } from './saved-passenger.mapper';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { SavedPassenger } from '../../entities/saved-passenger.entity';

describe('SavedPassengerMapper', () => {
    let mapper: SavedPassengerMapper;
    let usersService: jest.Mocked<UsersService>;
    let validator: EgyptianIdentityValidator;

    beforeEach(() => {
        usersService = {
            decryptNationalId: jest.fn(),
        } as any;
        validator = new EgyptianIdentityValidator();
        mapper = new SavedPassengerMapper(usersService, validator);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('toDto', () => {
        const mockEntity = {
            id: 'pass-1',
            user_id: 'user-1',
            first_name: 'Yousef',
            last_name: 'Elmansy',
            national_id_enc: Buffer.from('encrypted'),
            national_id_hash: Buffer.from('hashed'),
            is_self: true,
            is_locked: false,
        } as SavedPassenger;

        it('should map entity to DTO and mask decrypted 14-digit National ID', () => {
            usersService.decryptNationalId.mockReturnValue('29901011234567');

            const dto = mapper.toDto(mockEntity);

            expect(usersService.decryptNationalId).toHaveBeenCalledWith(mockEntity.national_id_enc);
            expect(dto).toEqual({
                id: 'pass-1',
                firstName: 'Yousef',
                lastName: 'Elmansy',
                maskedNationalId: '29**********67',
                isSelf: true,
                isLocked: false,
            });
        });

        it('should fallback to 14 asterisks when decryption throws an error', () => {
            usersService.decryptNationalId.mockImplementation(() => {
                throw new Error('Decryption failed');
            });

            const dto = mapper.toDto(mockEntity);

            expect(dto.maskedNationalId).toBe('**************');
        });
    });

    describe('handleUniqueConstraintError', () => {
        it('should convert PostgreSQL 23505 QueryFailedError into ALREADY_EXISTS RpcException', () => {
            const pgError = new QueryFailedError('INSERT ...', [], new Error('duplicate key'));
            (pgError as any).code = '23505';

            try {
                mapper.handleUniqueConstraintError(pgError);
                fail('Expected RpcException');
            } catch (err: any) {
                const errorObj = err.getError();
                expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
                expect(errorObj.message).toContain(ErrorCode.PASSENGER_NATIONAL_ID_DUPLICATE);
            }
        });

        it('should rethrow non-23505 errors as-is', () => {
            const genericError = new Error('Connection lost');

            expect(() => mapper.handleUniqueConstraintError(genericError)).toThrow('Connection lost');
        });
    });
});