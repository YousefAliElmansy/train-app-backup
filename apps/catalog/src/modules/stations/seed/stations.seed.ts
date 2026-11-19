import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Governorate } from '../entities/governorate.entity';
import { Station } from '../entities/station.entity';
import { normalizeArabic, normalizeEnglish } from '../../../common/utils/text-normalizer';

interface GovernorateSeed {
    code: string;
    name_ar: string;
    name_en: string;
    display_order: number;
}

interface StationSeed {
    code: string;
    governorate_code: string;
    name_ar: string;
    name_en: string;
    city_ar: string;
    city_en: string;
    aliases: string[];
    is_active?: boolean;
}

const GOVERNORATES_DATA: GovernorateSeed[] = [
    { code: 'CAI', name_ar: 'القاهرة', name_en: 'Cairo', display_order: 1 },
    { code: 'GIZ', name_ar: 'الجيزة', name_en: 'Giza', display_order: 2 },
    { code: 'ALX', name_ar: 'الإسكندرية', name_en: 'Alexandria', display_order: 3 },
    { code: 'QAL', name_ar: 'القليوبية', name_en: 'Qalyubia', display_order: 4 },
    { code: 'MNF', name_ar: 'المنوفية', name_en: 'Monufia', display_order: 5 },
    { code: 'BHR', name_ar: 'البحيرة', name_en: 'Beheira', display_order: 6 },
    { code: 'KFS', name_ar: 'كفر الشيخ', name_en: 'Kafr El Sheikh', display_order: 7 },
    { code: 'DKH', name_ar: 'الدقهلية', name_en: 'Dakahlia', display_order: 8 },
    { code: 'SHR', name_ar: 'الشرقية', name_en: 'Sharqia', display_order: 9 },
    { code: 'GHR', name_ar: 'الغربية', name_en: 'Gharbia', display_order: 10 },
    { code: 'ISM', name_ar: 'الإسماعيلية', name_en: 'Ismailia', display_order: 11 },
    { code: 'PTS', name_ar: 'بورسعيد', name_en: 'Port Said', display_order: 12 },
    { code: 'DMT', name_ar: 'دمياط', name_en: 'Damietta', display_order: 13 },
    { code: 'BNS', name_ar: 'بني سويف', name_en: 'Beni Suef', display_order: 14 },
    { code: 'MNY', name_ar: 'المنيا', name_en: 'Minya', display_order: 15 },
    { code: 'AST', name_ar: 'أسيوط', name_en: 'Assiut', display_order: 16 },
    { code: 'SHG', name_ar: 'سوهاج', name_en: 'Sohag', display_order: 17 },
    { code: 'QNA', name_ar: 'قنا', name_en: 'Qena', display_order: 18 },
    { code: 'LXR', name_ar: 'الأقصر', name_en: 'Luxor', display_order: 19 },
    { code: 'ASW', name_ar: 'أسوان', name_en: 'Aswan', display_order: 20 },
];

const STATIONS_DATA: StationSeed[] = [
    // خط القاهرة - الإسكندرية
    {
        code: 'CAI-RMS',
        governorate_code: 'CAI',
        name_ar: 'محطة رمسيس',
        name_en: 'Ramsis Station',
        city_ar: 'القاهرة',
        city_en: 'Cairo',
        aliases: ['Ramses', 'Misr Station', 'محطة مصر'],
    },
    {
        code: 'QAL-BNH',
        governorate_code: 'QAL',
        name_ar: 'محطة بنها',
        name_en: 'Banha Station',
        city_ar: 'بنها',
        city_en: 'Banha',
        aliases: ['Benha'],
    },
    {
        code: 'GHR-TNT',
        governorate_code: 'GHR',
        name_ar: 'محطة طنطا',
        name_en: 'Tanta Station',
        city_ar: 'طنطا',
        city_en: 'Tanta',
        aliases: [],
    },
    {
        code: 'GHR-KFZ',
        governorate_code: 'GHR',
        name_ar: 'محطة كفر الزيات',
        name_en: 'Kafr El Zayat Station',
        city_ar: 'كفر الزيات',
        city_en: 'Kafr El-Zayat',
        aliases: ['Kafr Al Zayat', 'Kafr Elzayat'],
    },
    {
        code: 'BHR-DMN',
        governorate_code: 'BHR',
        name_ar: 'محطة دمنهور',
        name_en: 'Damanhour Station',
        city_ar: 'دمنهور',
        city_en: 'Damanhour',
        aliases: ['Damnhour', 'Damanhur'],
    },
    {
        code: 'ALX-SDG',
        governorate_code: 'ALX',
        name_ar: 'محطة سيدي جابر',
        name_en: 'Sidi Gaber Station',
        city_ar: 'الإسكندرية',
        city_en: 'Alexandria',
        aliases: ['Alex', 'Sidy Gaber'],
    },
    {
        code: 'ALX-RML',
        governorate_code: 'ALX',
        name_ar: 'محطة الرمل',
        name_en: 'El Raml Station',
        city_ar: 'الإسكندرية',
        city_en: 'Alexandria',
        aliases: ['Alex', 'Al Raml', 'Misr Alexandria', 'محطة مصر الاسكندرية'],
    },

    // خط القاهرة - أسوان (الصعيد)
    {
        code: 'GIZ-GIZ',
        governorate_code: 'GIZ',
        name_ar: 'محطة الجيزة',
        name_en: 'Giza Station',
        city_ar: 'الجيزة',
        city_en: 'Giza',
        aliases: ['El Giza'],
    },
    {
        code: 'BNS-BNS',
        governorate_code: 'BNS',
        name_ar: 'محطة بني سويف',
        name_en: 'Beni Suef Station',
        city_ar: 'بني سويف',
        city_en: 'Beni Suef',
        aliases: ['Bani Suef', 'Beni Suwayf'],
    },
    {
        code: 'MNY-MNY',
        governorate_code: 'MNY',
        name_ar: 'محطة المنيا',
        name_en: 'Minya Station',
        city_ar: 'المنيا',
        city_en: 'Minya',
        aliases: ['El Minya', 'Al Minya'],
    },
    {
        code: 'AST-AST',
        governorate_code: 'AST',
        name_ar: 'محطة أسيوط',
        name_en: 'Assiut Station',
        city_ar: 'أسيوط',
        city_en: 'Assiut',
        aliases: ['Asyut', 'Assyout'],
    },
    {
        code: 'SHG-SHG',
        governorate_code: 'SHG',
        name_ar: 'محطة سوهاج',
        name_en: 'Sohag Station',
        city_ar: 'سوهاج',
        city_en: 'Sohag',
        aliases: ['Suhag'],
    },
    {
        code: 'QNA-QNA',
        governorate_code: 'QNA',
        name_ar: 'محطة قنا',
        name_en: 'Qena Station',
        city_ar: 'قنا',
        city_en: 'Qena',
        aliases: ['Kena'],
    },
    {
        code: 'LXR-LXR',
        governorate_code: 'LXR',
        name_ar: 'محطة الأقصر',
        name_en: 'Luxor Station',
        city_ar: 'الأقصر',
        city_en: 'Luxor',
        aliases: ['El Uqsur'],
    },
    {
        code: 'ASW-ASW',
        governorate_code: 'ASW',
        name_ar: 'محطة أسوان',
        name_en: 'Aswan Station',
        city_ar: 'أسوان',
        city_en: 'Aswan',
        aliases: ['Asswan'],
    },

    // خطوط الدلتا والقناة
    {
        code: 'DKH-MNS',
        governorate_code: 'DKH',
        name_ar: 'محطة المنصورة',
        name_en: 'Mansoura Station',
        city_ar: 'المنصورة',
        city_en: 'Mansoura',
        aliases: ['El Mansoura', 'Mansura'],
    },
    {
        code: 'DMT-DMT',
        governorate_code: 'DMT',
        name_ar: 'محطة دمياط',
        name_en: 'Damietta Station',
        city_ar: 'دمياط',
        city_en: 'Damietta',
        aliases: ['Dumyat'],
    },
    {
        code: 'SHR-ZGZ',
        governorate_code: 'SHR',
        name_ar: 'محطة الزقازيق',
        name_en: 'Zagazig Station',
        city_ar: 'الزقازيق',
        city_en: 'Zagazig',
        aliases: ['El Zagazig'],
    },
    {
        code: 'ISM-ISM',
        governorate_code: 'ISM',
        name_ar: 'محطة الإسماعيلية',
        name_en: 'Ismailia Station',
        city_ar: 'الإسماعيلية',
        city_en: 'Ismailia',
        aliases: ['Ismailiya'],
    },
    {
        code: 'PTS-PTS',
        governorate_code: 'PTS',
        name_ar: 'محطة بورسعيد',
        name_en: 'Port Said Station',
        city_ar: 'بورسعيد',
        city_en: 'Port Said',
        aliases: ['Portsaid'],
    },
];

@Injectable()
export class StationsSeedService implements OnModuleInit {
    private readonly logger = new Logger(StationsSeedService.name);

    constructor(
        @InjectRepository(Governorate)
        private readonly govRepo: Repository<Governorate>,
        @InjectRepository(Station)
        private readonly stationRepo: Repository<Station>,
    ) { }

    async onModuleInit(): Promise<void> {
        await this.seed();
    }

    async seed(): Promise<void> {
        const govMap = new Map<string, Governorate>();

        for (const gov of GOVERNORATES_DATA) {
            let existing = await this.govRepo.findOne({ where: { code: gov.code } });
            if (!existing) {
                existing = this.govRepo.create({
                    code: gov.code,
                    name_ar: gov.name_ar,
                    name_en: gov.name_en,
                    normalized_name_ar: normalizeArabic(gov.name_ar),
                    normalized_name_en: normalizeEnglish(gov.name_en),
                    display_order: gov.display_order,
                });
                existing = await this.govRepo.save(existing);
            }
            govMap.set(gov.code, existing);
        }

        let insertedStations = 0;
        for (const st of STATIONS_DATA) {
            const gov = govMap.get(st.governorate_code);
            if (!gov) continue;

            const existing = await this.stationRepo.findOne({ where: { code: st.code } });
            if (!existing) {
                const station = this.stationRepo.create({
                    code: st.code,
                    governorate_id: gov.id,
                    name_ar: st.name_ar,
                    name_en: st.name_en,
                    city_ar: st.city_ar,
                    city_en: st.city_en,
                    normalized_name_ar: normalizeArabic(st.name_ar),
                    normalized_name_en: normalizeEnglish(st.name_en),
                    normalized_city_ar: normalizeArabic(st.city_ar),
                    normalized_city_en: normalizeEnglish(st.city_en),
                    aliases: st.aliases,
                    is_active: st.is_active ?? true,
                });
                await this.stationRepo.save(station);
                insertedStations++;
            }
        }

        if (insertedStations > 0) {
            this.logger.log(`Seeded ${govMap.size} governorates and ${insertedStations} new stations.`);
        }
    }
}