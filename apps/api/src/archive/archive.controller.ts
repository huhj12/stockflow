import { diagnosisPage } from './collection-diagnostics';
import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBasicAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  isArchiveStockCode,
  ARCHIVE_CODE_PATTERN,
  ARCHIVE_COLLECTION_STATUSES,
  ARCHIVE_FAILURE_CATEGORIES,
  ARCHIVE_FAILURE_STAGES,
} from '@stockflow/shared';
import { ArchiveRepository } from './archive.repository';
import { ArchiveGuard } from './archive-auth';
import { closedDate, dateWindows, shiftDate, validDate } from './config';
function source(value: unknown): 'kis' | 'fixture' {
  if (value === undefined) return 'kis';
  if (value === 'kis' || value === 'fixture') return value;
  throw new BadRequestException('source must be kis or fixture');
}
function code(value: string) {
  if (!isArchiveStockCode(value))
    throw new BadRequestException(
      'code must contain six uppercase letters or digits',
    );
  return value;
}
const diagnosisSchema = {
  type: 'object',
  properties: {
    runId: { type: 'string', format: 'uuid' },
    source: { type: 'string', enum: ['kis'] },
    status: { type: 'string', enum: [...ARCHIVE_COLLECTION_STATUSES] },
    diagnosticsVersion: { type: 'integer', enum: [0, 3] },
    targetCount: { type: 'integer', minimum: 0 },
    legacyUnknown: {
      type: 'object',
      nullable: true,
      properties: {
        category: { type: 'string', enum: ['unknown'] },
        failedCodes: {
          type: 'array',
          items: { type: 'string', pattern: ARCHIVE_CODE_PATTERN },
        },
      },
    },
    total: { type: 'integer', minimum: 0 },
    nextCursor: { type: 'string', nullable: true },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: {
            type: 'string',
            nullable: true,
            pattern: ARCHIVE_CODE_PATTERN,
          },
          dateFrom: { type: 'string', format: 'date' },
          dateTo: { type: 'string', format: 'date' },
          category: { type: 'string', enum: [...ARCHIVE_FAILURE_CATEGORIES] },
          stage: { type: 'string', enum: [...ARCHIVE_FAILURE_STAGES] },
          attempts: { type: 'integer', minimum: 0, maximum: 3 },
          retryable: { type: 'boolean' },
          httpStatus: {
            type: 'integer',
            nullable: true,
            minimum: 100,
            maximum: 599,
          },
          observedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
};
const collectionRunSchema = {
  type: 'object' as const,
  properties: {
    status: {
      type: 'string',
      enum: [...ARCHIVE_COLLECTION_STATUSES],
    },
    dateFrom: { type: 'string', format: 'date' },
    dateTo: { type: 'string', format: 'date' },
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { type: 'string', format: 'date-time', nullable: true },
    attempted: { type: 'integer', minimum: 0 },
    succeeded: { type: 'integer', minimum: 0 },
    rowsWritten: { type: 'integer', minimum: 0 },
    failedCount: { type: 'integer', minimum: 0 },
  },
};
const candleSchema = {
  type: 'object' as const,
  properties: {
    date: { type: 'string', format: 'date' },
    open: { type: 'integer' },
    high: { type: 'integer' },
    low: { type: 'integer' },
    close: { type: 'integer' },
    volume: { type: 'integer' },
    collectedAt: { type: 'string', format: 'date-time' },
  },
};
const catalogStockSchema = {
  type: 'object',
  properties: {
    code: { type: 'string', example: '005930' },
    name: { type: 'string' },
    market: { type: 'string', enum: ['KOSPI', 'KOSDAQ'] },
    sector: { type: 'string' },
    metadataSource: { type: 'string' },
    metadataUpdatedAt: { type: 'string', format: 'date-time' },
    masterAsOf: { type: 'string', format: 'date', nullable: true },
    storedCandleCount: { type: 'integer' },
    firstTradeDate: {
      type: 'string',
      format: 'date',
      nullable: true,
    },
    lastTradeDate: { type: 'string', format: 'date', nullable: true },
  },
};
@ApiTags('Private database archive')
@ApiBasicAuth()
@ApiResponse({
  status: 401,
  description: 'Private archive authentication required',
})
@ApiResponse({
  status: 400,
  description: 'Invalid code, query, source or date range',
})
@UseGuards(ArchiveGuard)
@Controller('archive')
export class ArchiveController {
  constructor(
    @Inject(ArchiveRepository) private readonly repo: ArchiveRepository,
  ) {}
  @Get('stocks')
  @ApiOperation({
    summary: 'DB 등록 종목 검색·코드 커서 페이지·저장 일봉 범위',
  })
  @ApiQuery({ name: 'query', required: false, type: String, maxLength: 100 })
  @ApiQuery({ name: 'market', required: false, enum: ['KOSPI', 'KOSDAQ'] })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: catalogStockSchema,
        },
        total: { type: 'integer' },
        limit: { type: 'integer' },
        nextCursor: { type: 'string', nullable: true },
        scope: { type: 'string', enum: ['stored-catalog'] },
        source: { type: 'string', enum: ['kis', 'fixture'] },
      },
    },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({
    name: 'after',
    required: false,
    type: String,
    pattern: ARCHIVE_CODE_PATTERN,
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis', 'fixture'] })
  stocks(
    @Query('query') query: unknown,
    @Query('market') market: unknown,
    @Query('limit') limit: unknown,
    @Query('after') after: unknown,
    @Query('source') inputSource: unknown,
  ) {
    if (
      query !== undefined &&
      (typeof query !== 'string' || query.length > 100)
    )
      throw new BadRequestException('query must be at most 100 characters');
    if (market !== undefined && market !== 'KOSPI' && market !== 'KOSDAQ')
      throw new BadRequestException('Invalid market');
    if (
      limit !== undefined &&
      (typeof limit !== 'string' || !/^([1-9][0-9]?|100)$/.test(limit))
    )
      throw new BadRequestException('limit must be an integer from 1 to 100');
    if (after !== undefined && !isArchiveStockCode(after))
      throw new BadRequestException('Invalid after code');
    return this.repo.stocks(
      typeof query === 'string' ? query.trim() : '',
      market,
      limit === undefined ? 50 : Number(limit),
      after as string | undefined,
      source(inputSource),
    );
  }
  @Get('stocks/:code')
  @ApiResponse({ status: 200, schema: catalogStockSchema })
  @ApiOperation({ summary: 'DB 등록 종목 메타데이터와 저장 범위 조회' })
  @ApiParam({
    name: 'code',
    schema: { type: 'string', pattern: ARCHIVE_CODE_PATTERN },
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis', 'fixture'] })
  @ApiResponse({ status: 404, description: 'Stock not registered' })
  async stock(
    @Param('code') input: string,
    @Query('source') inputSource: unknown,
  ) {
    const row = await this.repo.stock(code(input), source(inputSource));
    if (!row) throw new NotFoundException('Stock not registered');
    return row;
  }
  @Get('stocks/:code/candles')
  @ApiOperation({
    summary: 'DB 일봉 조회 (KRX·원주가·날짜 오름차순)',
    description:
      'source=kis와 source=fixture는 섞지 않습니다. 최대 366일 구간입니다.',
  })
  @ApiParam({
    name: 'code',
    example: '005930',
    schema: { type: 'string', pattern: ARCHIVE_CODE_PATTERN },
  })
  @ApiQuery({
    name: 'from',
    required: false,
    type: String,
    example: '2026-11-01',
  })
  @ApiQuery({
    name: 'to',
    required: false,
    type: String,
    example: '2026-11-24',
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis', 'fixture'] })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        source: { type: 'string' },
        exchange: { type: 'string', example: 'KRX' },
        adjusted: { type: 'boolean' },
        items: { type: 'array', items: candleSchema },
        total: { type: 'integer' },
      },
    },
  })
  async candles(
    @Param('code') input: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
    @Query('source') inputSource: unknown,
  ) {
    const stockCode = code(input);
    const end = to === undefined ? closedDate() : to;
    if (!validDate(end)) throw new BadRequestException('Invalid to date');
    const start = from === undefined ? shiftDate(end, -89) : from;
    if (!validDate(start)) throw new BadRequestException('Invalid from date');
    try {
      dateWindows(start, end);
    } catch {
      throw new BadRequestException('Invalid date range (maximum 366 days)');
    }
    const provider = source(inputSource);
    const items = await this.repo.candles(stockCode, start, end, provider);
    return {
      code: stockCode,
      source: provider,
      exchange: 'KRX',
      adjusted: false,
      items,
      total: items.length,
    };
  }
  @Get('stocks/:code/quote')
  @ApiOperation({ summary: '최신 저장 일봉 종가 조회 (실시간 현재가 아님)' })
  @ApiParam({
    name: 'code',
    example: '005930',
    schema: { type: 'string', pattern: ARCHIVE_CODE_PATTERN },
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis', 'fixture'] })
  @ApiResponse({ status: 404, description: 'No stored daily close' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        source: { type: 'string' },
        exchange: { type: 'string' },
        kind: { type: 'string', example: 'daily-close' },
        date: { type: 'string', format: 'date' },
        close: { type: 'integer' },
        volume: { type: 'integer' },
        collectedAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  async quote(
    @Param('code') input: string,
    @Query('source') inputSource: unknown,
  ) {
    const stockCode = code(input);
    const provider = source(inputSource);
    const row = await this.repo.latest(stockCode, provider);
    if (!row) throw new NotFoundException('No stored daily close');
    return {
      code: stockCode,
      source: provider,
      exchange: 'KRX',
      kind: 'daily-close',
      ...row,
    };
  }
  @Get('collection-status')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      '개인 KIS 수집 기록과 DB 전체 저장 기준일 (실시간·거래일 누락 판정 아님)',
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis'] })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        source: { type: 'string', enum: ['kis'] },
        exchange: { type: 'string', enum: ['KRX'] },
        adjusted: { type: 'boolean', enum: [false] },
        scope: { type: 'string', enum: ['stored-archive'] },
        checkedAt: { type: 'string', format: 'date-time' },
        latestRun: { ...collectionRunSchema, nullable: true },
        lastSuccessfulRun: { ...collectionRunSchema, nullable: true },
        latestStoredDate: { type: 'string', format: 'date', nullable: true },
        lastCollectedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
        },
      },
    },
  })
  collectionStatus(@Query('source') inputSource: unknown) {
    if (source(inputSource) !== 'kis')
      throw new BadRequestException('Collection status supports kis only');
    return this.repo.collectionStatus();
  }
  @Get('collection-runs/:id/issues')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'KIS 실행의 실패 진단 페이지 (과거 실행은 unknown, 원문 없음)',
  })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({
    name: 'after',
    required: false,
    type: String,
    description: '응답 nextCursor의 십진수 문자열',
  })
  @ApiResponse({ status: 404, description: 'KIS 실행 기록 없음' })
  @ApiResponse({
    status: 200,
    description:
      '진단 페이지. diagnosticsVersion=0이면 legacyUnknown, 새 기록은 분류·단계·횟수·요청 구간만 제공',
    schema: diagnosisSchema,
  })
  async issues(
    @Param('id') id: unknown,
    @Query('limit') limit: unknown,
    @Query('after') after: unknown,
  ) {
    let page;
    try {
      page = diagnosisPage(id, limit, after);
    } catch {
      throw new BadRequestException('Invalid diagnosis page');
    }
    const result = await this.repo.diagnosis(page.id, page.limit, page.after);
    if (!result) throw new NotFoundException('KIS collection run not found');
    return result;
  }
  @Get('collection-runs/:id/targets')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'KIS 실행의 시작 시 대상 스냅샷 (과거 실행은 available=false)',
  })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiQuery({
    name: 'after',
    required: false,
    type: String,
    pattern: ARCHIVE_CODE_PATTERN,
  })
  @ApiResponse({ status: 404, description: 'KIS 실행 기록 없음' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'object',
      properties: {
        runId: { type: 'string', format: 'uuid' },
        available: { type: 'boolean' },
        items: {
          type: 'array',
          items: { type: 'string', pattern: ARCHIVE_CODE_PATTERN },
        },
        total: { type: 'integer' },
        nextCursor: { type: 'string', nullable: true },
      },
    },
  })
  async targets(
    @Param('id') id: unknown,
    @Query('limit') limit: unknown,
    @Query('after') after: unknown,
  ) {
    let page;
    try {
      page = diagnosisPage(id, limit, after, true);
    } catch {
      throw new BadRequestException('Invalid target page');
    }
    const result = await this.repo.targets(page.id, page.limit, page.after);
    if (!result) throw new NotFoundException('KIS collection run not found');
    return result;
  }
  @Get('collection-runs')
  @ApiOperation({ summary: '최근 수집 실행 50건 확인 (개인 관리자)' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          source: { type: 'string' },
          status: { type: 'string' },
          date_from: { type: 'string', format: 'date' },
          date_to: { type: 'string', format: 'date' },
          attempted: { type: 'integer' },
          succeeded: { type: 'integer' },
          rows_written: { type: 'integer' },
          failure_codes: { type: 'array', items: { type: 'string' } },
          failedCount: { type: 'integer', minimum: 0 },
        },
      },
    },
  })
  @ApiQuery({ name: 'source', required: false, enum: ['kis', 'fixture'] })
  runs(@Query('source') inputSource: unknown) {
    return this.repo.runs(
      inputSource === undefined ? undefined : source(inputSource),
    );
  }
}
