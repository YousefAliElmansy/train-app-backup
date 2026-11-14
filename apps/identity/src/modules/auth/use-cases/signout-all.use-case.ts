import { Injectable } from '@nestjs/common';
import { SessionService } from '../services/session.service';
import { SignOutAllDto, SignOutResponseDto } from '../dtos/signout.dto';

@Injectable()
export class SignOutAllUseCase {
    constructor(private readonly sessionService: SessionService) { }

    async execute(dto: SignOutAllDto): Promise<SignOutResponseDto> {
        await this.sessionService.revokeAllForUser(dto.userId);
        return { success: true };
    }
}