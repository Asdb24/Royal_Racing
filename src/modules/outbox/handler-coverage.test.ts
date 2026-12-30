import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { outboxKindEnum } from '@/db/schema';
import { createOutboxHandlers } from '@/modules/mail';
import { createSimulatorGateway } from '@/modules/payments';

describe('outbox handlers', () => {
  it('has a handler for every kind the database accepts', async () => {
    const handlers = createOutboxHandlers({
      db: await createTestDb(),
      mailer: { async send() {} },
      gateways: { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) },
      siteUrl: 'http://localhost:3000',
      verifySecret: 'v'.repeat(32),
      authSecret: 'a'.repeat(32),
    });
    const missing = outboxKindEnum.enumValues.filter((kind) => typeof handlers[kind] !== 'function');
    expect(missing).toEqual([]);
  });
});
