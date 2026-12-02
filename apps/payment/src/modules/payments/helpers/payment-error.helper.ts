import { RpcException } from '@nestjs/microservices';
import { ErrorCode, FieldErrorCode } from '@app/common';

export interface ValidationFieldDetail {
    field: string;
    code: FieldErrorCode;
    message: string;
}

export function throwRpcError(
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown> | ValidationFieldDetail[],
): never {
    throw new RpcException(
        JSON.stringify({
            code,
            message,
            ...(details !== undefined ? { details } : {}),
        }),
    );
}