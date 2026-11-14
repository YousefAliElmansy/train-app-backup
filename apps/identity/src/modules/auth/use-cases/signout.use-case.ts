import { Injectable } from '@nestjs/common';
import { SessionService } from '../services/session.service';
import { SignOutDto, SignOutResponseDto } from '../dtos/signout.dto';

@Injectable()
export class SignOutUseCase {
    constructor(private readonly sessionService: SessionService) { }

    async execute(dto: SignOutDto): Promise<SignOutResponseDto> {
        await this.sessionService.revokeFamilyByToken(dto.refreshToken);
        return { success: true };
    }
}