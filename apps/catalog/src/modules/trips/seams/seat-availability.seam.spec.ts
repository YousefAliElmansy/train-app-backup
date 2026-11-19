import { Test, TestingModule } from '@nestjs/testing';
import { SeatAvailabilitySeam } from './seat-availability.seam';

describe('SeatAvailabilitySeam', () => {
    let seam: SeatAvailabilitySeam;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [SeatAvailabilitySeam],
        }).compile();

        seam = module.get(SeatAvailabilitySeam);
    });

    it('should be defined', () => {
        expect(seam).toBeDefined();
    });

    it('should return totalClassSeats as available seats in Sprint 2 seam implementation', async () => {
        const result = await seam.getAvailableSeats({
            tripId: '11111111-1111-4111-8111-111111111111',
            coachClassId: '22222222-2222-4222-8222-222222222222',
            originStationId: '33333333-3333-4333-8333-333333333333',
            destinationStationId: '44444444-4444-4444-8444-444444444444',
            totalClassSeats: 48,
        });

        expect(result).toBe(48);
    });

    it('should return 0 when totalClassSeats is 0', async () => {
        const result = await seam.getAvailableSeats({
            tripId: '11111111-1111-4111-8111-111111111111',
            coachClassId: '22222222-2222-4222-8222-222222222222',
            originStationId: '33333333-3333-4333-8333-333333333333',
            destinationStationId: '44444444-4444-4444-8444-444444444444',
            totalClassSeats: 0,
        });

        expect(result).toBe(0);
    });
});