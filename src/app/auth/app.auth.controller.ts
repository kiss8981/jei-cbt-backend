import { Body, Controller, Get, Post, Res, UseGuards } from '@nestjs/common';
import { AppAuthService } from './app.auth.service';
import { LoginUserAuthAppDto } from 'src/dtos/app/auth/login-user.auth.dto';
import { RegisterUserAuthAppDto } from 'src/dtos/app/auth/register-user.auth.dto';
import { Response } from 'express';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { User, UserPayload } from 'src/common/decorators/user.decorator';
import { RefreshTokenAuthAppDto } from 'src/dtos/app/auth/refresh-token.auth.dto';
import {
  CompletePasswordResetAuthAppDto,
  RequestPasswordResetAuthAppDto,
  VerifyPasswordResetAuthAppDto,
} from 'src/dtos/app/auth/password-reset.auth.dto';
import { cookieName } from 'src/common/constants/cookie-name';

@Controller('auth')
export class AppAuthController {
  constructor(private readonly appAuthService: AppAuthService) {}

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@User() user: UserPayload) {
    return user;
  }

  @Post('login')
  async login(
    @Body() loginUserDto: LoginUserAuthAppDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const loginUserResponseDto = await this.appAuthService.login(loginUserDto);

    res.cookie(cookieName('refreshToken'), loginUserResponseDto.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      domain: process.env.DOMAIN,
    });

    res.cookie(cookieName('accessToken'), loginUserResponseDto.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 1 * 60 * 60 * 1000,
      domain: process.env.DOMAIN,
    });

    return loginUserResponseDto;
  }

  @Post('register')
  async register(
    @Body() loginUserDto: RegisterUserAuthAppDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const registerUserResponseDto =
      await this.appAuthService.register(loginUserDto);

    res.cookie(
      cookieName('refreshToken'),
      registerUserResponseDto.refreshToken,
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        domain: process.env.DOMAIN,
      },
    );
    res.cookie(cookieName('accessToken'), registerUserResponseDto.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 1 * 60 * 60 * 1000,
      domain: process.env.DOMAIN,
    });
    return registerUserResponseDto;
  }

  @Post('refresh')
  async refresh(
    @Body() refreshTokenDto: RefreshTokenAuthAppDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshTokenResponseDto = await this.appAuthService.refreshToken(
      refreshTokenDto.refreshToken,
    );

    res.cookie(
      cookieName('refreshToken'),
      refreshTokenResponseDto.refreshToken,
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        domain: process.env.DOMAIN,
      },
    );

    res.cookie(cookieName('accessToken'), refreshTokenResponseDto.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 1 * 60 * 60 * 1000,
      domain: process.env.DOMAIN,
    });

    return refreshTokenResponseDto;
  }

  @Post('signout')
  @UseGuards(AuthGuard)
  async signout(
    @Res({ passthrough: true }) res: Response,
    @User() user: UserPayload,
  ) {
    await this.appAuthService.signOut(user.sub);
    res.clearCookie(cookieName('accessToken'), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      domain: process.env.DOMAIN,
    });
    res.clearCookie(cookieName('refreshToken'), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      domain: process.env.DOMAIN,
    });
    return true;
  }

  @Post('password-reset/request')
  requestPasswordReset(@Body() dto: RequestPasswordResetAuthAppDto) {
    return this.appAuthService.requestPasswordReset(dto);
  }

  @Post('password-reset/verify')
  verifyPasswordReset(@Body() dto: VerifyPasswordResetAuthAppDto) {
    return this.appAuthService.verifyPasswordReset(dto);
  }

  @Post('password-reset/complete')
  completePasswordReset(@Body() dto: CompletePasswordResetAuthAppDto) {
    return this.appAuthService.completePasswordReset(dto);
  }
}
