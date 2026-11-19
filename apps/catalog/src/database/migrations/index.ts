import { CreateStationsAndGovernorates1731700000000 } from './1731700000000-CreateStationsAndGovernorates';
import { CreateTrainsSchedulesAndTrips1731800000000 } from './1731800000000-CreateTrainsSchedulesAndTrips';
import { CreateCatalogInboxEvents1731900000000 } from './1731900000000-CreateCatalogInboxEvents';
import { CreateCatalogAuditLogs1732000000000 } from './1732000000000-CreateCatalogAuditLogs';


export const migrations = [
    CreateStationsAndGovernorates1731700000000,
    CreateTrainsSchedulesAndTrips1731800000000,
    CreateCatalogInboxEvents1731900000000,
    CreateCatalogAuditLogs1732000000000,
];