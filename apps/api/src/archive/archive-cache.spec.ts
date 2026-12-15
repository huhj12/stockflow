import 'reflect-metadata';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { ArchiveController } from './archive.controller';
import { ArchiveRepository } from './archive.repository';
import { ArchiveGuard, setupPrivateSwagger } from './archive-auth';
import { HealthModule } from '../health/health.module';
const password = 'fixture-cache-only-password-32-characters';
const runs = vi.fn(async () => [
  { id: '11111111-1111-4111-8111-111111111111', source: 'kis' },
]);
@Module({
  imports: [HealthModule],
  controllers: [ArchiveController],
  providers: [
    ArchiveGuard,
    {
      provide: ArchiveRepository,
      useValue: { runs, diagnosis: async () => undefined },
    },
  ],
})
class CacheTestModule {}
describe('private archive HTTP cache boundary', () => {
  let app: INestApplication, base: string;
  const headers = {
    Authorization:
      'Basic ' + Buffer.from('stockflow:' + password).toString('base64'),
  };
  beforeAll(async () => {
    vi.stubEnv('PRIVATE_API_PASSWORD', password);
    app = await NestFactory.create(CacheTestModule, { logger: false });
    app.setGlobalPrefix('api');
    setupPrivateSwagger(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });
  function expectPrivate(r: Response, status: number) {
    expect(r.status).toBe(status);
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(r.headers.get('cache-control')).toContain('private');
  }
  it('protects the collection list directly without a reverse proxy', async () => {
    const r = await fetch(base + '/api/archive/collection-runs', { headers });
    expectPrivate(r, 200);
    expect(await r.json()).toEqual([
      { id: '11111111-1111-4111-8111-111111111111', source: 'kis' },
    ]);
  });
  it.each([
    undefined,
    'Basic ' + Buffer.from('stockflow:wrong').toString('base64'),
  ])('prevents caching rejected credentials %#', async (authorization) => {
    const r = await fetch(base + '/api/archive/collection-runs', {
      headers: authorization ? { Authorization: authorization } : {},
    });
    expectPrivate(r, 401);
    expect(r.headers.get('www-authenticate')).toContain('Basic realm=');
  });
  it('prevents caching validation errors', async () =>
    expectPrivate(
      await fetch(base + '/api/archive/collection-runs/invalid/issues', {
        headers,
      }),
      400,
    ));
  it('prevents caching missing run responses', async () =>
    expectPrivate(
      await fetch(
        base +
          '/api/archive/collection-runs/11111111-1111-4111-8111-111111111111/issues',
        { headers },
      ),
      404,
    ));
  it('prevents caching repository failures without exposing the exception', async () => {
    runs.mockRejectedValueOnce(new Error('FIXTURE-DO-NOT-LEAK'));
    const r = await fetch(base + '/api/archive/collection-runs', { headers });
    expectPrivate(r, 500);
    expect(await r.text()).not.toContain('FIXTURE-DO-NOT-LEAK');
  });
  it('keeps Swagger authentication and no-store intact', async () => {
    const anonymous = await fetch(base + '/api/docs-json');
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('cache-control')).toContain('no-store');
    const allowed = await fetch(base + '/api/docs-json', { headers });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toContain('no-store');
  });
  it('does not apply the private guard policy to the public health endpoint', async () => {
    const r = await fetch(base + '/api/health');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBeNull();
    expect(r.headers.get('www-authenticate')).toBeNull();
  });
});
