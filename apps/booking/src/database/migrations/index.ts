import { CreateBookingTables1732400000001 } from './1732400000001-CreateBookingTables';
import { SagaStateMachine1732500000002 } from './1732500000002-SagaStateMachine';
import { CreateTicketsTable1764400000000 } from './1732600000003-CreateTicketsTable';
import { AddTicketCancellationAndRefundFields1764500000004 } from './1764500000004-AddTicketCancellationAndRefundFields';

export const migrations = [
    CreateBookingTables1732400000001,
    SagaStateMachine1732500000002,
    CreateTicketsTable1764400000000,
    AddTicketCancellationAndRefundFields1764500000004
];