import type { Producer } from 'kafkajs';
import { ConversationAudit } from './conversation-audit.js';

export function configuredAudit(env: NodeJS.ProcessEnv) {
  if (!env.EVOWORK_AUDIT_TENANTS) return undefined;
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error('Missing enterprise audit setting: ' + name);
    return value;
  };
  if (env.EVOWORK_UPSTREAM_BASE_URL || env.EVOWORK_AUTH_MODE !== 'hosted')
    throw new Error('Enterprise audit requires a terminating JWT gateway');
  const masterKey = Buffer.from(required('EVOWORK_AUDIT_KEY'), 'base64');
  const signingKey = Buffer.from(required('EVOWORK_AUDIT_SIGNING_KEY'), 'base64');
  const days = Number(required('EVOWORK_AUDIT_RETENTION_DAYS'));
  if (
    masterKey.length !== 32 ||
    signingKey.length !== 32 ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 3650
  )
    throw new Error('Invalid enterprise audit encryption key or retention');
  const tenants = env.EVOWORK_AUDIT_TENANTS.split(',').map((value) => value.trim());
  if (tenants.some((value) => !/^[a-zA-Z0-9_.:@-]{1,128}$/.test(value) || value === 'none'))
    throw new Error('Invalid enterprise audit tenant');
  const topic = required('EVOWORK_AUDIT_TOPIC');
  let ready: Promise<Producer> | undefined;
  async function connect() {
    const { default: kafkaJs } = await import('kafkajs');
    const kafka = new kafkaJs.Kafka({
      clientId: 'evowork-audit-producer',
      brokers: required('EVOWORK_AUDIT_BROKERS').split(','),
      ssl: true,
      logLevel: kafkaJs.logLevel.NOTHING,
      connectionTimeout: 3000,
      requestTimeout: 5000,
      retry: { retries: 2 },
      ...(env.EVOWORK_AUDIT_SASL_USER
        ? {
            sasl: {
              mechanism: 'scram-sha-512' as const,
              username: env.EVOWORK_AUDIT_SASL_USER,
              password: required('EVOWORK_AUDIT_SASL_PASSWORD'),
            },
          }
        : {}),
    });
    const producer = kafka.producer({
      idempotent: true,
      allowAutoTopicCreation: false,
      maxInFlightRequests: 1,
      retry: { retries: 2 },
    });
    await producer.connect();
    return producer;
  }
  return new ConversationAudit({
    publicPem: required('EVOWORK_JWT_PUBLIC_PEM'),
    masterKey,
    signingKey,
    days,
    tenants: new Set(tenants),
    keyVersion: required('EVOWORK_AUDIT_KEY_VERSION'),
    policy: required('EVOWORK_AUDIT_POLICY_VERSION'),
    async publish(key, record) {
      ready ??= connect().catch((err) => {
        ready = undefined;
        throw err;
      });
      const producer = await ready;
      await producer.send({
        topic,
        acks: -1,
        timeout: 5000,
        messages: [{ key, value: JSON.stringify(record) }],
      });
    },
  });
}
