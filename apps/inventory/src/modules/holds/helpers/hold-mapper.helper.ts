import { Injectable } from '@nestjs/common';
import { SeatingTier } from '../../seats/services/seat-allocator.service';
import { InvHold } from '../entities/inv-hold.entity';
import { CreateHoldOutput, HeldLegResult, HeldSeatDetail } from '../types/hold.types';

@Injectable()
export class HoldMapperHelper {
    toCreateHoldOutput(hold: InvHold, serverNow: Date): CreateHoldOutput {
        const byTrip = new Map<string, HeldSeatDetail[]>();
        for (const occ of hold.occupations ?? []) {
            const list = byTrip.get(occ.trip_id) ?? [];
            list.push({
                passengerIndex: list.length,
                passengerMasked: occ.passenger_masked,
                seatId: occ.seat_id,
                coachNo: occ.seat?.coach_no ?? 0,
                seatNo: occ.seat?.seat_no ?? '',
                classCode: occ.seat?.class_code ?? '',
            });
            byTrip.set(occ.trip_id, list);
        }

        const legs: HeldLegResult[] = Array.from(byTrip.entries()).map(([tripId, seats]) => {
            const distinctCoaches = new Set(seats.map((s) => s.coachNo)).size;
            const tier: SeatingTier = distinctCoaches > 1 ? 'SPLIT' : 'SAME_COACH';
            return {
                tripId,
                originStationId: '',
                destinationStationId: '',
                fromSeq: 0,
                toSeq: 0,
                tier,
                splitNotice:
                    tier === 'SPLIT'
                        ? {
                            code: 'SEATS_SPLIT_ACROSS_COACHES',
                            messageAr:
                                'تنبيه: تم توزيع مقاعد المجموعة على أكثر من عربة لعدم توفر مقاعد كافية في عربة واحدة.',
                            messageEn:
                                'Notice: Group seats have been split across multiple coaches due to availability.',
                        }
                        : null,
                seats,
            };
        });

        return {
            holdId: hold.id,
            status: hold.status,
            serverNow: serverNow.toISOString(),
            expiresAt: hold.expires_at.toISOString(),
            legs,
        };
    }
}