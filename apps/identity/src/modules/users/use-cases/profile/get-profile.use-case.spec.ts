import { DataSource } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { GetProfileUseCase } from './get-profile.use-case';
import { ProfileMapper } from './profile.mapper';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { User } from '../../entities/user.entity';

describe('GetProfileUseCase', () => {
    let useCase: GetProfileUseCase;
    let repo: { findOne: jest.Mock };
    let dataSource: { getRepository: jest.Mock };
    let validator: EgyptianIdentityValidator;
    let mapper: { toDto: jest.Mock };

    beforeEach(() => {
        repo = { findOne: jest.fn() };
        dataSource = { getRepository: jest.fn().mockReturnValue(repo) };
        validator = new EgyptianIdentityValidator();
        mapper = { toDto: jest.fn() };

        useCase = new GetProfileUseCase(
            dataSource as unknown as DataSource,
            validator,
            mapper as unknown as ProfileMapper,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should find user by ID and return mapped profile DTO', async () => {
        const mockUser = { id: 'user-1', email: 'test@example.com' } as User;
        const mockDto = { id: 'user-1', email: 'test@example.com', isProfileCompleted: true };
        repo.findOne.mockResolvedValue(mockUser);
        mapper.toDto.mockReturnValue(mockDto);

        const result = await useCase.execute('user-1');

        expect(dataSource.getRepository).toHaveBeenCalledWith(User);
        expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'user-1' } });
        expect(mapper.toDto).toHaveBeenCalledWith(mockUser);
        expect(result).toEqual(mockDto);
    });

    it('should throw NOT_FOUND RpcException when user does not exist', async () => {
        repo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute('missing-user');
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(errorObj.message).toContain(ErrorCode.NOT_FOUND);
        }
        expect(mapper.toDto).not.toHaveBeenCalled();
    });
});