import { RpcException } from '@nestjs/microservices';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { throwRpcError, ValidationFieldDetail } from './payment-error.helper';


describe('throwRpcError', () => {
    it('should throw an RpcException with a stringified JSON payload containing code and message', () => {
        const errorCode = Object.values(ErrorCode)[0];
        const message = 'Seat is no longer available';

        let caught: unknown;
        try {
            throwRpcError(errorCode, message);
        } catch (err) {
            caught = err;
        }

        expect(caught).toBeInstanceOf(RpcException);
        const rpcErr = caught as RpcException;
        const parsed = JSON.parse(rpcErr.getError() as string);

        expect(parsed).toEqual({
            code: errorCode,
            message,
        });
        expect('details' in parsed).toBe(false);
    });

    it('should include record details when provided', () => {
        const errorCode = Object.values(ErrorCode)[0];
        const message = 'Conflict detected';
        const details: Record<string, unknown> = {
            tripId: 'trip-905',
            retryAfterSeconds: 15,
        };

        let caught: unknown;
        try {
            throwRpcError(errorCode, message, details);
        } catch (err) {
            caught = err;
        }

        expect(caught).toBeInstanceOf(RpcException);
        const parsed = JSON.parse((caught as RpcException).getError() as string);

        expect(parsed).toEqual({
            code: errorCode,
            message,
            details,
        });
    });

    it('should include validation field details array when provided', () => {
        const errorCode = Object.values(ErrorCode)[0];
        const fieldCode = Object.values(FieldErrorCode)[0];
        const message = 'Validation failed';
        const details: ValidationFieldDetail[] = [
            {
                field: 'passengerNationalId',
                code: fieldCode,
                message: 'Invalid national ID format',
            },
        ];

        let caught: unknown;
        try {
            throwRpcError(errorCode, message, details);
        } catch (err) {
            caught = err;
        }

        expect(caught).toBeInstanceOf(RpcException);
        const parsed = JSON.parse((caught as RpcException).getError() as string);

        expect(parsed).toEqual({
            code: errorCode,
            message,
            details,
        });
    });
});