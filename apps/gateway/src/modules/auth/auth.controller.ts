import {
  Controller,
  Post,
  Get,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Inject,
  OnModuleInit,
  Req,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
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
  CompleteProfileDto,
  AddSavedPassengerDto,
  UpdateSavedPassengerDto,
  PassengerIdParamDto,
} from './dtos';
import { CurrentUser, JwtAuthGuard } from 'libs/auth/src';
import { IdentityGrpcService } from './interfaces/identity-grpc.interface';
import { BookableGuard } from '../../common/guards/bookable.guard';

@Controller('auth')
export class AuthController implements OnModuleInit {
  private identityService!: IdentityGrpcService;

  constructor(@Inject('IDENTITY_PACKAGE') private readonly client: ClientGrpc) { }

  onModuleInit() {
    this.identityService =
      this.client.getService<IdentityGrpcService>('IdentityService');
  }

  private getCorrelationId(req: Request): string {
    const ctx = (req as any).envelopeContext as EnvelopeContext | undefined;
    return ctx?.correlationId || '';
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

  // ==================== Auth Endpoints ====================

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

  // ==================== AUTH-5: Profile & Bookable Guard ====================

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  getProfile(@CurrentUser('userId') userId: string, @Req() req: Request) {
    return lastValueFrom(this.identityService.getProfile({ userId }, this.buildMetadata(req)));
  }

  @Put('profile/complete')
  @UseGuards(JwtAuthGuard)
  completeProfile(
    @CurrentUser('userId') userId: string,
    @Body() dto: CompleteProfileDto,
    @Req() req: Request,
  ) {
    return lastValueFrom(
      this.identityService.completeProfile(
        {
          userId,
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
          nationalId: dto.nationalId,
          correlationId: this.getCorrelationId(req),
        },
        this.buildMetadata(req),
      ),
    );
  }

  @Get('bookable-check')
  @UseGuards(JwtAuthGuard, BookableGuard)
  checkBookable(@CurrentUser('userId') userId: string) {
    return { bookable: true, userId };
  }

  // ==================== AUTH-6: Saved Passengers ====================

  @Get('passengers')
  @UseGuards(JwtAuthGuard)
  getSavedPassengers(@CurrentUser('userId') userId: string, @Req() req: Request) {
    return lastValueFrom(
      this.identityService.getSavedPassengers({ userId }, this.buildMetadata(req)),
    );
  }

  @Post('passengers')
  @UseGuards(JwtAuthGuard)
  addSavedPassenger(
    @CurrentUser('userId') userId: string,
    @Body() dto: AddSavedPassengerDto,
    @Req() req: Request,
  ) {
    return lastValueFrom(
      this.identityService.addSavedPassenger(
        {
          userId,
          firstName: dto.firstName,
          lastName: dto.lastName,
          nationalId: dto.nationalId,
        },
        this.buildMetadata(req),
      ),
    );
  }

  @Patch('passengers/:passengerId')
  @UseGuards(JwtAuthGuard)
  updateSavedPassenger(
    @CurrentUser('userId') userId: string,
    @Param() params: PassengerIdParamDto,
    @Body() dto: UpdateSavedPassengerDto,
    @Req() req: Request,
  ) {
    return lastValueFrom(
      this.identityService.updateSavedPassenger(
        {
          userId,
          passengerId: params.passengerId,
          firstName: dto.firstName,
          lastName: dto.lastName,
          nationalId: dto.nationalId,
        },
        this.buildMetadata(req),
      ),
    );
  }

  @Delete('passengers/:passengerId')
  @UseGuards(JwtAuthGuard)
  deleteSavedPassenger(
    @CurrentUser('userId') userId: string,
    @Param() params: PassengerIdParamDto,
    @Req() req: Request,
  ) {
    return lastValueFrom(
      this.identityService.deleteSavedPassenger(
        { userId, passengerId: params.passengerId },
        this.buildMetadata(req),
      ),
    );
  }
}