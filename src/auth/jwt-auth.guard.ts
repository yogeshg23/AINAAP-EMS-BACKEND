import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { AuthenticatedRequestUser } from './auth.types';

export interface AuthenticatedRequest {
  headers: { authorization?: string };
  user: AuthenticatedRequestUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authorization = request.headers.authorization;
    const [scheme, token] = authorization?.split(' ') ?? [];

    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('A bearer access token is required');
    }

    try {
      const payload = await this.jwtService.verifyAsync<{
        sub?: string;
        roles?: string[];
        impersonatedBy?: string;
      }>(token);
      if (!payload.sub || !Array.isArray(payload.roles)) {
        throw new UnauthorizedException('Invalid access token');
      }

      request.user = {
        uid: payload.sub,
        roles: payload.roles as AuthenticatedRequestUser['roles'],
        ...(payload.impersonatedBy
          ? { impersonatedBy: payload.impersonatedBy }
          : {}),
      };
      return true;
    } catch {
      throw new UnauthorizedException('The access token is invalid or expired');
    }
  }
}
