import * as fs from 'node:fs';
import * as path from 'node:path';

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import jp = require('jsonpointer');

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

const spec = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'api/openapi/dist/openapi.json'), 'utf8')
);

const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);

function deref<T = any>(schema: T, root: any = spec): T {
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  if ((schema as any).$ref && typeof (schema as any).$ref === 'string') {
    const ref = (schema as any).$ref as string;
    if (ref.startsWith('#/')) {
      return deref(jp.get(root, ref.substring(1)), root);
    }
    return schema;
  }
  if (Array.isArray(schema)) {
    return schema.map((entry) => deref(entry, root)) as unknown as T;
  }

  const clone: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    clone[key] = deref(value, root);
  }
  return clone as T;
}

function getOperation(pathKey: string, method: HttpMethod): Record<string, any> {
  const operation = spec.paths?.[pathKey]?.[method];
  if (!operation) {
    throw new Error(`Operation not found: ${method.toUpperCase()} ${pathKey}`);
  }
  return operation;
}

function getRequestContent(
  pathKey: string,
  method: HttpMethod,
  contentType = 'application/json'
): Record<string, any> {
  const content = getOperation(pathKey, method)?.requestBody?.content?.[contentType];
  if (!content) {
    throw new Error(`Request content not found for ${method.toUpperCase()} ${pathKey} (${contentType})`);
  }
  return content;
}

function getResponseContent(
  pathKey: string,
  method: HttpMethod,
  status: string,
  contentType = 'application/json'
): Record<string, any> {
  const content = getOperation(pathKey, method)?.responses?.[status]?.content?.[contentType];
  if (!content) {
    throw new Error(
      `Response content not found for ${method.toUpperCase()} ${pathKey} ${status} (${contentType})`
    );
  }
  return content;
}

function getExampleValue(content: Record<string, any>, exampleKey?: string): unknown {
  if (exampleKey) {
    const value = content?.examples?.[exampleKey]?.value;
    if (value === undefined) {
      throw new Error(`Example "${exampleKey}" not found`);
    }
    return value;
  }

  if (content.example !== undefined) {
    return content.example;
  }

  const firstExample = Object.values<Record<string, any>>(content.examples || {})[0]?.value;
  if (firstExample === undefined) {
    throw new Error('No example found');
  }
  return firstExample;
}

function expectValidSchema(schema: unknown, payload: unknown, label: string): void {
  const validate = ajv.compile(deref(schema));
  const ok = validate(payload);
  if (!ok) {
    throw new Error(`${label} failed schema validation: ${JSON.stringify(validate.errors)}`);
  }
}

function getParameterSchema(
  pathKey: string,
  method: HttpMethod,
  name: string,
  location: 'query' | 'path' | 'header'
): unknown {
  const operation = getOperation(pathKey, method);
  const parameters = [...(spec.paths?.[pathKey]?.parameters || []), ...(operation.parameters || [])].map((entry) =>
    deref(entry)
  );
  const match = parameters.find(
    (parameter: Record<string, any>) => parameter?.name === name && parameter?.in === location
  );
  if (!match?.schema) {
    throw new Error(`Parameter schema not found: ${location} ${name} on ${method.toUpperCase()} ${pathKey}`);
  }
  return match.schema;
}

describe('critical request examples', () => {
  const cases: Array<{ label: string; pathKey: string; method: HttpMethod; exampleKey: string }> = [
    { label: 'email auth', pathKey: '/auth/email', method: 'post', exampleKey: 'login' },
    { label: 'password reset request', pathKey: '/auth/password/reset/request', method: 'post', exampleKey: 'request' },
    { label: 'post create', pathKey: '/posts', method: 'post', exampleKey: 'human' },
    { label: 'moderation flag', pathKey: '/flags', method: 'post', exampleKey: 'spam' },
    { label: 'moderation appeal', pathKey: '/appeals', method: 'post', exampleKey: 'standard' },
    {
      label: 'moderation appeal vote',
      pathKey: '/appeals/{appealId}/vote',
      method: 'post',
      exampleKey: 'overturn',
    },
    { label: 'privacy export', pathKey: '/privacy/requests', method: 'post', exampleKey: 'export' },
    {
      label: 'appeal adjudication',
      pathKey: '/admin/appeals/{appealId}/adjudications',
      method: 'post',
      exampleKey: 'uphold',
    },
  ];

  test.each(cases)('$label request stays schema-valid', ({ pathKey, method, exampleKey }) => {
    const content = getRequestContent(pathKey, method);
    expectValidSchema(content.schema, getExampleValue(content, exampleKey), `${method.toUpperCase()} ${pathKey}`);
  });
});

describe('critical response examples', () => {
  const cases: Array<{
    label: string;
    pathKey: string;
    method: HttpMethod;
    status: string;
    exampleKey: string;
  }> = [
    { label: 'email auth', pathKey: '/auth/email', method: 'post', status: '200', exampleKey: 'success' },
    { label: 'auth userinfo', pathKey: '/auth/userinfo', method: 'get', status: '200', exampleKey: 'authenticated' },
    { label: 'Free membership access', pathKey: '/subscription/status', method: 'get', status: '200', exampleKey: 'free' },
    { label: 'Premium membership access', pathKey: '/subscription/status', method: 'get', status: '200', exampleKey: 'premium' },
    { label: 'Black membership access', pathKey: '/subscription/status', method: 'get', status: '200', exampleKey: 'black' },
    { label: 'membership access unauthorized', pathKey: '/subscription/status', method: 'get', status: '401', exampleKey: 'unauthenticated' },
    { label: 'membership access unavailable', pathKey: '/subscription/status', method: 'get', status: '500', exampleKey: 'unavailable' },
    {
      label: 'password reset request',
      pathKey: '/auth/password/reset/request',
      method: 'post',
      status: '202',
      exampleKey: 'neutral',
    },
    { label: 'feed', pathKey: '/feed', method: 'get', status: '200', exampleKey: 'authenticated' },
    { label: 'post create', pathKey: '/posts', method: 'post', status: '201', exampleKey: 'published' },
    { label: 'moderation flag', pathKey: '/flags', method: 'post', status: '201', exampleKey: 'accepted' },
    {
      label: 'moderation appeal',
      pathKey: '/appeals',
      method: 'post',
      status: '200',
      exampleKey: 'created',
    },
    {
      label: 'moderation appeal vote',
      pathKey: '/appeals/{appealId}/vote',
      method: 'post',
      status: '200',
      exampleKey: 'recorded',
    },
    {
      label: 'privacy request accepted',
      pathKey: '/privacy/requests',
      method: 'post',
      status: '202',
      exampleKey: 'accepted',
    },
    {
      label: 'privacy request status',
      pathKey: '/privacy/requests',
      method: 'get',
      status: '200',
      exampleKey: 'processing',
    },
    {
      label: 'appeal adjudication',
      pathKey: '/admin/appeals/{appealId}/adjudications',
      method: 'post',
      status: '200',
      exampleKey: 'resolved',
    },
  ];

  test.each(cases)('$label response stays schema-valid', ({ pathKey, method, status, exampleKey }) => {
    const content = getResponseContent(pathKey, method, status);
    expectValidSchema(
      content.schema,
      getExampleValue(content, exampleKey),
      `${method.toUpperCase()} ${pathKey} ${status}`
    );
  });

  test('membership status exposes only the server-issued tier and feed entitlements', () => {
    const status = deref(getResponseContent('/subscription/status', 'get', '200').schema);
    expect(status.required).toEqual(['tier', 'entitlements']);
    expect(Object.keys(status.properties)).toEqual(['tier', 'entitlements']);
    expect(status.properties.tier.enum).toEqual(['free', 'premium', 'black']);

    const entitlements = status.properties.entitlements;
    expect(entitlements.required).toEqual(['maxCustomFeeds', 'newsBoardAccess']);
    expect(entitlements.properties.maxCustomFeeds.minimum).toBe(1);
    expect(entitlements.properties.maxCustomFeeds.maximum).toBe(3);
    expect(entitlements.properties.newsBoardAccess.enum).toEqual(['none', 'full']);
    const unavailable = deref(getResponseContent('/subscription/status', 'get', '500').schema);
    expect(unavailable.required).toEqual(['error', 'correlationId']);
    expect(unavailable.properties.error.enum).toEqual(['request_failed']);
  });
});

describe('critical parameter contracts', () => {
  test('private owner comment pages validate pending replies and reject foreign-body extras', () => {
    const content = getResponseContent('/users/me/comments', 'get', '200');
    const comment = {
      id: '0192c000-0000-7000-8000-000000000001',
      authorId: '0192c000-0000-7000-8000-000000000002',
      postId: '0192c000-0000-7000-8000-000000000003',
      parentId: '0192c000-0000-7000-8000-000000000004',
      depth: 1, body: 'Synthetic pending reply',
      declaredCreationMode: 'human', moderationState: 'under_review', deleted: false,
      createdAt: '2026-10-10T10:00:00Z', updatedAt: '2026-10-10T10:00:00Z',
    };
    const page = { items: [comment], nextCursor: null, correlationId: 'synthetic-request' };
    expectValidSchema(content.schema, page, 'GET /users/me/comments pending reply');
    const validate = ajv.compile(deref(content.schema));
    expect(validate({ ...page, items: [{ ...comment, parentBody: 'Foreign parent body' }] })).toBe(false);
    expect(validate({ ...page, items: [{ ...comment, moderationState: 'blocked' }] })).toBe(false);
    expect(validate({ ...page, items: [{ ...comment, deleted: true }] })).toBe(false);
    expectValidSchema(content.schema, { items: [], nextCursor: null }, 'GET /users/me/comments empty');
    expect(getOperation('/users/me/comments', 'get').security).toEqual([{ bearerAuth: [] }]);
  });
  test('feed query fixtures stay schema-valid', () => {
    expectValidSchema(getParameterSchema('/feed', 'get', 'cursor', 'query'), 'first', 'GET /feed cursor');
    expectValidSchema(getParameterSchema('/feed', 'get', 'limit', 'query'), 20, 'GET /feed limit');
  });

  test('company and report reviews use the guarded admin origin and preserve the report boundary', () => {
    const reviewedReports = '/admin/moderation/cases/{caseId}/reviewed-reports';
    for (const pathKey of ['/admin/companies', reviewedReports]) {
      expect(spec.paths[pathKey].servers).toEqual([{ url: 'https://admin.lythaus.co/api' }]);
      expect(getParameterSchema(pathKey, 'post', 'Origin', 'header')).toMatchObject({
        default: 'https://admin.lythaus.co',
      });
      const responses = getOperation(pathKey, 'post').responses;
      for (const status of ['403', '415']) {
        expect(deref(responses[status]).content['application/json'].schema).toBeDefined();
      }
    }
    const validate = ajv.compile(deref(getRequestContent(reviewedReports, 'post').schema));
    const decisionId = '01900000-0000-7000-8000-000000000010';
    expect(validate({ decisionId, through: '2026-10-10T10:00:00.123000Z' })).toBe(true);
    expect(validate({ decisionId, through: '2026-10-10T10:00:00.123Z' })).toBe(false);
  });

  test('every idempotent mutation documents the fail-closed conflict response', () => {
    const idempotentOperations: Array<{ pathKey: string; method: HttpMethod; operation: Record<string, any>; required: boolean }> = [];
    for (const [pathKey, pathItem] of Object.entries(spec.paths ?? {})) {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const operation = (pathItem as Record<string, any>)?.[method];
        if (!operation) continue;
        const idempotencyParameter = (operation.parameters ?? [])
          .map((parameter: unknown) => deref(parameter))
          .find((parameter: any) => parameter?.in === 'header' && parameter?.name === 'Idempotency-Key');
        if (idempotencyParameter) {
          idempotentOperations.push({ pathKey, method, operation, required: idempotencyParameter.required === true });
        }
      }
    }

    expect(idempotentOperations.length).toBeGreaterThanOrEqual(42);
    for (const { pathKey, method, operation, required } of idempotentOperations) {
      const conflict = deref(operation.responses?.['409']);
      expect(conflict?.content?.['application/json']?.schema).toBeDefined();
      if (pathKey === '/rewards/me/partner-links' && method === 'post') {
        // This endpoint uses transactional replay to avoid storing bearer codes.
        expect(required).toBe(true);
        const content = conflict.content['application/json'];
        expect(content.examples.pending.value).toEqual({ state: 'pending' });
        expectValidSchema(content.schema, { state: 'pending' }, 'Partner approval unavailable');
        expect(ajv.compile(deref(content.schema))({ state: 'pending', code: 'secret' })).toBe(false);
        continue;
      }
      const errors = Object.values(conflict?.content?.['application/json']?.examples ?? {})
        .map((example: any) => example?.value?.error);
      const supportMutation = operation.tags?.includes('SupportFeedback') || operation.tags?.includes('AdminSupportFeedback');
      expect(errors).toEqual(expect.arrayContaining([
        ...(supportMutation
          ? ['support_idempotency_conflict', 'support_revision_conflict', 'support_closed']
          : ['idempotency_key_conflict', 'idempotency_in_progress', 'idempotency_outcome_unknown']),
      ]));
    }

    for (const [pathKey, method] of [
      ['/users/me/region', 'put'],
      ['/users/me/retention', 'put'],
      ['/posts/{id}', 'put'],
      ['/posts/{id}', 'delete'],
      ['/appeals/{appealId}/vote', 'post'],
      ['/appeals/{appealId}/recuse', 'post'],
    ] as const) {
      const operation = idempotentOperations.find((candidate) => candidate.pathKey === pathKey && candidate.method === method);
      expect(operation?.required).toBe(true);
    }
  });
});
