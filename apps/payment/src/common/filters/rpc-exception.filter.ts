import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { throwError } from 'rxjs';

@Catch()
export class GlobalRpcExceptionFilter implements ExceptionFilter {
    catch(exception: any, host: ArgumentsHost) {
        if (host.getType() === 'http') {
            const res = host.switchToHttp().getResponse();
            console.error('[PAYMENT HTTP ERROR]', exception?.message, exception?.stack);
            if (exception instanceof HttpException) {
                const status = exception.getStatus();
                return res.status(status).json(exception.getResponse());
            }
            return res.status(500).json({
                statusCode: 500,
                message: exception?.message || 'Internal server error',
            });
        }

        if (exception instanceof RpcException) {
            return throwError(() => exception.getError());
        }

        if (typeof exception?.code === 'number' && exception.code !== GrpcStatus.UNKNOWN) {
            return throwError(() => ({
                code: exception.code,
                message: exception.details || exception.message || 'Upstream gRPC error',
            }));
        }

        return throwError(() => ({
            code: GrpcStatus.INTERNAL,
            message: exception?.message || 'Internal booking service error',
        }));
    }
}