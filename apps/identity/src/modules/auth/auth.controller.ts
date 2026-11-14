import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { Metadata } from '@grpc/grpc-js';
import { AuthService } from './auth.service';
import { SignUpDto } from './dtos/signup.dto';
import { VerifySignUpDto } from './dtos/verify-signup.dto';
import { ForgotPasswordDto } from './dtos/forgot-password.dto';
import { ResetPasswordDto } from './dtos/reset-password.dto';
import { SignOutDto, SignOutAllDto } from './dtos/signout.dto';
import { SigninDto } from './dtos/signin.dto';
@Controller()
export class AuthController {
    constructor(private readonly authService: AuthService) { }

    private correlationId(metadata?: Metadata): string | undefined {
        return metadata?.get('x-correlation-id')?.[0]?.toString();
    }

    @GrpcMethod('IdentityService', 'SignUp')
    signUp(data: SignUpDto, metadata?: Metadata) {
        return this.authService.signUp(data, this.correlationId(metadata));
    }

    @GrpcMethod('IdentityService', 'VerifySignUp')
    verifySignUp(data: VerifySignUpDto) {
        return this.authService.verifySignUp(data);
    }

    @GrpcMethod('IdentityService', 'Signin')
    signin(data: SigninDto) {
        return this.authService.signin(data);
    }

    @GrpcMethod('IdentityService', 'ForgotPassword')
    forgotPassword(data: ForgotPasswordDto, metadata?: Metadata) {
        return this.authService.forgotPassword(data, this.correlationId(metadata));
    }

    @GrpcMethod('IdentityService', 'ResetPassword')
    resetPassword(data: ResetPasswordDto) {
        return this.authService.resetPassword(data);
    }

    @GrpcMethod('IdentityService', 'SignOut')
    signOut(data: SignOutDto) {
        return this.authService.signOut(data);
    }

    @GrpcMethod('IdentityService', 'SignOutAll')
    signOutAll(data: SignOutAllDto) {
        return this.authService.signOutAll(data);
    }
}