import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';

const EGYPT_GOVERNORATE_CODES = new Set([
    '01', // القاهرة
    '02', // الإسكندرية
    '03', // بورسعيد
    '04', // السويس
    '11', // دمياط
    '12', // الدقهلية
    '13', // الشرقية
    '14', // القليوبية
    '15', // كفر الشيخ
    '16', // الغربية
    '17', // المنوفية
    '18', // البحيرة
    '19', // الإسماعيلية
    '21', // الجيزة
    '22', // بني سويف
    '23', // الفيوم
    '24', // المنيا
    '25', // أسيوط
    '26', // سوهاج
    '27', // قنا
    '28', // أسوان
    '29', // الأقصر
    '31', // البحر الأحمر
    '32', // الوادي الجديد
    '33', // مطروح
    '34', // شمال سيناء
    '35', // جنوب سيناء
    '88', // خارج الجمهورية
]);

@Injectable()
export class EgyptianIdentityValidator {
    normalizeDigits(input: string): string {
        return (input || '')
            .trim()
            .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    }

    validateName(rawName: string, field: string, label: string): string {
        const cleaned = (rawName || '').trim().replace(/\s+/g, ' ');
        if (!cleaned) {
            this.throwValidation(field, FieldErrorCode.FIELD_REQUIRED, `${label} is required.`);
        }
        if (cleaned.length < 2) {
            this.throwValidation(field, FieldErrorCode.FIELD_TOO_SHORT, `${label} must be at least 2 characters.`);
        }
        if (cleaned.length > 60) {
            this.throwValidation(field, FieldErrorCode.FIELD_TOO_LONG, `${label} must not exceed 60 characters.`);
        }
        if (!/^[\p{L}\s'-]+$/u.test(cleaned)) {
            this.throwValidation(
                field,
                FieldErrorCode.FIELD_INVALID_FORMAT,
                `${label} must contain valid letters only.`,
            );
        }
        return cleaned;
    }

    normalizeAndValidatePhone(rawPhone: string): string {
        const normalized = this.normalizeDigits(rawPhone).replace(/[\s()-]/g, '');
        if (!normalized) {
            this.throwValidation('phone', FieldErrorCode.FIELD_REQUIRED, 'Phone number is required.');
        }

        let localPart = normalized;
        if (localPart.startsWith('+20')) {
            localPart = localPart.slice(3);
        } else if (localPart.startsWith('0020')) {
            localPart = localPart.slice(4);
        } else if (localPart.startsWith('20') && localPart.length === 12) {
            localPart = localPart.slice(2);
        } else if (localPart.startsWith('0')) {
            localPart = localPart.slice(1);
        }

        if (!/^1[0125]\d{8}$/.test(localPart)) {
            this.throwValidation(
                'phone',
                'INVALID_EGYPTIAN_PHONE',
                'Invalid Egyptian mobile number. Must be a valid 010, 011, 012, or 015 number.',
            );
        }

        return `+20${localPart}`;
    }

    normalizeAndValidateNationalId(rawNationalId: string): string {
        const nid = this.normalizeDigits(rawNationalId).replace(/\s+/g, '');
        if (!nid) {
            this.throwValidation('nationalId', FieldErrorCode.FIELD_REQUIRED, 'National ID is required.');
        }
        if (!/^\d{14}$/.test(nid)) {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_INVALID_LENGTH',
                'Egyptian National ID must be exactly 14 digits.',
            );
        }

        const centuryDigit = nid[0];
        if (centuryDigit !== '2' && centuryDigit !== '3') {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_INVALID_CENTURY',
                'National ID century digit must be 2 (1900s) or 3 (2000s).',
            );
        }

        const year = (centuryDigit === '2' ? 1900 : 2000) + parseInt(nid.slice(1, 3), 10);
        const month = parseInt(nid.slice(3, 5), 10);
        const day = parseInt(nid.slice(5, 7), 10);

        if (month < 1 || month > 12 || day < 1 || day > 31) {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_INVALID_BIRTHDATE',
                'National ID contains an invalid birth month or day.',
            );
        }

        const birthDate = new Date(Date.UTC(year, month - 1, day));
        if (
            birthDate.getUTCFullYear() !== year ||
            birthDate.getUTCMonth() !== month - 1 ||
            birthDate.getUTCDate() !== day
        ) {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_INVALID_BIRTHDATE',
                'National ID contains a non-existent calendar birth date.',
            );
        }

        if (birthDate.getTime() > Date.now()) {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_FUTURE_BIRTHDATE',
                'National ID birth date cannot be in the future.',
            );
        }

        const govCode = nid.slice(7, 9);
        if (!EGYPT_GOVERNORATE_CODES.has(govCode)) {
            this.throwValidation(
                'nationalId',
                'NATIONAL_ID_INVALID_GOVERNORATE',
                `National ID contains an invalid governorate code (${govCode}).`,
            );
        }

        return nid;
    }

    throwValidation(field: string, code: string, message: string): never {
        throw new RpcException({
            code: GrpcStatus.INVALID_ARGUMENT,
            message: JSON.stringify({
                code: ErrorCode.VALIDATION_FAILED,
                message,
                details: [{ field, code, message }],
            }),
        });
    }

    throwRpc(grpcCode: GrpcStatus, code: string, message: string): never {
        throw new RpcException({
            code: grpcCode,
            message: JSON.stringify({
                code,
                message,
            }),
        });
    }
}