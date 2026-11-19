import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { TrainType } from '../entities/train.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { SearchTripsInput } from '../use-cases/search-trips.use-case';
import { ValidatedFilterParams } from '../helpers/search-filter-sort.helper';

@Injectable()
export class SearchTripsValidator {
    readonly MAX_ADVANCE_DAYS = 29;
    private readonly UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    private readonly DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
    private readonly TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
    private readonly VALID_SORT = new Set(['departure_asc', 'duration_asc', 'price_asc']);
    private readonly VALID_TRAIN_TYPES = new Set<string>(Object.values(TrainType));

    isValidUuid(value?: string): boolean {
        return Boolean(value && this.UUID_REGEX.test(value));
    }

    validateUuid(value: string | undefined, field: string, message?: string): void {
        if (!this.isValidUuid(value)) {
            this.throwError(field, FieldErrorCode.FIELD_INVALID_FORMAT, message || `Invalid ${field} format`);
        }
    }

    validateLanguage(lang?: string): 'ar' | 'en' {
        const normalized = (lang || 'ar').toLowerCase();
        if (normalized !== 'ar' && normalized !== 'en') {
            this.throwError('language', FieldErrorCode.FIELD_INVALID_CHOICE, 'Supported languages are ar and en');
        }
        return normalized;
    }

    validateSearchInput(input: SearchTripsInput, passengers: number, sortBy: string): void {
        this.validateUuid(input.origin_station_id, 'originStationId', 'Invalid originStationId: please select a valid origin station.');
        this.validateUuid(input.destination_station_id, 'destinationStationId', 'Invalid destinationStationId: please select a valid destination station.');

        if (input.origin_station_id === input.destination_station_id) {
            this.throwError('destinationStationId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Destination station must be different from origin station.');
        }
        if (!input.date || !this.DATE_REGEX.test(input.date)) {
            this.throwError('date', FieldErrorCode.FIELD_INVALID_FORMAT, 'Invalid date format: please choose a valid date in YYYY-MM-DD format.');
        }

        const { cairoDateStr } = CairoTimeHelper.getNowInfo();
        const maxDateStr = CairoTimeHelper.addDays(cairoDateStr, this.MAX_ADVANCE_DAYS);

        if (input.date < cairoDateStr) {
            this.throwError('date', FieldErrorCode.FIELD_OUT_OF_RANGE, 'Travel date cannot be in the past. Please choose today or a future date.');
        }
        if (input.date > maxDateStr) {
            this.throwError('date', FieldErrorCode.FIELD_OUT_OF_RANGE, `Booking window is limited to today + ${this.MAX_ADVANCE_DAYS} days (up to ${maxDateStr}). Please choose an earlier date.`);
        }
        if (passengers < 1 || passengers > 4) {
            this.throwError('passengers', FieldErrorCode.FIELD_OUT_OF_RANGE, 'Passengers count must be between 1 and 4.');
        }
        if (!this.VALID_SORT.has(sortBy)) {
            this.throwError('sortBy', FieldErrorCode.FIELD_INVALID_CHOICE, 'Invalid sortBy value: choose departure_asc, price_asc, or duration_asc.');
        }
    }

    validateReturnDateIfPresent(returnDate: string | undefined, depDate: string, maxDateStr: string, lang: 'ar' | 'en'): void {
        if (!returnDate?.trim()) return;
        const ret = returnDate.trim();
        if (!this.DATE_REGEX.test(ret)) {
            this.throwError('returnDate', FieldErrorCode.FIELD_INVALID_FORMAT, lang === 'ar' ? 'صيغة تاريخ العودة يجب أن تكون YYYY-MM-DD' : 'Return date must be in YYYY-MM-DD format');
        }
        if (ret < depDate || ret > maxDateStr) {
            this.throwError('returnDate', FieldErrorCode.FIELD_OUT_OF_RANGE, lang === 'ar' ? `تاريخ العودة يجب أن يكون بين ${depDate} و ${maxDateStr}` : `Return date must be between ${depDate} and ${maxDateStr}`);
        }
    }

    validateRequiredReturnDate(returnDate: string | undefined, minDate: string, maxDateStr: string, lang: 'ar' | 'en'): void {
        if (!returnDate?.trim()) {
            this.throwError('returnDate', FieldErrorCode.FIELD_REQUIRED, lang === 'ar' ? 'تاريخ العودة مطلوب' : 'Return date is required');
        }
        this.validateReturnDateIfPresent(returnDate, minDate, maxDateStr, lang);
    }

    validateFilterAndSortParams(params: {
        trainTypes?: string[];
        departureTimeFrom?: string;
        departureTimeTo?: string;
        maxPricePiasters?: number;
        sortBy?: string;
        language: 'ar' | 'en';
    }): ValidatedFilterParams {
        const normalizedTrainTypes = new Set<string>();
        for (const raw of params.trainTypes || []) {
            const upper = raw.trim().toUpperCase();
            if (!upper) continue;
            if (!this.VALID_TRAIN_TYPES.has(upper)) {
                this.throwError('trainType', FieldErrorCode.FIELD_INVALID_CHOICE, params.language === 'ar' ? `نوع القطار غير صالح: ${raw}` : `Unknown train type: ${raw}`);
            }
            normalizedTrainTypes.add(upper);
        }

        const fromMinutes = this.parseTimeWindow(params.departureTimeFrom, 'departureTimeFrom', 'البداية', params.language);
        const toMinutes = this.parseTimeWindow(params.departureTimeTo, 'departureTimeTo', 'النهاية', params.language);

        if (fromMinutes !== null && toMinutes !== null && fromMinutes >= toMinutes) {
            this.throwError('departureTimeFrom', 'INVALID_TIME_WINDOW', params.language === 'ar' ? 'وقت بداية المغادرة يجب أن يكون قبل وقت النهاية' : 'Departure window start time must be before end time');
        }

        let maxPricePiasters: number | null = null;
        if (params.maxPricePiasters !== undefined && params.maxPricePiasters !== null && params.maxPricePiasters !== 0) {
            if (params.maxPricePiasters < 0) {
                this.throwError('maxPricePiasters', 'FIELD_MIN_VALUE', params.language === 'ar' ? 'الحد الأقصى للسعر يجب أن يكون رقماً موجباً بالقروش' : 'Maximum fare must be a positive integer in piasters');
            }
            maxPricePiasters = params.maxPricePiasters;
        }

        const sortBy = (params.sortBy || 'departure_asc').trim().toLowerCase();
        if (!this.VALID_SORT.has(sortBy)) {
            this.throwError('sortBy', FieldErrorCode.FIELD_INVALID_CHOICE, params.language === 'ar' ? 'خيار الترتيب غير صالح (المتاح: departure_asc, duration_asc, price_asc)' : 'Invalid sort option (allowed: departure_asc, duration_asc, price_asc)');
        }

        return { normalizedTrainTypes, fromMinutes, toMinutes, maxPricePiasters, sortBy: sortBy as ValidatedFilterParams['sortBy'] };
    }

    private parseTimeWindow(val: string | undefined, field: string, labelAr: string, lang: 'ar' | 'en'): number | null {
        if (!val?.trim()) return null;
        const trimmed = val.trim();
        if (!this.TIME_REGEX.test(trimmed)) {
            this.throwError(field, 'FIELD_INVALID_TIME', lang === 'ar' ? `صيغة وقت ${labelAr} يجب أن تكون HH:mm` : `${field} must be in HH:mm format`);
        }
        const [h, m] = trimmed.split(':').map(Number);
        return h * 60 + m;
    }

    throwError(field: string, code: string, message: string): never {
        throw new RpcException({
            code: GrpcStatus.INVALID_ARGUMENT,
            message: JSON.stringify({ errorCode: ErrorCode.VALIDATION_FAILED, message, details: [{ field, code, message }] }),
        });
    }

    throwRpcError(grpcCode: GrpcStatus, errorCode: string, message: string): never {
        throw new RpcException({ code: grpcCode, message: JSON.stringify({ errorCode, message }) });
    }
}