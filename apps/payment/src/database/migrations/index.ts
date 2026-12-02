import { InitPaymentSchema1710000000010 } from "./1710000000010-InitPaymentSchema";
import { CreatePaymentsTable1710000000011 } from "./1710000000011-CreatePaymentsTable";
import { CreateSavedCardsAndStripeCustomers1710000000120 } from "./171000000012-CreateSavedCardsAndStripeCustomers";
import { CreateRefundsAndAuditLogs1764500000013 } from "./1764500000013-CreateRefundsAndAuditLogs";
import { AddSavedCardColumnsToPayments1765000000140 } from "./176500000014-AddSavedCardColumnsToPayments";




export const migrations = [
    InitPaymentSchema1710000000010,
    CreatePaymentsTable1710000000011,
    CreateSavedCardsAndStripeCustomers1710000000120,
    CreateRefundsAndAuditLogs1764500000013,
    AddSavedCardColumnsToPayments1765000000140
]
