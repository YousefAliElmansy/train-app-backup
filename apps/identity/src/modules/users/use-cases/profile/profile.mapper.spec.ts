import { QueryFailedError } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { ProfileMapper } from './profile.mapper';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { User } from '../../entities/user.entity';
import { UserStatus, UserRole } from '../../../../enums/identity.enum';

describe('ProfileMapper', () => {
    let mapper: ProfileMapper;
    let usersService: jest.Mocked<UsersService>;
    let validator: EgyptianIdentityValidator;

    beforeEach(() => {
        usersService = {
            decryptNationalId: jest.fn(),
        } as any;
        validator = new EgyptianIdentityValidator();
        mapper = new ProfileMapper(usersService, validator);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('toDto', () => {
        const baseUser = {
            id: 'user-1',
            email: 'yousef@example.com',
            first_name: 'Yousef',
            last_name: 'Elmansy',
            phone: '01012345678',
            national_id_enc: Buffer.from('enc-nid'),
            national_id_hash: Buffer.from('hash-nid'),
            status: UserStatus.ACTIVE,
            role: UserRole.TRAVELLER,
        } as User;

        it('should map completed active user as bookable with masked National ID', () => {
            usersService.decryptNationalId.mockReturnValue('29901011234567');

            const dto = mapper.toDto(baseUser);

            expect(dto).toEqual({
                id: 'user-1',
                email: 'yousef@example.com',
                firstName: 'Yousef',
                lastName: 'Elmansy',
                phone: '01012345678',
                maskedNationalId: '29**********67',
                isProfileCompleted: true,
                isBookable: true,
                status: UserStatus.ACTIVE,
                role: UserRole.TRAVELLER,
            });
        });

        it('should mark suspended user as isBookable = false even when profile is completed', () => {
            usersService.decryptNationalId.mockReturnValue('29901011234567');

            const dto = mapper.toDto({
                ...baseUser,
                status: UserStatus.SUSPENDED,
            } as User);

            expect(dto.isProfileCompleted).toBe(true);
            expect(dto.isBookable).toBe(false);
        });

        it('should return empty phone and maskedNationalId when user has not completed profile', () => {
            const dto = mapper.toDto({
                ...baseUser,
                phone: null,
                national_id_enc: null,
                national_id_hash: null,
            } as unknown as User);

            expect(dto.phone).toBe('');
            expect(dto.maskedNationalId).toBe('');
            expect(dto.isProfileCompleted).toBe(false);
            expect(dto.isBookable).toBe(false);
            expect(usersService.decryptNationalId).not.toHaveBeenCalled();
        });

        it('should fallback to 14 asterisks when National ID decryption fails', () => {
            usersService.decryptNationalId.mockImplementation(() => {
                throw new Error('Cipher error');
            });

            const dto = mapper.toDto(baseUser);

            expect(dto.maskedNationalId).toBe('**************');
        });
    });

    describe('handleUniqueConstraintError', () => {
        it('should throw AUTH_PHONE_TAKEN when PostgreSQL 23505 detail mentions phone', () => {
            const pgError = new QueryFailedError('UPDATE', [], new Error('duplicate'));
            (pgError as any).code = '23505';
            (pgError as any).detail = 'Key (phone)=(01012345678) already exists.';

            try {
                mapper.handleUniqueConstraintError(pgError);
                fail('Expected RpcException');
            } catch (err: any) {
                expect(err).toBeInstanceOf(RpcException);
                const errorObj = err.getError();
                expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
                expect(errorObj.message).toContain(ErrorCode.AUTH_PHONE_TAKEN);
            }
        });

        it('should throw AUTH_NATIONAL_ID_TAKEN when PostgreSQL 23505 detail does not mention phone', () => {
            const pgError = new QueryFailedError('UPDATE', [], new Error('duplicate'));
            (pgError as any).code = '23505';
            (pgError as any).detail = 'Key (national_id_hash)=(...) already exists.';

            try {
                mapper.handleUniqueConstraintError(pgError);
                fail('Expected RpcException');
            } catch (err: any) {
                expect(err).toBeInstanceOf(RpcException);
                const errorObj = err.getError();
                expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
                expect(errorObj.message).toContain(ErrorCode.AUTH_NATIONAL_ID_TAKEN);
            }
        });

        it('should rethrow non-23505 errors unchanged', () => {
            const err = new Error('DB timeout');
            expect(() => mapper.handleUniqueConstraintError(err)).toThrow('DB timeout');
        });
    });
});