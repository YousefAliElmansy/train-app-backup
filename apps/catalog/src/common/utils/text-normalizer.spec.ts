import { normalizeArabic, normalizeEnglish } from './text-normalizer';

describe('TextNormalizer (CAT-1 / BR-22)', () => {
    describe('normalizeArabic', () => {
        it('should normalize different forms of Alexandria to the exact same string', () => {
            const target = normalizeArabic('الإسكندرية');
            expect(normalizeArabic('اسكندريه')).toBe(target);
            expect(normalizeArabic('إسكندرية')).toBe(target);
            expect(normalizeArabic('الاسكندرية')).toBe(target);
            expect(target).toBe('اسكندريه');
        });

        it('should normalize hamza, alef maqsura, and ta marbuta', () => {
            expect(normalizeArabic('سيدى جابر')).toBe(normalizeArabic('سيدي جابر'));
            expect(normalizeArabic('اسيوط')).toBe(normalizeArabic('أسيوط'));
            expect(normalizeArabic('الاقصر')).toBe(normalizeArabic('الأقصر'));
        });

        it('should strip Arabic diacritics (tashkeel) and tatweel', () => {
            expect(normalizeArabic('طَنْطَا')).toBe('طنطا');
            expect(normalizeArabic('بـنـهـا')).toBe('بنها');
        });
    });

    describe('normalizeEnglish', () => {
        it('should ignore case, hyphens, and punctuation', () => {
            expect(normalizeEnglish('KAFR el-zayat')).toBe('kafr el zayat');
            expect(normalizeEnglish('Kafr El-Zayat')).toBe('kafr el zayat');
            expect(normalizeEnglish('  Sidi-Gaber  ')).toBe('sidi gaber');
        });
    });
});