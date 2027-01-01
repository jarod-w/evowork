import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import aws4 from 'aws4';
import {
  customerRows,
  workbook,
  type Reply,
  type HistoryEntry,
  type ArchiveFile,
} from '@evowork/industrial-runtime';
import {
  has,
  visible,
  appFor,
  check,
  valid,
  document,
  text,
  version,
  type Document,
  type Context,
  type Content,
} from './domain.js';
import { transition } from './documents.js';

export async function taskList(c: Context): Promise<Reply> {
  const grants = c.a.grantedApps.filter((g) => has(c, g.appId)).map((g) => g.appId);
  const tasks = (
    await c.db.query(
      `select w.id,w.app_id app,w.status,w.owner_user_id owner,w.kind,d.group_id "groupId",d.line_no "lineNo",d.item_id item,case when w.id=d.id then d.status end "documentStatus",
 case when w.id=d.id then d.partner end partner,case when w.id=d.id then trim_scale(d.qty)::text end qty,
 i.unit,case when w.id=d.id then d.content_version end version,w.linked_doc_id doc,w.updated_at as date,
 case when w.source='manual' and d.source='agent' then 'agent' else w.source end as source
 from biz_work_records w left join biz_documents d on w.tenant_id=d.tenant_id and d.id=w.linked_doc_id
 left join biz_items i on i.tenant_id=d.tenant_id and i.id=d.item_id where w.tenant_id=$1 and (w.owner_user_id=$2 or $3 or w.department_id=any($4)) and w.app_id=any($5) order by w.updated_at desc`,
      [c.a.tenantId, c.a.userId, c.a.dataScope === 'all', c.a.departmentIds, grants],
    )
  ).rows;
  return { tasks };
}
export async function history(c: Context): Promise<Reply> {
  const rows = (
    await c.db.query<
      Document & {
        content: Content;
        v: number;
        date: string;
        decisions: string[];
        files: ArchiveFile[];
      }
    >(
      `select d.*,r.content,r.content_version v,coalesce(r.recorded_at,d.created_at) as date,
 array(select a.decision from biz_approvals a where a.tenant_id=r.tenant_id and a.doc_id=r.doc_id and a.content_version=r.content_version order by a.created_at) decisions,
 coalesce((select json_agg(json_build_object('id',f.id,'name',f.name,'size',f.size,'sha256',f.sha256,'delivered',f.delivered)) from biz_archives f where f.tenant_id=r.tenant_id and f.doc_id=r.doc_id and f.content_version=r.content_version and f.confirmed),'[]') files
 from biz_documents d join biz_revisions r on r.tenant_id=d.tenant_id and r.doc_id=d.id where d.tenant_id=$1 order by date desc,d.id,r.content_version desc`,
      [c.a.tenantId],
    )
  ).rows;
  const allowed = new Set(rows.filter((d) => visible(c, d)).map((d) => d.id));
  const entries: HistoryEntry[] = rows
    .filter((d) => allowed.has(d.id))
    .map((d) => {
      const { draft: r, result, comparison, reason, reductions } = d.content;
      return {
        id: d.id,
        kind: d.kind,
        version: d.v,
        status: d.v === d.content_version ? d.status : 'historical',
        app: appFor(d.kind),
        item: r.itemId,
        qty: r.qty,
        partner: r.partner,
        date: d.date,
        decisions: d.decisions,
        canUpload:
          c.cost &&
          !c.readonly &&
          has(c, appFor(d.kind), true) &&
          d.v === d.content_version &&
          !['cancelled', 'rejected'].includes(d.status),
        files: c.cost ? d.files : [],
        ...(d.group_id ? { groupId: d.group_id, lineNo: d.line_no! } : {}),
        ...(d.parent_id && allowed.has(d.parent_id) ? { parent: d.parent_id } : {}),
        ...(reason ? { reason } : {}),
        ...(d.content.book != null ? { book: d.content.book } : {}),
        ...(c.cost && d.content.countValue != null ? { countValue: d.content.countValue } : {}),
        ...(reductions
          ? {
              released: Object.fromEntries(
                Object.entries(reductions).filter(([id]) => allowed.has(id)),
              ),
            }
          : {}),
        ...(c.cost && d.kind !== 'stocktake'
          ? {
              price: r.price,
              taxPct: r.taxPct,
              ...(r.loss != null ? { loss: r.loss } : {}),
              ...(result?.canSubmit
                ? { cost: result.totalCost, margin: result.marginRatePct }
                : {}),
              ...(comparison ? { increase: comparison.priceIncreasePct } : {}),
            }
          : {}),
      };
    });
  return { history: entries };
}

export const archiveOps = ['archive_prepare', 'archive_ticket', 'archive_finish', 'archive_quote'];
function bucketRoot(value: string) {
  check(URL.canParse(value), '对象存储地址无效', 503);
  const root = new URL(value);
  check(
    root.protocol === 'https:' && !root.username && !root.password && !root.search && !root.hash,
    '对象存储须使用 HTTPS 存储桶地址',
    503,
  );
  return root;
}

function archiveStorage() {
  const base = process.env.EVOWORK_S3_BUCKET_URL,
    internal = process.env.EVOWORK_S3_INTERNAL_BUCKET_URL,
    accessKeyId = process.env.EVOWORK_S3_ACCESS_KEY_ID,
    secretAccessKey = process.env.EVOWORK_S3_SECRET_ACCESS_KEY,
    region = process.env.EVOWORK_S3_REGION;
  check(base && accessKeyId && secretAccessKey && region, '企业对象存储尚未配置', 503);
  const client = bucketRoot(base);
  // 未配置内网地址时沿用单地址部署。显式配置无效时禁止回落公网。
  const server = internal === undefined ? client : bucketRoot(internal);
  if (
    internal !== undefined &&
    [client, server].some((u) => u.hostname.endsWith('.aliyuncs.com'))
  ) {
    const suffix = '.s3.oss-' + region + '.aliyuncs.com';
    const bucket = client.hostname.slice(0, -suffix.length);
    check(
      client.hostname.endsWith(suffix) &&
        /^[a-z0-9-]+$/.test(bucket) &&
        server.hostname === bucket + '.s3.oss-' + region + '-internal.aliyuncs.com' &&
        client.pathname === '/' &&
        server.pathname === '/',
      '阿里云 OSS 请配置同一存储桶和地域的 S3 公网、内网地址',
      503,
    );
  }
  return { client, server, region, accessKeyId, secretAccessKey };
}

// SigV4 将 Host 纳入签名。签名前选定访问端，调用方不能通过请求参数指定目标。
function sign(
  target: 'client' | 'server',
  key: string,
  method: 'GET' | 'PUT',
  sha: string,
  size: number,
) {
  const storage = archiveStorage();
  const root = storage[target];
  const { region, accessKeyId, secretAccessKey } = storage;
  const headers: Record<string, string> =
    method === 'PUT'
      ? {
          'x-amz-checksum-sha256': Buffer.from(sha, 'hex').toString('base64'),
          'content-length': String(size),
        }
      : {};
  const signed = aws4.sign(
    {
      service: 's3',
      region,
      host: root.host,
      path: root.pathname.replace(/\/$/, '') + '/' + key + '?X-Amz-Expires=120',
      method,
      headers: { ...headers },
      signQuery: true,
    },
    { accessKeyId, secretAccessKey },
  );
  return { url: root.origin + signed.path, headers };
}
const fileSchema = z.strictObject({
  doc: text,
  version,
  name: text.regex(/^[^/\\]+\.(pdf|xlsx|csv|png|jpe?g)$/i),
  size: z
    .int()
    .min(1)
    .max(16 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
async function prepare(c: Context, p: z.infer<typeof fileSchema>, delivered: boolean) {
  const d = await document(c, p.doc);
  check(visible(c, d) && has(c, appFor(d.kind), true));
  check(
    d.content_version === p.version && !['cancelled', 'rejected'].includes(d.status),
    '单据已变化，请刷新',
    409,
  );
  const id = randomUUID(),
    key = `tenants/${c.a.tenantId}/${id}`;
  if (!delivered) archiveStorage();
  await c.db.query(
    'insert into biz_archives(id,doc_id,content_version,object_key,sha256,name,size,actor,delivered,confirmed) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)',
    [id, p.doc, p.version, key, p.sha256, p.name, p.size, c.a.userId, delivered],
  );
  return { key, file: { id, sha256: p.sha256, size: p.size, name: p.name } };
}
export async function archive(
  c: Context,
  op: string,
  input: Record<string, unknown>,
): Promise<Reply> {
  check(c.cost, '原始附件需要成本查看权限');
  if (op === 'archive_quote') {
    const { customer } = await transition(c, 'export', input);
    valid(customer);
    const bytes = workbook(customerRows(customer)),
      doc = customer.lines?.[0]?.number ?? customer.number;
    const d = await document(c, doc);
    const { file, key } = await prepare(
      c,
      {
        doc,
        version: d.content_version,
        name: '客户报价单.xlsx',
        size: bytes.byteLength,
        sha256: sha(bytes),
      },
      true,
    );
    const { url, headers } = sign('server', key, 'PUT', file.sha256, file.size);
    const r = await fetch(url, {
      method: 'PUT',
      headers,
      body: Buffer.from(bytes),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    check(r?.ok, '归档失败，请检查对象存储连接与写入权限', 502);
    return { file };
  }
  if (op === 'archive_prepare')
    return { file: (await prepare(c, fileSchema.parse(input), false)).file };
  const { id } = z.strictObject({ id: z.uuid() }).parse(input);
  const f = (
    await c.db.query('select * from biz_archives where tenant_id=$1 and id=$2', [c.a.tenantId, id])
  ).rows[0];
  check(f);
  const d = await document(c, f.doc_id);
  check(visible(c, d));
  if (!f.confirmed || op === 'archive_finish')
    check(
      !c.readonly &&
        !f.confirmed &&
        f.actor === c.a.userId &&
        has(c, appFor(d.kind), true) &&
        d.content_version === f.content_version &&
        !['cancelled', 'rejected'].includes(d.status),
    );
  const file = { id, name: f.name, size: f.size, sha256: f.sha256 };
  if (op === 'archive_ticket')
    return {
      file,
      ticket: sign('client', f.object_key, f.confirmed ? 'GET' : 'PUT', f.sha256, f.size),
    };
  const { url } = sign('server', f.object_key, 'GET', f.sha256, f.size);
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) }).catch(
    () => null,
  );
  check(
    res?.ok && Number(res.headers.get('content-length')) === f.size,
    '对象尚未上传或大小不匹配',
    409,
  );
  check(sha(new Uint8Array(await res.arrayBuffer())) === f.sha256, '附件校验失败', 409);
  await c.db.query('update biz_archives set confirmed=true where tenant_id=$1 and id=$2', [
    c.a.tenantId,
    id,
  ]);
  return { file };
}
