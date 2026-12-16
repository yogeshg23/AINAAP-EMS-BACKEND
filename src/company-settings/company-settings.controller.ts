import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CompanySettingsService,
  type UpdateCompanySettingsInput,
} from './company-settings.service';

const companyLogoDirectory = join(process.cwd(), 'uploads', 'company-logos');
mkdirSync(companyLogoDirectory, { recursive: true });

const companyLogoStorage = diskStorage({
  destination: companyLogoDirectory,
  filename: (_request, file, callback) => {
    const extension = extname(file.originalname).toLowerCase();
    callback(null, `${randomUUID()}${extension}`);
  },
});

@Controller('company-settings')
@UseGuards(JwtAuthGuard)
@ApiTags('Company settings')
@ApiBearerAuth('access-token')
export class CompanySettingsController {
  constructor(private readonly companySettings: CompanySettingsService) {}

  @Get('brand')
  @ApiOperation({ summary: 'Get workspace company name, tagline, and logo (authenticated)' })
  @ApiOkResponse({ description: 'Current workspace brand summary.' })
  getBrand() {
    return this.companySettings.getPublicBrand();
  }

  @Get()
  @ApiOperation({ summary: 'Get workspace company settings (admin or superadmin)' })
  @ApiOkResponse({ description: 'Current company settings configuration.' })
  getSettings(@Req() request: AuthenticatedRequest) {
    return this.companySettings.getSettings(request.user);
  }

  @Put()
  @ApiOperation({ summary: 'Update workspace company settings (superadmin)' })
  @ApiOkResponse({ description: 'Updated company settings configuration.' })
  replaceSettings(
    @Body() body: UpdateCompanySettingsInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.companySettings.updateSettings(body, request.user);
  }

  @Patch()
  @ApiOperation({ summary: 'Partially update workspace company settings (superadmin)' })
  @ApiOkResponse({ description: 'Updated company settings configuration.' })
  updateSettings(
    @Body() body: UpdateCompanySettingsInput,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.companySettings.updateSettings(body, request.user);
  }

  @Patch('logo')
  @UseInterceptors(
    FileInterceptor('logo', {
      storage: companyLogoStorage,
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_request, file, callback) => {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
          callback(new BadRequestException('Only JPG, PNG, and WebP images are allowed'), false);
          return;
        }
        callback(null, true);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload or replace the company workspace logo (superadmin)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        logo: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiOkResponse({ description: 'Updated company settings configuration.' })
  uploadLogo(
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.companySettings.uploadLogo(file, request.user);
  }

  @Delete('logo')
  @ApiOperation({ summary: 'Remove the uploaded company logo and restore default emblem (superadmin)' })
  @ApiOkResponse({ description: 'Updated company settings configuration.' })
  removeLogo(@Req() request: AuthenticatedRequest) {
    return this.companySettings.removeLogo(request.user);
  }
}
