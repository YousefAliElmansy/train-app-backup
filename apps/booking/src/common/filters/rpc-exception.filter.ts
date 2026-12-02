import { ArgumentsHost, Catch, RpcExceptionFilter } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { Observable, throwError } from 'rxjs';

@Catch()
export class GlobalRpcExceptionFilter implements RpcExceptionFilter<any> {
    catch(exception: any, _host: ArgumentsHost): Observable<any> {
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