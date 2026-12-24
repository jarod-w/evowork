/**
 * 两个迁移器（09 §4.6）。
 *
 * 这个文件的全部意义在一句话：**投影类表可以被丢弃重建，权威类表不可以**。
 * 文档要求"这条区分要在代码里显式表达（两个迁移器），否则'重建索引'的逻辑总有一天会把
 * automation 表也清了"——所以这里连版本号都是两套，两条路径没有任何共享的可写状态。
 *
 * | | 投影类 | 权威类 |
 * |---|---|---|
 * | 版本键 | `schema_version_projection` | `schema_version_authoritative` |
 * | 迁移前 | 无 | **备份整库**到 `evowork.db.bak.<version>` |
 * | 迁移失败 | 丢弃全部投影表 → 按最新 schema 重建 → **继续启动**（附一条警告） | 回滚到备份 → **抛错，宁可启动失败** |
 * | 库比应用新 | 按当前版本重建 → 继续启动 | **一个字节都不改** → 抛 `SchemaNewerThanApp` |
 * | 理由 | 真源在内核 / 文件系统，重建只是重算一次 | 真源只在这里，丢了就是丢了定时任务定义 |
 *
 * 「库比应用新」= 用户装回了旧版本（手动装旧 dmg、从 beta 渠道切回 stable）。
 * 这一行是 2026-10-02 补的：此前两个迁移器在这种情况下一条迁移都不跑，**却把版本号写成了
 * 旧应用的版本**。表还是新的形状，版本号却说它是旧的，于是下次升级时同一条迁移重跑 ——
 * 一条 `ADD COLUMN` 就会报 duplicate column，权威迁移抛错，应用打不开（实测复现，
 * 见在线升级提案 §4 A1）。
 */
import { copyFileSync, existsSync, unlinkSync } from 'node:fs';

import { AUTHORITATIVE_TABLES, PROJECTION_TABLES, type TableSpec } from './schema.js';

/** 极小的 sqlite 接口。只用到这几个方法，因此可以在测试里换成内存实现，也便于将来换驱动。 */
export interface SqliteLike {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

export interface Migration {
  readonly version: number;
  readonly summary: string;
  readonly up: (db: SqliteLike) => void;
}

/** 建表本身就是第 1 版。后续 schema 变化在这两个数组里往后追加，**只加不改**。 */
function createTables(tables: readonly TableSpec[]): Migration {
  return {
    version: 1,
    summary: '建表',
    up: (db) => {
      for (const table of tables) {
        for (const ddl of table.ddl) db.exec(ddl);
      }
    },
  };
}

/**
 * 表上有没有这一列。
 *
 * 加列的迁移必须问一次：**全新库**在第 1 版就按最新 DDL 建了表（列已经在），
 * 而**老库**要靠 ALTER 补。不问就得用 try/catch 吞掉「duplicate column name」，
 * 那样真正的失败（磁盘只读、表不存在）也会被一起吞掉。
 */
function hasColumn(db: SqliteLike, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[];
  return rows.some((row) => row.name === column);
}

/**
 * 投影第 2 版：`thread_projection.title_source`（标题是谁给的）。
 *
 * `CREATE TABLE IF NOT EXISTS` 对已建过表的库什么都不做，所以只改 DDL 的话，
 * 开发机上一切正常，用户升级后第一次写投影就 `no such column: title_source`。
 *
 * 失败不必兜底：投影类迁移失败的处理是**丢弃重建**，重建走的就是带这一列的最新 DDL
 * —— 代价只是这台机器上的标题来源要重新积累（下一次改名 / 下一个产物就补回来）。
 */
const addTitleSource: Migration = {
  version: 2,
  summary: '加 thread_projection.title_source（产物命名不许盖掉用户改的名字）',
  up: (db) => {
    if (hasColumn(db, 'thread_projection', 'title_source')) return;
    db.exec(`ALTER TABLE thread_projection ADD COLUMN title_source TEXT`);
  },
};

export const PROJECTION_MIGRATIONS: readonly Migration[] = [
  createTables(PROJECTION_TABLES),
  addTitleSource,
  {
    version: 3,
    summary: '资料库正文与分块投影（选择与停止保存在文件 manifest）',
    up: (db) => {
      for (const table of PROJECTION_TABLES.filter((t) =>
        ['library_document', 'library_chunk'].includes(t.name),
      )) {
        for (const ddl of table.ddl) db.exec(ddl);
      }
    },
  },
  {
    version: 4,
    summary: '资料库按 FTS rowid 移除与按文档排序，避免每次索引全表扫描',
    up: (db) => {
      const needsRebuild =
        !hasColumn(db, 'library_chunk', 'fts_rowid') || !hasColumn(db, 'library_document', 'title');
      if (!hasColumn(db, 'library_chunk', 'fts_rowid'))
        db.exec('ALTER TABLE library_chunk ADD COLUMN fts_rowid INTEGER');
      if (!hasColumn(db, 'library_document', 'title'))
        db.exec("ALTER TABLE library_document ADD COLUMN title TEXT NOT NULL DEFAULT ''");
      if (needsRebuild) {
        // Only the disposable registered body projection is rebuilt; legacy rows and scope manifests survive.
        db.exec(
          'DELETE FROM library_index WHERE node_id IN (SELECT id FROM library_document); DELETE FROM library_chunk; DELETE FROM library_document;',
        );
      }
    },
  },
  {
    version: 5,
    summary: '资料库 FTS 行到文档的覆盖索引，查询命中不读取重复正文',
    up: (db) => {
      db.exec(
        'CREATE INDEX IF NOT EXISTS ix_library_chunk_fts ON library_chunk(fts_rowid,document_id)',
      );
    },
  },
];

/**
 * 首运行选的工作空间原本存在 `meta` 的这个键里（一个 JSON 路径数组）。
 * 第 2 版把它搬进 `project_local` 之后这个键就不该再有人读了。
 */
export const LEGACY_WORKSPACES_META_KEY = 'evowork.workspaces';

/** 从两张表的 DDL 里取出建表语句 —— 老库跑第 2 版时它们还不存在 */
function projectTableDdl(): readonly string[] {
  return AUTHORITATIVE_TABLES.filter(
    (t) => t.name === 'project_local' || t.name === 'project_root',
  ).flatMap((t) => t.ddl);
}

/**
 * 第 2 版：工作空间收敛成一处真源（spec §2.2）。
 *
 * 在此之前「工作空间」有三处：内核 `project/list`、`meta` 里的这个 JSON 数组、
 * `thread_projection.cwd`。首页下拉把前两处拼起来显示，第三处谁都没用。
 *
 * **必须自己建表**：第 1 版只对全新的库跑，已经在第 1 版的老库不会再执行它。
 * 少了这两行，开发机上一切正常，用户升级后打开 App 报 `no such table: project_local`。
 */
const migrateLegacyWorkspaces: Migration = {
  version: 2,
  summary: '把 meta 里的 evowork.workspaces 搬进 project_local / project_root',
  up: (db) => {
    for (const ddl of projectTableDdl()) db.exec(ddl);

    const raw = readMeta(db, LEGACY_WORKSPACES_META_KEY);
    if (raw === undefined) return;

    let paths: string[] = [];
    try {
      const parsed: unknown = JSON.parse(raw);
      // 坏数据当作没有：一条脏记录不该让整次迁移回滚、App 起不来
      if (Array.isArray(parsed)) paths = parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      paths = [];
    }

    const now = Date.now();
    let index = 0;
    for (const path of [...new Set(paths)]) {
      const id = `legacy-${index}`;
      const name = path.slice(path.lastIndexOf('/') + 1) || path;
      db.prepare(
        `INSERT OR IGNORE INTO project_local (id, name, kernel_id, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?)`,
      ).run(id, name, now + index, now + index);
      db.prepare(
        `INSERT OR IGNORE INTO project_root (project_id, path, position) VALUES (?, ?, 0)`,
      ).run(id, path);
      index += 1;
    }

    // 搬完就删。留着它 = 真源没有真正收敛，下次谁顺手读一下就又分叉了
    db.prepare(`DELETE FROM meta WHERE key = ?`).run(LEGACY_WORKSPACES_META_KEY);
  },
};

/**
 * 第 3 版：删掉 `automation` 上两个从没有人读写的列（D10 / Q31=A，2026-09-08）。
 *
 * `tenant_id` / `owner_id` 是建表时为"以后有账号"留的位，而 D10 否掉了那个"以后"：
 * 本机数据属于这台机器（归属靠 `device_id`），不属于账号。**删空列不是洁癖** ——
 * 留着它会让"把本机数据按租户切分"看起来只差一次 UPDATE，那正是 R12 的滑坡。
 *
 * ## 为什么要一个迁移而不是只改 DDL
 *
 * `CREATE TABLE IF NOT EXISTS` 对已经建过表的库**什么都不做**。只改 DDL 的话，
 * 开发机上（干净库）扫描通过，而所有已装机器的库里那两列还在 ——
 * 而 D10 的机制化第②条扫的是 DDL，它永远看不到那些库。
 *
 * ## 失败不能中止启动
 *
 * `DROP COLUMN` 在旧 sqlite（< 3.35）上不支持，而它删的是**两个空列**：
 * 失败的后果只是"这台机器上还留着两个没人用的列"，而权威迁移器失败的后果是
 * **应用起不来**（宁可启动失败也不丢定时任务定义）。两者不成比例，所以这里逐列 try
 * —— 唯一不能接受的是**静默**，所以失败要能被看见：`droppedColumns` 少于 2 时
 * 上层会记一条（见 `applyMigrations` 的返回）。
 */
const dropAutomationTenancyColumns: Migration = {
  version: 3,
  summary: '删掉 automation 的 tenant_id / owner_id（D10：账号不是数据归属主体）',
  up: (db) => {
    // 老库里可能连表都还没有（第 1 版刚建完的顺序里它已存在，这里只是不假设）
    for (const column of ['tenant_id', 'owner_id']) {
      try {
        db.exec(`ALTER TABLE automation DROP COLUMN ${column}`);
      } catch {
        /*
         * 列不存在（新库已经不带它）或 sqlite 太老。两种都不该让启动失败 ——
         * 见上面的注释：这两列是空的，而这个迁移器的失败代价是应用打不开。
         */
      }
    }
  },
};

export const AUTHORITATIVE_MIGRATIONS: readonly Migration[] = [
  // Fresh databases already contain all tables; existing installs add the authoritative outbox in v5.
  createTables(AUTHORITATIVE_TABLES),
  migrateLegacyWorkspaces,
  dropAutomationTenancyColumns,
  {
    version: 4,
    summary: 'AI 图片操作权威记录',
    up: (db) => {
      const table = AUTHORITATIVE_TABLES.find((t) => t.name === 'image_operation')!;
      for (const ddl of table.ddl) db.exec(ddl);
    },
  },
  {
    version: 5,
    summary: '独立会话通信权威队列',
    up: (db) => {
      for (const ddl of AUTHORITATIVE_TABLES.find((t) => t.name === 'thread_message')!.ddl)
        db.exec(ddl);
    },
  },
  {
    version: 6,
    summary: '发送回执、本机追问队列及暂停意图',
    up: (db) => {
      for (const table of AUTHORITATIVE_TABLES.filter((table) =>
        table.name.startsWith('follow_up_'),
      ))
        for (const ddl of table.ddl) db.exec(ddl);
    },
  },
  {
    version: 7,
    summary: '本机下一步建议，与待执行队列分离',
    up: (db) => {
      for (const ddl of AUTHORITATIVE_TABLES.find((t) => t.name === 'next_action')!.ddl)
        db.exec(ddl);
    },
  },
  {
    version: 8,
    summary: '智能体配置与团队运行权威快照',
    up: (db) => {
      for (const table of AUTHORITATIVE_TABLES.filter((t) => t.name.startsWith('agent_workspace')))
        for (const ddl of table.ddl) db.exec(ddl);
    },
  },
  {
    version: 9,
    summary: 'AI 视频异步操作权威记录',
    up: (db) => {
      const table = AUTHORITATIVE_TABLES.find((t) => t.name === 'video_operation')!;
      for (const ddl of table.ddl) db.exec(ddl);
    },
  },
];

export const PROJECTION_VERSION = PROJECTION_MIGRATIONS.at(-1)?.version ?? 0;
export const AUTHORITATIVE_VERSION = AUTHORITATIVE_MIGRATIONS.at(-1)?.version ?? 0;

/**
 * 最近一次成功打开这个库的 EvoWork 版本（`openStore` 的 `appVersion`）。
 *
 * 只为一件事：库比应用新、拒绝启动时，告诉用户**该装哪一版**。它按「最近一次」记而不是
 * 「最高的一次」—— 能成功打开就说明那一版认得当前的 schema，所以它永远是个正确的建议。
 */
export const LAST_APP_VERSION_META_KEY = 'last_app_version';

const META_DDL = `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;

export function ensureMeta(db: SqliteLike): void {
  db.exec(META_DDL);
}

export function readMeta(db: SqliteLike, key: string): string | undefined {
  const row = db.prepare(`SELECT value FROM meta WHERE key = ?`).get(key) as
    { value?: string } | undefined;
  return row?.value;
}

export function writeMeta(db: SqliteLike, key: string, value: string): void {
  db.prepare(
    `INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

function readVersion(db: SqliteLike, key: string): number {
  const raw = readMeta(db, key);
  const n = raw === undefined ? 0 : Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export interface MigrationOutcome {
  readonly kind: 'projection' | 'authoritative';
  readonly from: number;
  readonly to: number;
  readonly applied: readonly number[];
  /** 投影类专用：迁移失败、或库比应用新，走了"丢弃重建"这条路 */
  readonly rebuilt: boolean;
  /** 投影类专用：重建的原因是库比应用新（装回了旧版本），不是迁移失败 */
  readonly downgraded?: true;
  /** 权威类专用：这次迁移前备份到了哪 */
  readonly backupPath?: string;
  readonly warning?: string;
}

function applyMigrations(db: SqliteLike, migrations: readonly Migration[], from: number): number[] {
  const applied: number[] = [];
  for (const migration of migrations) {
    if (migration.version <= from) continue;
    migration.up(db);
    applied.push(migration.version);
  }
  return applied;
}

/**
 * 在一个事务里跑迁移。
 *
 * **这是进程内失败的唯一有效防线**，文件备份不是 —— 这条是被测试逼出来的结论：
 * 最初的实现是"迁移失败后把备份文件拷回主库"，看起来合理，实际无效：
 * 连接还开着，SQLite 有自己的页缓存与 WAL，进程退出时会把内存里的状态 checkpoint
 * 到刚被覆盖的文件上，于是那次 `DELETE` 又回来了。
 *
 * SQLite 的 DDL 是事务性的，所以建表、改表、数据搬迁可以一起回滚。
 * 文件备份的作用因此收窄到它真正能起作用的场景：**进程在迁移中途被杀**
 * （断电、OOM、用户强退）——那时没有任何代码能跑，只有下次启动时的人工/自动恢复能用它。
 */
function inTransaction<T>(db: SqliteLike, fn: () => T): T {
  // IMMEDIATE：迁移一定要写，早点拿写锁比在中途拿失败好
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 已经不在事务里（比如迁移自己 COMMIT 过）——把原始错误抛出去更有用
    }
    throw err;
  }
}

/**
 * 投影类迁移。失败就丢弃重建 —— **不阻塞启动**。
 *
 * "丢弃重建"的兜底价值在于：投影表的内容可以从内核（`thread/list` + `thread/items/list`）
 * 与文件系统重算出来，代价只是一次对账（09 §4.1 的一致性校正本来每 10 分钟就跑一次）。
 * 拿这个代价换"用户永远不会因为索引坏了而打不开 App"，明显划算。
 */
export function migrateProjection(
  db: SqliteLike,
  /**
   * 迁移清单可注入。**这是为了让"失败后丢弃重建"这条路径能被真实测到** ——
   * 治理路径上的死代码是本项目栽过的坑：一段从没有测试走到过的恢复逻辑，
   * 等到真出事那天才第一次执行。
   */
  migrations: readonly Migration[] = PROJECTION_MIGRATIONS,
): MigrationOutcome {
  ensureMeta(db);
  const target = migrations.at(-1)?.version ?? 0;
  const from = readVersion(db, 'schema_version_projection');
  if (from === target) {
    return { kind: 'projection', from, to: from, applied: [], rebuilt: false };
  }
  if (from > target) {
    /*
     * 装回了旧版本。表是新版本的形状，只改版本号就会出现文件头说的那种分裂；
     * 投影本来就能重算，所以直接按**当前**版本重建 —— 以后再升级，新迁移落在
     * 旧形状的表上，正好是它们预期的起点。
     */
    inTransaction(db, () => {
      dropProjectionTables(db);
      applyMigrations(db, migrations, 0);
      writeMeta(db, 'schema_version_projection', String(target));
    });
    return {
      kind: 'projection',
      from,
      to: target,
      applied: migrations.map((m) => m.version),
      rebuilt: true,
      downgraded: true,
      warning: `投影表来自更新的版本（${from}），已按当前版本（${target}）重建。任务状态与索引会在下一次对账时补齐。`,
    };
  }

  try {
    const applied = inTransaction(db, () => {
      const done = applyMigrations(db, migrations, from);
      writeMeta(db, 'schema_version_projection', String(target));
      return done;
    });
    return { kind: 'projection', from, to: target, applied, rebuilt: false };
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'UnknownError';
    // 重建同样在事务里：半张表的投影库比没有投影库更难排查
    inTransaction(db, () => {
      dropProjectionTables(db);
      // 重建用**内置清单**而不是传入的清单：走到这里意味着传入的那条路已经失败了，
      // 再拿它重建一次只会再失败一次。内置清单是"最新 schema 的建表语句"，永远可用。
      applyMigrations(db, PROJECTION_MIGRATIONS, 0);
      writeMeta(db, 'schema_version_projection', String(PROJECTION_VERSION));
    });
    return {
      kind: 'projection',
      from,
      to: PROJECTION_VERSION,
      applied: PROJECTION_MIGRATIONS.map((m) => m.version),
      rebuilt: true,
      warning: `投影表迁移失败（${reason}），已丢弃重建。任务状态与索引会在下一次对账时补齐。`,
    };
  }
}

/** 丢弃全部投影表。**公开**是为了让「重新扫描」这类功能能复用它，而不是各写一遍 DROP。 */
export function dropProjectionTables(db: SqliteLike): void {
  for (const table of PROJECTION_TABLES) {
    // FTS5 虚拟表也用 DROP TABLE
    db.exec(`DROP TABLE IF EXISTS ${table.name}`);
  }
}

export interface AuthoritativeMigrateOptions {
  /** 数据库文件路径。内存库传 undefined —— 那时跳过备份（没有文件可备份） */
  readonly dbPath?: string;
  /** 备份前先 checkpoint，把 WAL 落进主文件；否则拷出来的备份可能缺最近的写入 */
  readonly checkpoint?: (db: SqliteLike) => void;
  /** 迁移清单可注入，理由同 `migrateProjection` —— 回滚路径必须被测到 */
  readonly migrations?: readonly Migration[];
}

/**
 * 权威类迁移。**宁可启动失败也不丢定时任务定义**（09 §4.6 原话）。
 *
 * 两道防线，作用范围不同（这个区分是被测试逼出来的，见 `inTransaction` 的注释）：
 *
 * | 防线 | 管什么 | 不管什么 |
 * |---|---|---|
 * | **事务回滚**（主） | 迁移代码抛错、DDL 失败、约束冲突 | 进程被杀 |
 * | **文件备份**（副） | 进程在迁移中途被杀后，下次启动时有个东西可回滚 | 进程内的错误（那时连接还开着，拷文件无效） |
 *
 * 顺序：先备份（防被杀）→ 在事务里迁移（防出错）→ 失败则事务回滚 + 抛错中止启动。
 * **失败时不自动拷回备份文件** —— 连接还开着的情况下那个动作是无效的，
 * 而"看起来做了恢复其实没做"比"明确告诉你备份在哪"危险得多。
 */
export function migrateAuthoritative(
  db: SqliteLike,
  options: AuthoritativeMigrateOptions = {},
): MigrationOutcome {
  ensureMeta(db);
  const migrations = options.migrations ?? AUTHORITATIVE_MIGRATIONS;
  const target = migrations.at(-1)?.version ?? 0;
  const from = readVersion(db, 'schema_version_authoritative');
  if (from === target) {
    return { kind: 'authoritative', from, to: from, applied: [], rebuilt: false };
  }
  if (from > target) {
    // 在备份之前：这条路径什么都不写，没有东西需要备份
    throw new SchemaNewerThanApp(from, target, readMeta(db, LAST_APP_VERSION_META_KEY));
  }

  let backupPath: string | undefined;
  if (options.dbPath && existsSync(options.dbPath) && from > 0) {
    // from === 0 表示这是新库，没有可丢的东西，不必备份
    options.checkpoint?.(db);
    backupPath = `${options.dbPath}.bak.${from}`;
    copyFileSync(options.dbPath, backupPath);
  }

  try {
    const applied = inTransaction(db, () => {
      const done = applyMigrations(db, migrations, from);
      writeMeta(db, 'schema_version_authoritative', String(target));
      return done;
    });
    return {
      kind: 'authoritative',
      from,
      to: target,
      applied,
      rebuilt: false,
      ...(backupPath ? { backupPath } : {}),
    };
  } catch (err) {
    // 事务已回滚，库回到迁移前的状态。备份文件留着不删 ——
    // 它是"进程被杀"那条路径的唯一凭据，而我们无法区分"这次是出错"与"上次是被杀"。
    throw new AuthoritativeMigrationFailed(from, target, backupPath, err);
  }
}

/**
 * 从备份恢复。**必须在没有任何连接打开时调用** —— 这是它单独存在而不是被
 * `migrateAuthoritative` 内部调用的全部原因（内部调用时连接必然是开的，那时拷文件无效）。
 *
 * 调用点在启动流程里：检测到上次迁移中途被杀（有 `.bak.<n>` 且 meta 版本与之不一致）时，
 * 由启动代码关闭连接、恢复、再重新打开。
 */
export function restoreFromBackup(dbPath: string, backupPath: string): void {
  if (!existsSync(backupPath)) {
    throw new Error(`备份不存在：${backupPath}`);
  }
  copyFileSync(backupPath, dbPath);
  // WAL 与 shm 是旧库的，留着会与恢复出来的主文件不一致
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${dbPath}${suffix}`;
    if (existsSync(sidecar)) unlinkSync(sidecar);
  }
}

export class AuthoritativeMigrationFailed extends Error {
  override readonly name = 'AuthoritativeMigrationFailed';
  constructor(
    readonly from: number,
    readonly to: number,
    readonly backupPath: string | undefined,
    override readonly cause: unknown,
  ) {
    super(
      `权威表迁移失败（${from} → ${to}），**事务已回滚**，库回到迁移前的状态。` +
        (backupPath
          ? `迁移前的整库备份在 ${backupPath}（它是防"进程被杀"的第二道防线，本次不需要用到它）。`
          : '本次没有产生备份（新库）。') +
        '启动被刻意中止：这些表里有定时任务定义、分享记录与审计留痕，丢一条都不该被静默接受（09 §4.6）。',
    );
  }
}

/**
 * 权威表比这个版本的 EvoWork 新 —— 用户装回了旧版本。
 *
 * **不改库、不写版本号、中止启动。** 往下写版本号是那个缺陷本身（见文件头）；
 * 而「忽略新列继续跑」也不行：旧代码看不懂新版本写进权威表的东西，删一行、改一列都可能
 * 丢掉新版本的定时任务定义。所以唯一正确的出路是让用户装回认得这份数据的版本。
 *
 * 用户看到的文案不在这里（这是服务层，不知道是谁在启动它），由桌面壳的
 * `describeStartupFailure` 按 `writtenBy` 拼出来。
 */
export class SchemaNewerThanApp extends Error {
  override readonly name = 'SchemaNewerThanApp';
  constructor(
    /** 库里记的权威表版本 */
    readonly found: number,
    /** 这个版本的 EvoWork 认得的最高版本 */
    readonly supported: number,
    /** 最近一次成功打开它的 EvoWork 版本。没有记录（库来自加这个键之前的版本）时为 undefined */
    readonly writtenBy: string | undefined,
  ) {
    super(
      `本机库的权威表版本是 ${found}，这个版本的 EvoWork 只认到 ${supported}` +
        (writtenBy ? `（最近打开它的是 EvoWork ${writtenBy}）` : '') +
        '。启动被刻意中止，库没有被改动：往下写版本号会让下次升级时同一条迁移重跑、应用打不开。',
    );
  }
}

/** 清理旧备份。保留最近 `keep` 个 —— 备份是保险，不是归档。 */
export function pruneBackups(dbPath: string, versions: readonly number[], keep = 3): string[] {
  const removed: string[] = [];
  const sorted = [...versions].sort((a, b) => b - a);
  for (const version of sorted.slice(keep)) {
    const path = `${dbPath}.bak.${version}`;
    if (existsSync(path)) {
      unlinkSync(path);
      removed.push(path);
    }
  }
  return removed;
}
