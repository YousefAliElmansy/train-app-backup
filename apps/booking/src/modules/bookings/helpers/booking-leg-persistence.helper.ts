import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { BookingLeg } from '../entities/booking-leg.entity';
import { BookingSeatAssignment } from '../entities/booking-seat-assignment.entity';
import { TripSnapshot } from './booking-draft-persistence.helper';

@Injectable()
export class BookingLegPersistenceHelper {
    async persistLegsAndSeats(
        em: EntityManager,
        params: {
            bookingId: string;
            tripSnapshots: TripSnapshot[];
            holdLegs: any[];
        },
    ): Promise<void> {
        for (let legIdx = 0; legIdx < params.tripSnapshots.length; legIdx++) {
            const snap = params.tripSnapshots[legIdx];
            const invLeg = params.holdLegs[legIdx];
            const legId = uuidv4();

            await em.save(
                BookingLeg,
                em.create(BookingLeg, {
                    id: legId,
                    bookingId: params.bookingId,
                    legIndex: legIdx,
                    tripId: snap.tripId,
                    trainNumber: snap.trainNumber,
                    trainType: snap.trainType,
                    originStationId: snap.originStationId,
                    originStationName: snap.originStationName,
                    destinationStationId: snap.destinationStationId,
                    destinationStationName: snap.destinationStationName,
                    departureDate: snap.departureDate,
                    departureTime: snap.departureTime,
                    arrivalTime: snap.arrivalTime,
                    classCode: snap.classCode,
                    className: snap.className,
                    unitPricePiasters: snap.unitPricePiasters,
                    seatingTier: invLeg?.tier ?? 'SIDE_BY_SIDE',
                    splitNotice: invLeg?.split_notice?.code
                        ? {
                            code: invLeg.split_notice.code,
                            messageAr: invLeg.split_notice.message_ar,
                            messageEn: invLeg.split_notice.message_en,
                        }
                        : null,
                }),
            );

            const seatEntities = (invLeg?.seats ?? []).map((s: any) =>
                em.create(BookingSeatAssignment, {
                    id: uuidv4(),
                    legId,
                    passengerIndex: Number(s.passenger_index),
                    seatId: s.seat_id,
                    coachNo: Number(s.coach_no),
                    seatNo: s.seat_no,
                    classCode: s.class_code,
                    unitPricePiasters: snap.unitPricePiasters,
                }),
            );

            if (seatEntities.length > 0) {
                await em.save(BookingSeatAssignment, seatEntities);
            }
        }
    }
}