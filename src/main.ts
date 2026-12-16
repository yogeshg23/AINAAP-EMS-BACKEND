import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { join } from 'node:path';
import { static as serveStatic } from 'express';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);

      const allowedOrigins = [
        'https://ainaap-hrms.vercel.app',
        'http://localhost:3000',
        ...(process.env.CORS_ORIGINS ?? '').split(','),
      ]
        .map((value) => value.trim().replace(/\/$/, ''))
        .filter(Boolean);

      callback(null, allowedOrigins.includes(origin));
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Authorization,Content-Type',
    credentials: true,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('HRMS Backend API')
    .setDescription(
      'Authentication, employee onboarding and profiles, and leave management APIs.',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Paste the access token returned by login or onboarding.',
      },
      'access-token',
    )
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, swaggerDocument, {
    swaggerOptions: { persistAuthorization: true },
  });
  app.getHttpAdapter().getInstance().use('/uploads', serveStatic(join(process.cwd(), 'uploads')));

  await app.listen(process.env.PORT ?? 3001);
}

void bootstrap();
