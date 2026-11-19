import { DataSource } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { DeleteSavedPassengerUseCase } from './delete-saved-passenger.use-case';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { SavedPassenger } from '../../entities/saved-passenger.entity';

describe('DeleteSavedPassengerUseCase', () => {
    let useCase: DeleteSavedPassengerUseCase;
    let repo: { findOne: jest.Mock; delete: jest.Mock };
    let dataSource: { getRepository: jest.Mock };
    let validator: EgyptianIdentityValidator;

    beforeEach(() => {
        repo = {
            findOne: jest.fn(),
            delete: jest.fn().mockResolvedValue(undefined),
        };
        dataSource = {
            getRepository: jest.fn().mockReturnValue(repo),
        };
        validator = new EgyptianIdentityValidator();

        useCase = new DeleteSavedPassengerUseCase(dataSource as unknown as DataSource, validator);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should delete an extra saved passenger and return { success: true }', async () => {
        repo.findOne.mockResolvedValue({
            id: 'pass-2',
            user_id: 'user-1',
            is_self: false,
        });

        const result = await useCase.execute('user-1', 'pass-2');

        expect(repo.findOne).toHaveBeenCalledWith({
            where: { id: 'pass-2', user_id: 'user-1' },
        });
        expect(repo.delete).toHaveBeenCalledWith({ id: 'pass-2' });
        expect(result).toEqual({ success: true });
    });

    it('should throw NOT_FOUND when passenger does not exist', async () => {
        repo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute('user-1', 'missing-id');
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            expect(err.getError().code).toBe(GrpcStatus.NOT_FOUND);
        }
        expect(repo.delete).not.toHaveBeenCalled();
    });

    it('should throw SELF_PASSENGER_CANNOT_BE_DELETED when attempting to delete is_self profile', async () => {
        repo.findOne.mockResolvedValue({
            id: 'pass-self',
            user_id: 'user-1',
            is_self: true,
        });

        try {
            await useCase.execute('user-1', 'pass-self');
            fail('Expected RpcException');
        } catch (err: any) {
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(errorObj.message).toContain(ErrorCode.SELF_PASSENGER_CANNOT_BE_DELETED);
        }
        expect(repo.delete).not.toHaveBeenCalled();
    });
});