import { mkdtemp, mkdir, readFile, writeFile, realpath, symlink, rm, stat } from 'node:fs/promises';
import { join, parse, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, type Store } from '@evowork/store';
import { createTaskEnvironments, type TaskEnvironments } from '../src/main/task-environments.js';

let home: string;
let store: Store;
let environments: TaskEnvironments;
const roots = new Map<string, string>();
const linkDirectory = (target: string, path: string) =>
  symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'evowork-environment-')));
  store = openStore({ path: ':memory:' });
  roots.clear();
  environments = createTaskEnvironments({
    store,
    home,
    dataDir: join(home, '.evowork'),
    projectRoot: (id) => roots.get(id),
  });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

describe('任务环境的真实文件系统后果', () => {
  it('默认工作目录在尚未创建任务时已经存在，品牌 VI 和工作室可以直接写入', async () => {
    const view = environments.workingDirectory();
    expect(view).toEqual({ path: join(home, '.evowork', 'workspaces'), isDefault: true });
    expect((await stat(view.path)).isDirectory()).toBe(true);
  });

  it('修改无项目工作目录后新任务在新位置创建，重启、重试与旧任务保留原目录', async () => {
    const old = await environments.prepare('old');
    environments.bind('old-thread', old);
    const selected = join(home, '我的工作');
    await mkdir(selected);
    await environments.setWorkingDirectory(selected);
    const first = await environments.prepare('new');
    expect(first.cwd.startsWith(`${selected}${sep}`)).toBe(true);
    const restored = createTaskEnvironments({
      store,
      home,
      dataDir: join(home, '.evowork'),
      projectRoot: (id) => roots.get(id),
    });
    expect(restored.workingDirectory()).toEqual({ path: selected, isDefault: false });
    expect((await restored.prepare('new')).cwd).toBe(first.cwd);
    expect(restored.task('old-thread')?.cwd).toBe(old.cwd);
    roots.set('project', selected);
    const project = await restored.prepare('project-draft', 'project');
    expect(project.cwd).toBe(selected);
    expect(project.managed).toBe(false);
    await restored.setWorkingDirectory(null);
    expect(
      (await restored.prepare('default')).cwd.startsWith(
        `${join(home, '.evowork', 'workspaces')}${sep}`,
      ),
    ).toBe(true);
    expect((await restored.prepare('new')).cwd).toBe(first.cwd);
    await writeFile(join(selected, 'keep.txt'), '用户文件');
    restored.bind('new-thread', first);
    await restored.remove('new-thread');
    expect(await readFile(join(selected, 'keep.txt'), 'utf8')).toBe('用户文件');
  });

  it('工作目录设置拒绝过宽、内部和无效目录，失败不改变已保存选择', async () => {
    const selected = join(home, 'work');
    await mkdir(selected);
    await environments.setWorkingDirectory(selected);
    for (const invalid of [home, '/', join(home, '.evowork'), join(home, 'missing')]) {
      await expect(environments.setWorkingDirectory(invalid)).rejects.toThrow();
      expect(environments.workingDirectory().path).toBe(selected);
    }
    await rm(selected, { recursive: true });
    await expect(environments.prepare('missing-root')).rejects.toThrow();
  });

  it('自定义根目录被换成软链时拒绝创建，不把新任务写入软链目标', async () => {
    const selected = join(home, 'work');
    const outside = join(home, 'outside');
    await mkdir(selected);
    await mkdir(outside);
    await environments.setWorkingDirectory(selected);
    await rm(selected, { recursive: true });
    await linkDirectory(outside, selected);
    await expect(environments.prepare('replaced-root')).rejects.toThrow('工作目录已被替换');
  });

  it('覆盖应用数据位置时也不能选择内部目录作为自定义工作目录', async () => {
    const dataDir = join(home, 'app-data');
    await mkdir(join(dataDir, 'secrets'), { recursive: true });
    const overridden = createTaskEnvironments({
      store,
      home,
      dataDir,
      projectRoot: () => undefined,
    });
    await expect(overridden.setWorkingDirectory(dataDir)).rejects.toThrow('应用的数据目录');
    await expect(overridden.setWorkingDirectory(join(dataDir, 'secrets'))).rejects.toThrow(
      '应用的数据目录',
    );
  });

  it('丢弃未发送草稿清理未绑定环境，已绑定任务保留产物', async () => {
    const abandoned = await environments.prepare('draft-abandoned');
    await environments.discard('draft-abandoned');
    await expect(realpath(abandoned.cwd)).rejects.toThrow();
    const bound = await environments.prepare('draft-bound');
    environments.bind('thread-bound', bound);
    await writeFile(join(bound.cwd, 'output.txt'), '产物');
    await environments.discard('draft-bound');
    expect(await readFile(join(bound.cwd, 'output.txt'), 'utf8')).toBe('产物');
    expect((await environments.prepare('draft-bound')).threadId).toBe('thread-bound');
  });

  it('无项目首次发送创建独立目录；重试、宿主重建和续聊沿用同一目录', async () => {
    const first = await environments.prepare('draft-1');
    const second = await environments.prepare('draft-2');
    expect(first.cwd).not.toBe(second.cwd);
    expect(first.projectId).toBeNull();
    environments.bind('thread-1', first);
    await writeFile(join(first.cwd, 'result.txt'), '产物');
    const restored = createTaskEnvironments({
      store,
      home,
      dataDir: join(home, '.evowork'),
      projectRoot: (id) => roots.get(id),
    });
    expect((await restored.prepare('draft-1')).threadId).toBe('thread-1');
    expect(await readFile(join(restored.task('thread-1')!.cwd, 'result.txt'), 'utf8')).toBe('产物');
    await expect(restored.prepare('draft-1', 'another')).rejects.toThrow('任务已经创建');
  });
  it('草稿附件归入最终项目，引用和解析文件中的绝对资产路径同步更新', async () => {
    const draft = await environments.draftRoot('draft-1');
    await mkdir(join(draft, 'uploads', 'file'), { recursive: true });
    const source = join(draft, 'uploads', 'file', 'document.md');
    await writeFile(source, `![图](${join(draft, 'uploads', 'file', 'image.png')})`);
    const project = join(home, 'repo');
    await mkdir(project);
    roots.set('p1', project);
    const environment = await environments.prepare('draft-1', 'p1');
    const refs = await environments.references('draft-1', environment.cwd, [
      { type: 'mention', name: '附件', path: source },
    ]);
    const reference = refs[0]!;
    expect(reference.type).toBe('mention');
    if (reference.type !== 'mention') throw new Error('wrong reference');
    expect(reference.path.startsWith(project)).toBe(true);
    expect(await readFile(reference.path, 'utf8')).not.toContain(draft);
    expect(await readFile(source, 'utf8')).toContain(draft);
  });
  it('无法通过软链把附件复制进项目外；失败时源暂存保留', async () => {
    const draft = await environments.draftRoot('draft-1');
    await mkdir(join(draft, 'uploads'));
    const source = join(draft, 'uploads', 'file.md');
    await writeFile(source, '资料');
    const project = join(home, 'repo');
    const outside = join(home, 'outside');
    await mkdir(project);
    await mkdir(outside);
    await linkDirectory(outside, join(project, 'uploads'));
    await expect(
      environments.references('draft-1', project, [
        { type: 'mention', name: '资料', path: source },
      ]),
    ).rejects.toThrow('附件目录被替换');
    expect(await readFile(source, 'utf8')).toBe('资料');
  });
  it('任务目录被换成软链、home 和任意祖先、任意内部目录都拒绝', async () => {
    const environment = await environments.prepare('draft-1');
    await rm(environment.cwd, { recursive: true });
    await linkDirectory(home, environment.cwd);
    await expect(environments.validate(environment.cwd)).rejects.toThrow();
    await expect(environments.validate(home)).rejects.toThrow('范围过大');
    await expect(environments.validate(parse(home).root)).rejects.toThrow('范围过大');
    await mkdir(join(home, '.evowork', 'secrets'));
    await expect(environments.validate(join(home, '.evowork', 'secrets'))).rejects.toThrow(
      '应用的数据目录',
    );
  });
  it('删除托管任务清理附件和产物；项目任务不会删除项目文件', async () => {
    const environment = await environments.prepare('draft-1');
    environments.bind('thread-1', environment);
    await writeFile(join(environment.cwd, 'output.txt'), '产物');
    await environments.remove('thread-1');
    await expect(readFile(join(environment.cwd, 'output.txt'))).rejects.toThrow();
    const project = join(home, 'repo');
    await mkdir(project);
    roots.set('p1', project);
    const linked = await environments.prepare('draft-2', 'p1');
    environments.bind('thread-2', linked);
    await writeFile(join(project, 'output.txt'), '用户文件');
    await environments.remove('thread-2');
    expect(await readFile(join(project, 'output.txt'), 'utf8')).toBe('用户文件');
  });
});
