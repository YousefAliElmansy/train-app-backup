import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { of, throwError } from 'rxjs';
import { ErrorCode } from '@app/common';
import { CreateDraftBookingLegInput } from '../use-cases/create-draft-booking.use-case';
import { TripSnapshotHelper } from './trip-snapshot.helper';

describe('TripSnapshotHelper', () => {
    let helper: TripSnapshotHelper;
    let catalogServiceMock: { GetTripDetails: jest.Mock };
    let catalogClientMock: { getService: jest.Mock };

    const sampleLeg: CreateDraftBookingLegInput = {
        trip_id: 'trip-905',
        origin_station_id: 'stn-cai',
        destination_station_id: 'stn-sdg',
        class_code: 'SECOND_AC',
    } as CreateDraftBookingLegInput;

    const buildTripDetails = (overrides: Record<string, any> = {}) => ({
        trip_id: 'trip-905',
        train_number: '905',
        train_type: 'TALGO',
        service_date: '2026-12-15',
        status: 'scheduled',
        stops: [
            { station_id: 'stn-cai', station_name: 'محطة رمسيس', departure_time: '08:00' },
            { station_id: 'stn-sdg', station_name: 'محطة سيدي جابر', arrival_time: '10:35' },
        ],
        coaches: [
            { class_code: 'SECOND_AC', class_name: 'ثانية مكيفة', price_piasters: 12000 },
        ],
        ...overrides,
    });

    beforeEach(() => {
        catalogServiceMock = {
            GetTripDetails: jest.fn().mockReturnValue(of(buildTripDetails())),
        };

        catalogClientMock = {
            getService: jest.fn().mockReturnValue(catalogServiceMock),
        };

        helper = new TripSnapshotHelper(catalogClientMock as unknown as ClientGrpc);
        helper.onModuleInit();
    });

    describe('onModuleInit', () => {
        it('should resolve CatalogService from catalogClient', () => {
            expect(catalogClientMock.getService).toHaveBeenCalledWith('CatalogService');
        });
    });

    describe('fetchSnapshots', () => {
        it('should fetch and map trip snapshots for valid legs', async () => {
            const result = await helper.fetchSnapshots([sampleLeg], 'ar', 'corr-123');

            expect(catalogServiceMock.GetTripDetails).toHaveBeenCalledWith({
                trip_id: 'trip-905',
                origin_station_id: 'stn-cai',
                destination_station_id: 'stn-sdg',
                language: 'ar',
                correlation_id: 'corr-123',
            });

            expect(result).toEqual([
                {
                    tripId: 'trip-905',
                    trainNumber: '905',
                    trainType: 'TALGO',
                    originStationId: 'stn-cai',
                    originStationName: 'محطة رمسيس',
                    destinationStationId: 'stn-sdg',
                    destinationStationName: 'محطة سيدي جابر',
                    departureDate: '2026-12-15',
                    departureTime: '08:00',
                    arrivalTime: '10:35',
                    classCode: 'SECOND_AC',
                    className: 'ثانية مكيفة',
                    unitPricePiasters: 12000,
                },
            ]);
        });

        it('should default correlation_id to empty string and optional departure/arrival times to empty string', async () => {
            catalogServiceMock.GetTripDetails.mockReturnValueOnce(
                of(
                    buildTripDetails({
                        stops: [
                            { station_id: 'stn-cai', station_name: 'محطة رمسيس' },
                            { station_id: 'stn-sdg', station_name: 'محطة سيدي جابر' },
                        ],
                    }),
                ),
            );

            const result = await helper.fetchSnapshots([sampleLeg], 'en');

            expect(catalogServiceMock.GetTripDetails).toHaveBeenCalledWith(
                expect.objectContaining({
                    language: 'en',
                    correlation_id: '',
                }),
            );
            expect(result[0].departureTime).toBe('');
            expect(result[0].arrivalTime).toBe('');
        });

        it('should throw RpcException with TRIP_CANCELLED when trip status is cancelled or closed', async () => {
            for (const status of ['cancelled', 'closed']) {
                catalogServiceMock.GetTripDetails.mockReturnValueOnce(of(buildTripDetails({ status })));

                let caught: unknown;
                try {
                    await helper.fetchSnapshots([sampleLeg], 'ar');
                } catch (err) {
                    caught = err;
                }

                expect(caught).toBeInstanceOf(RpcException);
                const rpcErr = caught as RpcException;
                expect(rpcErr.getError()).toEqual({
                    code: GrpcStatus.FAILED_PRECONDITION,
                    message: JSON.stringify({
                        code: ErrorCode.TRIP_CANCELLED,
                        message: 'Trip is cancelled.',
                    }),
                });
            }
        });

        it('should throw RpcException with VALIDATION_FAILED when origin stop, destination stop, or valid coach price is missing', async () => {
            const invalidCases = [
                buildTripDetails({ stops: [] }),
                buildTripDetails({
                    stops: [{ station_id: 'stn-cai', station_name: 'محطة رمسيس' }],
                }),
                buildTripDetails({ coaches: [] }),
                buildTripDetails({
                    coaches: [{ class_code: 'SECOND_AC', class_name: 'ثانية مكيفة', price_piasters: 0 }],
                }),
            ];

            for (const details of invalidCases) {
                catalogServiceMock.GetTripDetails.mockReturnValueOnce(of(details));

                let caught: unknown;
                try {
                    await helper.fetchSnapshots([sampleLeg], 'ar');
                } catch (err) {
                    caught = err;
                }

                expect(caught).toBeInstanceOf(RpcException);
                const rpcErr = caught as RpcException;
                expect(rpcErr.getError()).toEqual({
                    code: GrpcStatus.INVALID_ARGUMENT,
                    message: JSON.stringify({
                        code: ErrorCode.VALIDATION_FAILED,
                        message: 'Invalid station segment or coach class (SECOND_AC) for trip trip-905.',
                    }),
                });
            }
        });

        it('should propagate GetTripDetails observable errors', async () => {
            catalogServiceMock.GetTripDetails.mockReturnValueOnce(
                throwError(() => new Error('Catalog gRPC unavailable')),
            );

            await expect(helper.fetchSnapshots([sampleLeg], 'ar')).rejects.toThrow(
                'Catalog gRPC unavailable',
            );
        });
    });
});