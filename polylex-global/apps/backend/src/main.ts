import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { configureBodyParsers } from './config/body-parser.config';
import { findUnsafeSecrets } from './config/secret-safety';

function setupSwagger(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('PolyLex Global API')
    .setDescription('Multilingual vocabulary learning platform API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  configureBodyParsers(app);

  // Behind nginx (host + container): trust only loopback/private hops so req.ip
  // is the real client IP for rate limiting and cannot be spoofed by a client
  // supplied X-Forwarded-For header.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  for (const problem of findUnsafeSecrets(process.env)) {
    console.error(`[Security] ${problem}`);
  }

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // ✅ CORS chuẩn cho Zalo Mini App
  app.enableCors({
    origin: (origin, cb) => {
      const allowedOrigins = [
        'http://localhost:3000',
        'http://localhost:5173',
        'http://localhost:4173',
        'https://vocafree.com',
        'https://www.vocafree.com',
        'https://mini.zalo.me',
        'https://h5.zdn.vn',
        'capacitor://localhost',
        'ionic://localhost',
        'http://localhost',
      ];

      // ✅ Zalo / mobile webview thường không có origin
      if (!origin) {
        return cb(null, true);
      }

      // ✅ Allow all Zalo domains (*.zdn.vn, *.zalo.me)
      if (origin.endsWith('.zdn.vn') || origin.endsWith('.zalo.me')) {
        return cb(null, true);
      }

      if (allowedOrigins.includes(origin)) {
        return cb(null, true);
      }

      return cb(new Error(`CORS blocked: ${origin}`));
    },

    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false, // ⚠️ QUAN TRỌNG: để false cho Zalo
  });

  // Swagger exposes the full API map, so it is off in production unless
  // SWAGGER_ENABLED=true is set explicitly.
  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') {
    setupSwagger(app);
  }

  const port = process.env.PORT ?? 3000;

  await app.listen(port);

  // ── Startup diagnostic log ───────────────────────────────────────────────
  const redisRaw = process.env.REDIS_URL ?? '';
  const redisSafe = redisRaw
    ? redisRaw.replace(/(:)[^@]+(@)/, '$1****$2') // hide password
    : '(not set)';
  console.log(`API running on http://localhost:${port}/api/v1`);
  console.log('[Boot] REDIS_URL      :', redisSafe);
  console.log('[Boot] DATABASE_URL   :', (process.env.DATABASE_URL ?? '(not set)').replace(/(:)[^@]+(@)/, '$1****$2'));
  console.log('[Boot] GOOGLE_TTS_ENABLED:', process.env.GOOGLE_TTS_ENABLED ?? 'false');
  console.log('[Boot] OPENAI_ENABLED :', process.env.OPENAI_ENABLED ?? 'false');
  console.log('[Boot] GEMINI_ENABLED :', process.env.GEMINI_ENABLED ?? 'false');
  console.log('[Boot] NODE_ENV       :', process.env.NODE_ENV ?? 'development');
  // ────────────────────────────────────────────────────────────────────────
}

bootstrap();