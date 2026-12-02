import { Injectable } from '@nestjs/common';
import { CreateHoldUseCase } from './use-cases/create-hold.use-case';
import { ExtendHoldUseCase } from './use-cases/extend-hold.use-case';
import { ReleaseHoldUseCase } from './use-cases/release-hold.use-case';
import { CreateHoldInput, CreateHoldOutput, ExtendHoldInput, ExtendHoldOutput, ReleaseHoldInput, ReleaseHoldOutput } from './types/hold.types';
import { ConfirmHoldInput, ConfirmHoldOutput, ConfirmHoldUseCase } from './use-cases/confirm-hold.use-case';

@Injectable()
export class HoldsService {
    constructor(
        private readonly createHoldUseCase: CreateHoldUseCase,
        private readonly extendHoldUseCase: ExtendHoldUseCase,
        private readonly releaseHoldUseCase: ReleaseHoldUseCase,
        private readonly confirmHoldUseCase: ConfirmHoldUseCase,
    ) { }

    createHold(input: CreateHoldInput): Promise<CreateHoldOutput> {
        return this.createHoldUseCase.execute(input);
    }

    extendHold(input: ExtendHoldInput): Promise<ExtendHoldOutput> {
        return this.extendHoldUseCase.execute(input);
    }

    releaseHold(input: ReleaseHoldInput): Promise<ReleaseHoldOutput> {
        return this.releaseHoldUseCase.execute(input);
    }

    confirmHold(input: ConfirmHoldInput): Promise<ConfirmHoldOutput> {
        return this.confirmHoldUseCase.execute(input);
    }
}