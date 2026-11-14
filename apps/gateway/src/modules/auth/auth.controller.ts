import {
  Controller,
  Post,
  Body,
  Inject,
  OnModuleInit,
  Req,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { Observable, lastValueFrom } from 'rxjs';
import { Request } from 'express';
import { Metadata } from '@grpc/grpc-js';
import { EnvelopeContext } from '@app/common';
import {
  SignUpDto,
  VerifySignUpDto,
  SigninDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  SignOutDto,
} from './dtos';
import { CurrentUser, JwtAuthGuard } from 'libs/auth/src';

interface AuthResponse {
  id: string;
  email: string;
  accessToken: string;
  refreshToken: string;
}

interface IdentityGrpcService {
  signUp(
    data: SignUpDto,
    metadata?: Metadata,
  ): Observable<{ id: string; email: string; verificationRequired: boolean }>;
  verifySignUp(data: VerifySignUpDto, metadata?: Metadata): Observable<AuthResponse>;
  signin(data: SigninDto, metadata?: Metadata): Observable<AuthResponse>;
  forgotPassword(
    data: ForgotPasswordDto,
    metadata?: Metadata,
  ): Observable<{ accepted: boolean }>;
  resetPassword(
    data: ResetPasswordDto,
    metadata?: Metadata,
  ): Observable<{ success: boolean }>;
  signOut(data: SignOutDto, metadata?: Metadata): Observable<{ success: boolean }>;
  signOutAll(
    data: { userId: string },
    metadata?: Metadata,
  ): Observable<{ success: boolean }>;
}

@Controller('auth')
export class AuthController implements OnModuleInit {
  private identityService!: IdentityGrpcService;

  constructor(@Inject('IDENTITY_PACKAGE') private readonly client: ClientGrpc) { }

  onModuleInit() {
    this.identityService = this.client.getService<IdentityGrpcService>('IdentityService');
  }

  private buildMetadata(req: Request): Metadata {
    const ctx = (req as any).envelopeContext as EnvelopeContext | undefined;
    const metadata = new Metadata();
    if (ctx) {
      metadata.set('x-correlation-id', ctx.correlationId);
      metadata.set('accept-language', ctx.language);
    }
    return metadata;
  }


  @Post('signup')
  signup(@Body() dto: SignUpDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.signUp(dto, this.buildMetadata(req)));
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Body() dto: VerifySignUpDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.verifySignUp(dto, this.buildMetadata(req)));
  }

  @Post('signin')
  @HttpCode(200)
  signin(@Body() dto: SigninDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.signin(dto, this.buildMetadata(req)));
  }

  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.forgotPassword(dto, this.buildMetadata(req)));
  }

  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.resetPassword(dto, this.buildMetadata(req)));
  }

  @Post('signout')
  @HttpCode(200)
  signOut(@Body() dto: SignOutDto, @Req() req: Request) {
    return lastValueFrom(this.identityService.signOut(dto, this.buildMetadata(req)));
  }

  @Post('signout-all')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  signOutAll(@CurrentUser('userId') userId: string, @Req() req: Request) {
    return lastValueFrom(this.identityService.signOutAll({ userId }, this.buildMetadata(req)));
  }
}