import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { SearchTripsValidator } from './search-trips.validator';
import { TrainType } from '../entities/train.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

describe('SearchTripsValidator', () => {
    let validator: SearchTripsValidator;

    const CAI_ID = '11111111-1111-4111-8111-111111111111';
    const ASW_ID = '22222222-2222-4222-8222-222222222222';

    beforeEach(() => {
        validator = new SearchTripsValidator();
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-20',
            cairoMinutesNow: 600,
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const expectValidationError = (fn: () => unknown, expectedField: string, expectedCode: string) => {
        try {
            fn();
            fail(`Expected RpcException for ${expectedField} (${expectedCode})`);
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.INVALID_ARGUMENT);
            const parsed = JSON.parse(errorObj.message);
            expect(parsed.errorCode).toBe(ErrorCode.VALIDATION_FAILED);
            expect(parsed.details[0].field).toBe(expectedField);
            expect(parsed.details[0].code).toBe(expectedCode);
        }
    };

    describe('isValidUuid & validateUuid', () => {
        it('should validate v1-v5 UUIDs and reject malformed strings', () => {
            expect(validator.isValidUuid(CAI_ID)).toBe(true);
            expect(validator.isValidUuid(undefined)).toBe(false);
            expect(validator.isValidUuid('')).toBe(false);
            expect(validator.isValidUuid('not-a-uuid')).toBe(false);
            expect(validator.isValidUuid('11111111-1111-9111-8111-111111111111')).toBe(false); // version 9 invalid

            expect(() => validator.validateUuid(CAI_ID, 'tripId')).not.toThrow();
            expectValidationError(
                () => validator.validateUuid('bad-id', 'tripId'),
                'tripId',
                FieldErrorCode.FIELD_INVALID_FORMAT,
            );
        });
    });

    describe('validateLanguage', () => {
        it('should normalize ar/en, default to ar when omitted, and reject unsupported languages', () => {
            expect(validator.validateLanguage(undefined)).toBe('ar');
            expect(validator.validateLanguage('AR')).toBe('ar');
            expect(validator.validateLanguage('En')).toBe('en');

            expectValidationError(
                () => validator.validateLanguage('fr'),
                'language',
                FieldErrorCode.FIELD_INVALID_CHOICE,
            );
        });
    });

    describe('validateSearchInput', () => {
        const validInput = {
            origin_station_id: CAI_ID,
            destination_station_id: ASW_ID,
            date: '2026-11-25',
        };

        it('should pass for valid search parameters within 29-day advance window', () => {
            expect(() => validator.validateSearchInput(validInput, 2, 'departure_asc')).not.toThrow();
            // Boundary: today + 29 days ('2026-12-19')
            expect(() =>
                validator.validateSearchInput({ ...validInput, date: '2026-12-19' }, 4, 'price_asc'),
            ).not.toThrow();
        });

        it('should throw when origin or destination UUID is invalid or identical', () => {
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, origin_station_id: 'bad' }, 1, 'departure_asc'),
                'originStationId',
                FieldErrorCode.FIELD_INVALID_FORMAT,
            );
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, destination_station_id: 'bad' }, 1, 'departure_asc'),
                'destinationStationId',
                FieldErrorCode.FIELD_INVALID_FORMAT,
            );
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, destination_station_id: CAI_ID }, 1, 'departure_asc'),
                'destinationStationId',
                FieldErrorCode.FIELD_NOT_ALLOWED,
            );
        });

        it('should throw when date format is invalid, in the past, or beyond MAX_ADVANCE_DAYS (29)', () => {
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, date: '20-11-2026' }, 1, 'departure_asc'),
                'date',
                FieldErrorCode.FIELD_INVALID_FORMAT,
            );
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, date: '2026-11-19' }, 1, 'departure_asc'),
                'date',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
            expectValidationError(
                () => validator.validateSearchInput({ ...validInput, date: '2026-12-20' }, 1, 'departure_asc'),
                'date',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
        });

        it('should throw when passengers count is outside 1..4 or sortBy is invalid', () => {
            expectValidationError(
                () => validator.validateSearchInput(validInput, 0, 'departure_asc'),
                'passengers',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
            expectValidationError(
                () => validator.validateSearchInput(validInput, 5, 'departure_asc'),
                'passengers',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
            expectValidationError(
                () => validator.validateSearchInput(validInput, 1, 'invalid_sort'),
                'sortBy',
                FieldErrorCode.FIELD_INVALID_CHOICE,
            );
        });
    });

    describe('validateReturnDateIfPresent & validateRequiredReturnDate', () => {
        it('should allow empty returnDate in optional mode and valid range in both modes', () => {
            expect(() => validator.validateReturnDateIfPresent(undefined, '2026-11-22', '2026-12-19', 'ar')).not.toThrow();
            expect(() => validator.validateReturnDateIfPresent('  ', '2026-11-22', '2026-12-19', 'en')).not.toThrow();
            expect(() => validator.validateRequiredReturnDate('2026-11-22', '2026-11-22', '2026-12-19', 'en')).not.toThrow();
        });

        it('should throw FIELD_REQUIRED when required returnDate is missing', () => {
            expectValidationError(
                () => validator.validateRequiredReturnDate('', '2026-11-22', '2026-12-19', 'ar'),
                'returnDate',
                FieldErrorCode.FIELD_REQUIRED,
            );
        });

        it('should throw when returnDate format is invalid, before departure date, or after maxDateStr', () => {
            expectValidationError(
                () => validator.validateReturnDateIfPresent('2026/11/25', '2026-11-22', '2026-12-19', 'en'),
                'returnDate',
                FieldErrorCode.FIELD_INVALID_FORMAT,
            );
            expectValidationError(
                () => validator.validateReturnDateIfPresent('2026-11-21', '2026-11-22', '2026-12-19', 'ar'),
                'returnDate',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
            expectValidationError(
                () => validator.validateReturnDateIfPresent('2026-12-20', '2026-11-22', '2026-12-19', 'en'),
                'returnDate',
                FieldErrorCode.FIELD_OUT_OF_RANGE,
            );
        });
    });

    describe('validateFilterAndSortParams', () => {
        const validTrainType = Object.values(TrainType)[0];

        it('should normalize train types, parse time windows, handle 0/positive maxPricePiasters, and default sortBy', () => {
            const res = validator.validateFilterAndSortParams({
                trainTypes: [`  ${validTrainType.toLowerCase()}  `, ''],
                departureTimeFrom: '08:00',
                departureTimeTo: '20:30',
                maxPricePiasters: 35000,
                language: 'en',
            });

            expect(res).toEqual({
                normalizedTrainTypes: new Set([validTrainType]),
                fromMinutes: 480,
                toMinutes: 1230,
                maxPricePiasters: 35000,
                sortBy: 'departure_asc',
            });

            // maxPricePiasters: 0 (proto default) should be treated as null (unfiltered)
            const zeroPriceRes = validator.validateFilterAndSortParams({
                maxPricePiasters: 0,
                sortBy: 'DURATION_ASC',
                language: 'ar',
            });
            expect(zeroPriceRes.maxPricePiasters).toBeNull();
            expect(zeroPriceRes.sortBy).toBe('duration_asc');
        });

        it('should reject unknown train types', () => {
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        trainTypes: ['HYPERLOOP'],
                        language: 'en',
                    }),
                'trainType',
                FieldErrorCode.FIELD_INVALID_CHOICE,
            );
        });

        it('should reject invalid time formats or inverted time window (from >= to)', () => {
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        departureTimeFrom: '25:00',
                        language: 'ar',
                    }),
                'departureTimeFrom',
                'FIELD_INVALID_TIME',
            );
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        departureTimeTo: '8:00', // missing leading zero
                        language: 'en',
                    }),
                'departureTimeTo',
                'FIELD_INVALID_TIME',
            );
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        departureTimeFrom: '14:00',
                        departureTimeTo: '14:00',
                        language: 'en',
                    }),
                'departureTimeFrom',
                'INVALID_TIME_WINDOW',
            );
        });

        it('should reject negative maxPricePiasters and invalid sortBy option', () => {
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        maxPricePiasters: -50,
                        language: 'en',
                    }),
                'maxPricePiasters',
                'FIELD_MIN_VALUE',
            );
            expectValidationError(
                () =>
                    validator.validateFilterAndSortParams({
                        sortBy: 'fastest_first',
                        language: 'ar',
                    }),
                'sortBy',
                FieldErrorCode.FIELD_INVALID_CHOICE,
            );
        });
    });

    describe('throwRpcError', () => {
        it('should throw RpcException with provided gRPC status code and serialized error payload', () => {
            try {
                validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.TRIP_NOT_FOUND, 'Trip missing');
                fail('Expected RpcException');
            } catch (err: any) {
                expect(err).toBeInstanceOf(RpcException);
                const errorObj = err.getError();
                expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
                expect(JSON.parse(errorObj.message)).toEqual({
                    errorCode: ErrorCode.TRIP_NOT_FOUND,
                    message: 'Trip missing',
                });
            }
        });
    });
});