
export function normalizeArabic(text: string): string {
    if (!text) return '';

    return text
        .trim()
        .replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/\u0640/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ')
        .split(' ')
        .map((word) => (word.startsWith('ال') && word.length > 3 ? word.slice(2) : word))
        .join(' ');
}


export function normalizeEnglish(text: string): string {
    if (!text) return '';

    return text
        .toLowerCase()
        .trim()
        .replace(/[-_.'’/\\]/g, ' ')
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}


export function normalizeSearchQuery(query: string): string {
    if (!query) return '';
    return normalizeEnglish(normalizeArabic(query));
}