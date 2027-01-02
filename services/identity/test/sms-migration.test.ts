import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import { ENTERPRISE_DDL, SMS_DDL } from '../src/enterprise/schema.js';
import { digest, transaction } from '../src/enterprise/db.js';

it.skipIf(!process.env.EVOWORK_TEST_PG)(
  '存量邮箱邀请、用户、席位、运营密文及防重放计数在增量升级中保持有效',
  async () => {
    const pool = new Pool({ connectionString: process.env.EVOWORK_TEST_PG! });
    const schema = 'sms_upgrade_' + randomBytes(6).toString('hex');
    try {
      await transaction(pool, async (db) => {
        await db.query('create schema ' + schema);
        await db.query('set local search_path=' + schema);
        await db.query(ENTERPRISE_DDL);
        const u = randomUUID(),
          t = randomUUID(),
          link = digest(randomUUID()),
          sealed = randomUUID();
        await db.query('insert into users(id,email) values($1,$2)', [u, 'old@example.org']);
        await db.query("insert into tenants(id,name) values($1,'历史企业')", [t]);
        await db.query(
          "insert into memberships(tenant_id,user_id,role,seat_assigned) values($1,$2,'admin',true)",
          [t, u],
        );
        await db.query(
          "insert into invitations(digest,user_id,tenant_id,expires_at) values($1,$2,$3,now()+interval '24 hours')",
          [link, u, t],
        );
        await db.query(
          "insert into platform_ops_users(id,email,password_hash,ops_role,otp_enc,last_counter) values('old','op@example.org','unused','super_ops',$1,77)",
          [sealed],
        );
        await db.query(SMS_DDL);
        expect(
          (
            await db.query(
              'select i.user_id,i.channel,i.state,i.first_admin,m.seat_assigned from invitations i join memberships m using(tenant_id,user_id) where digest=$1 and expires_at>now()',
              [link],
            )
          ).rows,
        ).toEqual([
          {
            user_id: u,
            channel: 'email',
            state: 'pending',
            first_admin: true,
            seat_assigned: true,
          },
        ]);
        expect(
          (await db.query('select otp_enc,last_counter,phone_verified_at from platform_ops_users'))
            .rows,
        ).toEqual([{ otp_enc: sealed, last_counter: '77', phone_verified_at: null }]);
        await db.query('drop schema ' + schema + ' cascade');
      });
    } finally {
      await pool.end();
    }
  },
);
