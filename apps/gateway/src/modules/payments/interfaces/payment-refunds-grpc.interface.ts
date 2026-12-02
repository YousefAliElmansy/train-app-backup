import { Observable } from 'rxjs';
import { Metadata } from '@grpc/grpc-js';

export interface PaymentRefundsGrpcService {
    retryFailedRefund(
        data: {
            refund_id: string;
            operator_id?: string;
            idempotency_key?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;
}