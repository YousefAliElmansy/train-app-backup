import { ForgotPasswordUseCase } from './forgot-password.use-case';
import { ResetPasswordUseCase } from './reset-password.use-case';
import { SigninUseCase } from './signin.use-case';
import { SignOutAllUseCase } from './signout-all.use-case';
import { SignOutUseCase } from './signout.use-case';
import { SignUpUseCase } from './signup.use-case';
import { VerifySignUpUseCase } from './verify-signup.use-case';

export const AUTH_USE_CASES = [
    SignUpUseCase,
    VerifySignUpUseCase,
    SigninUseCase,
    ForgotPasswordUseCase,
    ResetPasswordUseCase,
    SignOutUseCase,
    SignOutAllUseCase,
];

export {
    SignUpUseCase,
    VerifySignUpUseCase,
    SigninUseCase,
    ForgotPasswordUseCase,
    ResetPasswordUseCase,
    SignOutUseCase,
    SignOutAllUseCase,
};