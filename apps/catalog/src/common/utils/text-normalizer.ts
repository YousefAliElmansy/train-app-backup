/**
 * توحيد النصوص العربية وفق قواعد BR-22:
 * - إزالة التشكيل والتطويل (ـ)
 * - أ إ آ -> ا
 * - ة -> ه
 * - ى -> ي
 * - حذف أداة التعريف "ال" من بداية الكلمات (مع الحفاظ على الكلمة لو كانت "ال" فقط)
 */
export function normalizeArabic(text: string): string {
    if (!text) return '';

    return text
        .trim()
        // إزالة التشكيل (الحركات والتنوين والشدة)
        .replace(/[\u064B-\u065F\u0670]/g, '')
        // إزالة التطويل (Tatweel)
        .replace(/\u0640/g, '')
        // توحيد الألفات (أ، إ، آ -> ا)
        .replace(/[أإآ]/g, 'ا')
        // توحيد التاء المربوطة (ة -> ه)
        .replace(/ة/g, 'ه')
        // توحيد الياء والألف اللينة (ى -> ي)
        .replace(/ى/g, 'ي')
        // توحيد المسافات المتعددة
        .replace(/\s+/g, ' ')
        // حذف "ال" التعريف من بداية كل كلمة بشرط بقاء حرفين على الأقل بعدها
        .split(' ')
        .map((word) => (word.startsWith('ال') && word.length > 3 ? word.slice(2) : word))
        .join(' ');
}

/**
 * توحيد النصوص الإنجليزية وفق قواعد BR-22:
 * - تحويل إلى أحرف صغيرة (lowercase)
 * - استبدال الشرطات وعلامات الترقيم بمسافة (Kafr El-Zayat -> kafr el zayat)
 * - توحيد المسافات
 */
export function normalizeEnglish(text: string): string {
    if (!text) return '';

    return text
        .toLowerCase()
        .trim()
        // استبدال الشرطات وعلامات الترقيم بمسافة
        .replace(/[-_.'’/\\]/g, ' ')
        // إزالة أي رموز غير الحروف والأرقام والمسافات
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * دالة موحدة لتطبيع أي نص مدخل (عربي أو إنجليزي) لاستخدامه في البحث
 */
export function normalizeSearchQuery(query: string): string {
    if (!query) return '';
    // نطبق التطبيع العربي والإنجليزي معاً لدعم أي إدخال مختلط
    return normalizeEnglish(normalizeArabic(query));
}