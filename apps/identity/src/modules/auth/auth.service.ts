import { Injectable } from '@nestjs/common';
import { SignUpDto } from './dtos/signup.dto';
import { VerifySignUpDto } from './dtos/verify-signup.dto';
import { ForgotPasswordDto } from './dtos/forgot-password.dto';
import { ResetPasswordDto } from './dtos/reset-password.dto';
import { SignOutDto, SignOutAllDto } from './dtos/signout.dto';
import {
    SignUpUseCase,
    VerifySignUpUseCase,
    SigninUseCase,
    ForgotPasswordUseCase,
    ResetPasswordUseCase,
    SignOutUseCase,
    SignOutAllUseCase,
} from './use-cases';
import { SigninDto } from './dtos/signin.dto';

@Injectable()
export class AuthService {
    constructor(
        private readonly signUpUseCase: SignUpUseCase,
        private readonly verifySignUpUseCase: VerifySignUpUseCase,
        private readonly signinUseCase: SigninUseCase,
        private readonly forgotPasswordUseCase: ForgotPasswordUseCase,
        private readonly resetPasswordUseCase: ResetPasswordUseCase,
        private readonly signOutUseCase: SignOutUseCase,
        private readonly signOutAllUseCase: SignOutAllUseCase,
    ) { }

    signUp(dto: SignUpDto, correlationId?: string) {
        return this.signUpUseCase.execute(dto, correlationId);
    }

    verifySignUp(dto: VerifySignUpDto) {
        return this.verifySignUpUseCase.execute(dto);
    }

    signin(dto: SigninDto) {
        return this.signinUseCase.execute(dto);
    }

    forgotPassword(dto: ForgotPasswordDto, correlationId?: string) {
        return this.forgotPasswordUseCase.execute(dto, correlationId);
    }

    resetPassword(dto: ResetPasswordDto) {
        return this.resetPasswordUseCase.execute(dto);
    }

    signOut(dto: SignOutDto) {
        return this.signOutUseCase.execute(dto);
    }

    signOutAll(dto: SignOutAllDto) {
        return this.signOutAllUseCase.execute(dto);
    }
}