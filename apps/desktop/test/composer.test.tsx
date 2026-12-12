/**
 * Composer（03 §4）。
 *
 * 这组测试盯的是**做错了会让用户丢东西或被骗**的地方，不是"输入框能不能打字"：
 * `/` 的行首约束、解析中禁止发送、附件发送内容提示、Q45 审批三档、
 * 未接通的权限选择器不得出现、模型不可用时不静默降级。
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  AUTO_REVIEW_UNAVAILABLE_REASON,
  Composer,
  COMPOSER_PLACEHOLDER,
  FULL_ACCESS_CONFIRM,
  composerModeOptions,
  detectTrigger,
  uploadMentionCandidates,
  parsingCount,
  UNADDED_ATTACHMENT_BLOCKS_SEND,
  type ComposerProps,
} from '../src/renderer/components/composer.js';

type Over = Partial<ComposerProps>;

/** 受控包装：Composer 是受控组件，测输入行为必须有个真的 state 在外面。 */
function Harness({ over, onSend }: { over?: Over | undefined; onSend?: (() => void) | undefined }) {
  const [value, setValue] = useState(over?.value ?? '');
  return (
    <Composer
      {...over}
      value={value}
      onChange={(next) => {
        setValue(next);
        over?.onChange?.(next);
      }}
      onSend={onSend ?? (() => {})}
    />
  );
}

function renderComposer(over: Over = {}, onSend?: () => void) {
  return render(<Harness over={over} onSend={onSend} />);
}

function type(text: string) {
  const box = screen.getByLabelText('需求输入');
  fireEvent.change(box, { target: { value: text, selectionStart: text.length } });
  return box;
}

describe('触发补全（03 §4.2 / §4.3）', () => {
  it('SKILL.md 附件提供显式全局安装，普通附件和未就绪附件不提供', () => {
    const install = vi.fn();
    renderComposer({
      onInstallAttachmentSkill: install,
      attachments: [
        { id: 'skill', name: 'SKILL.MD', kind: 'document', state: 'ready', sizeLabel: '1 KB' },
        { id: 'note', name: 'notes.md', kind: 'document', state: 'ready', sizeLabel: '1 KB' },
        { id: 'failed', name: 'SKILL.md', kind: 'document', state: 'failed', sizeLabel: '未添加' },
      ],
    });
    expect(install).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole('button', { name: '安装为全局技能' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(install).toHaveBeenCalledWith('skill');
  });
  it('`@` 在开头、空白和中文后面都触发', () => {
    expect(detectTrigger('看一下 @Q3', 9)?.kind).toBe('@');
    expect(detectTrigger('@', 1)).toEqual({ kind: '@', start: 0, query: '' });
    expect(detectTrigger('请看@报告', 5)).toEqual({ kind: '@', start: 2, query: '报告' });
  });

  it('**邮箱里的 `@` 不触发** —— 否则输入 `jarod@foo.com` 会拿 `foo.com` 去搜文件', () => {
    expect(detectTrigger('发给 jarod@foo.com', 16)).toBeNull();
    expect(detectTrigger('a.b+c@x', 7)).toBeNull();
  });

  it('`@` 的查询里可以带 `/`，打到子目录时菜单不断', () => {
    expect(detectTrigger('看 @src/app', 10)).toEqual({ kind: '@', start: 2, query: 'src/app' });
  });

  it('`$` 不再弹出菜单 —— `$100` 这类金额不该去过滤技能', () => {
    expect(detectTrigger('请用 $pres', 8)).toBeNull();
    expect(detectTrigger('预算 $100', 7)).toBeNull();
  });

  it('**`/` 只在行首触发** —— 否则 `~/work/a.md` 里的斜杠会弹菜单', () => {
    expect(detectTrigger('/ppt', 4)?.kind).toBe('/');
    expect(detectTrigger('读一下\n/表格', 7)?.kind).toBe('/');
    expect(detectTrigger('~/work/a.md', 11)).toBeNull();
    expect(detectTrigger('见 /tmp/x', 9)).toBeNull();
  });

  it('空格与换行会终止触发（打完一个词就不再是补全上下文）', () => {
    expect(detectTrigger('@Q3 报表', 6)).toBeNull();
    // 中文输入里常见的全角空格、制表符同样算词边界
    expect(detectTrigger('@Q3\u3000报表', 6)).toBeNull();
    expect(detectTrigger('@Q3\t报表', 6)).toBeNull();
  });

  it('`@` 候选按类别分组，选中后插入到输入框', () => {
    const onChange = vi.fn();
    renderComposer({
      onChange,
      mentionCandidates: [
        { id: 'f1', label: 'Q3.xlsx', category: 'file', insertAs: 'mention' },
        { id: 's1', label: 'presentations', category: 'skill', insertAs: 'skill' },
      ],
    });
    type('@Q3');
    fireEvent.click(screen.getByRole('option', { name: /Q3.xlsx/ }));
    expect(onChange).toHaveBeenLastCalledWith('@Q3.xlsx ');
  });

  it('补全使用 combobox/listbox 语义，方向键同步读屏高亮项', () => {
    renderComposer({
      mentionCandidates: [
        { id: 'f1', label: 'Q3.xlsx', category: 'file', insertAs: 'mention' },
        { id: 'l1', label: 'Q3 纪要', category: 'library', insertAs: 'mention' },
      ],
    });
    const box = type('@Q3');
    const listbox = screen.getByRole('listbox', { name: '引用候选' });
    const options = screen.getAllByRole('option');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    expect(box.getAttribute('aria-controls')).toBe(listbox.id);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(options[1]?.id);
  });

  it('`@` 查询优先展示前缀命中，并保持同分候选原有顺序', () => {
    renderComposer({
      mentionCandidates: [
        { id: 'f1', label: 'my report.xlsx', category: 'file', insertAs: 'mention' },
        { id: 'f2', label: 'report-final.xlsx', category: 'file', insertAs: 'mention' },
        { id: 'f3', label: 'report-old.xlsx', category: 'file', insertAs: 'mention' },
      ],
    });
    type('@report');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringContaining('report-final.xlsx'),
      expect.stringContaining('report-old.xlsx'),
      expect.stringContaining('my report.xlsx'),
    ]);
  });

  it('`@` 只引用上下文，不列技能（技能只从 `/` 选，每个技能一个入口）', () => {
    renderComposer({
      mentionCandidates: [
        { id: 'f1', label: 'presentations.md', category: 'file', insertAs: 'mention' },
        { id: 's1', label: 'presentations', category: 'skill', insertAs: 'skill' },
      ],
    });
    type('@pres');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: /presentations\.md/ })).toBeTruthy();
  });

  it('输入 `$` 不弹菜单', () => {
    renderComposer({
      mentionCandidates: [
        { id: 's1', label: 'presentations', category: 'skill', insertAs: 'skill' },
      ],
    });
    type('$pres');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('**输入法组字时的回车不选补全、不发送** —— 否则拼音上屏会被当成选择或发送', () => {
    const onChange = vi.fn();
    const onSend = vi.fn();
    renderComposer(
      {
        onChange,
        mentionCandidates: [{ id: 'f1', label: 'zhou.md', category: 'file', insertAs: 'mention' }],
      },
      onSend,
    );
    const box = type('@zhou');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box, { key: 'ArrowDown', keyCode: 229 });
    expect(onChange).toHaveBeenLastCalledWith('@zhou');
    expect(screen.getByRole('listbox', { name: '引用候选' })).toBeTruthy();

    type('周报');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('输入法组字时的 Esc 不中断运行中的任务', () => {
    const onInterrupt = vi.fn();
    renderComposer({ runState: 'running', onInterrupt });
    const box = type('zhou');
    fireEvent.keyDown(box, { key: 'Escape', isComposing: true });
    expect(onInterrupt).not.toHaveBeenCalled();
  });

  it('`/` 本地指令选中即执行，不作为提示词插入输入框', () => {
    const onRunLocalCommand = vi.fn();
    const onChange = vi.fn();
    renderComposer({
      onChange,
      onRunLocalCommand,
      slashCommands: [
        { id: 'ppt', label: 'ppt', kind: 'skill' },
        { id: 'clear', label: '清空', kind: 'local' },
      ],
    });
    type('/清');
    expect(screen.getByText('本地指令 · 选中即执行，不发送给模型')).toBeTruthy();

    fireEvent.click(screen.getByRole('option', { name: /清空/ }));
    expect(onRunLocalCommand).toHaveBeenCalledWith('clear');
    // 触发文本被清掉，而不是把 `/清空` 当提示词发出去
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('`/` 同时提供本地指令和技能，技能按内部名搜索并保留绑定', () => {
    const onInsertReference = vi.fn();
    const onRunLocalCommand = vi.fn();
    const onSend = vi.fn();
    renderComposer(
      {
        onInsertReference,
        onRunLocalCommand,
        slashCommands: Array.from({ length: 8 }, (_, index) => ({
          id: `local-${index}`,
          label: `本地指令${index}`,
          kind: 'local' as const,
        })),
        mentionCandidates: [
          { id: 'file', label: 'presentations.md', category: 'file', insertAs: 'mention' },
          {
            id: 'ppt',
            label: '演示文稿',
            name: 'presentations',
            category: 'skill',
            insertAs: 'skill',
            path: '/skills/presentations/SKILL.md',
          },
        ],
      },
      onSend,
    );
    const box = type('/');
    expect(screen.getByRole('listbox', { name: '指令与技能候选' })).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(9);
    expect(screen.queryByRole('option', { name: /presentations\.md/ })).toBeNull();
    type('/pres');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box).toHaveProperty('value', '/演示文稿 ');
    expect(onInsertReference).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'presentations', path: '/skills/presentations/SKILL.md' }),
    );
    expect(onRunLocalCommand).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(['goal', 'import', 'memories'])('技能 %s 与本地命令同名时用 /skills/ 区分', (name) => {
    const onRunLocalCommand = vi.fn();
    renderComposer({
      onRunLocalCommand,
      slashCommands: [{ id: name, label: `${name} · 本地操作`, kind: 'local' }],
      mentionCandidates: [{ id: 'skill', label: name, category: 'skill', insertAs: 'skill' }],
    });
    type(`/${name}`);
    fireEvent.click(screen.getByRole('option', { name: `${name}技能` }));
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', `/skills/${name} `);
    expect(onRunLocalCommand).not.toHaveBeenCalled();
  });

  it('手输 `/clear` 能在菜单里找到「clear · 清空输入」并执行', () => {
    const onRunLocalCommand = vi.fn();
    renderComposer({
      onRunLocalCommand,
      slashCommands: [{ id: 'clear', label: 'clear · 清空输入', kind: 'local' }],
    });
    fireEvent.keyDown(type('/clear'), { key: 'Enter' });
    expect(onRunLocalCommand).toHaveBeenCalledWith('clear');
  });
});

describe('引用整块删除与目标子命令（03 §4.2 / §4.3）', () => {
  it('光标在已绑定 token 末尾时，退格删掉整块并留下其余文字', () => {
    renderComposer({ boundTokens: ['@Q3.xlsx'] });
    const box = type('看 @Q3.xlsx 吧');
    const end = '看 @Q3.xlsx'.length;
    (box as HTMLTextAreaElement).setSelectionRange(end, end);
    fireEvent.keyDown(box, { key: 'Backspace' });
    expect(box).toHaveProperty('value', '看  吧');
    expect(document.querySelector('.ew-composer-token')).toBeNull();
  });

  it('已绑定 token 有底色，没绑定的同形文字没有', () => {
    renderComposer({ value: '看 @Q3.xlsx', boundTokens: ['@Q3.xlsx'] });
    expect(document.querySelector('.ew-composer-token')?.textContent).toBe('@Q3.xlsx');
  });

  it('token 前面的退格不整块删除', () => {
    // fireEvent 不执行浏览器的默认删除，所以这里只断言没有把 token 整块吃掉
    renderComposer({ boundTokens: ['@Q3.xlsx'] });
    const box = type('看 @Q3.xlsx');
    (box as HTMLTextAreaElement).setSelectionRange(1, 1);
    fireEvent.keyDown(box, { key: 'Backspace' });
    expect(box).toHaveProperty('value', '看 @Q3.xlsx');
  });

  it('已上传附件进入 @ 候选，解析中的不进入', () => {
    expect(
      uploadMentionCandidates([
        {
          id: 'a1',
          name: '年报.pdf',
          state: 'ready',
          references: [{ type: 'mention', path: '/task/uploads/年报.pdf' }],
        },
        { id: 'a2', name: '还在解析.pdf', state: 'parsing', references: [] },
      ]),
    ).toEqual([
      expect.objectContaining({
        id: 'upload:a1',
        label: '年报.pdf',
        category: 'upload',
        path: '/task/uploads/年报.pdf',
      }),
    ]);
  });

  it('`/goal` 才列出暂停、恢复和清除', () => {
    const commands = [
      { id: 'goal', label: 'goal · 持续推进目标', kind: 'local' as const, insertText: '/goal' },
      {
        id: 'goal-pause',
        label: 'goal pause · 暂停目标',
        kind: 'local' as const,
        insertText: '/goal pause',
      },
      {
        id: 'goal-resume',
        label: 'goal resume · 恢复目标',
        kind: 'local' as const,
        insertText: '/goal resume',
      },
      {
        id: 'goal-clear',
        label: 'goal clear · 清除目标',
        kind: 'local' as const,
        insertText: '/goal clear',
      },
    ];
    const { unmount } = renderComposer({ slashCommands: commands });
    type('/go');
    expect(screen.getByRole('option', { name: /持续推进目标/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /暂停目标/ })).toBeNull();
    expect(screen.getByText('本地指令 · 发送时执行，不发送给模型')).toBeTruthy();
    unmount();

    renderComposer({ slashCommands: commands });
    type('/goal');
    expect(screen.getByRole('option', { name: /暂停目标/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /恢复目标/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /清除目标/ })).toBeTruthy();
  });
});

describe('未识别的行首指令不发给模型（03 §4.3）', () => {
  const sendButton = () => screen.getByRole('button', { name: '发送' });

  it('**`/clear 帮我` 禁止发送并说明原因** —— 否则它会被当成提示词发给模型', () => {
    const onSend = vi.fn();
    renderComposer({ value: '/clear 帮我' }, onSend);
    expect(sendButton()).toHaveProperty('disabled', true);
    expect(screen.getByRole('status', { name: '未识别的指令' }).textContent).toContain(
      '没有「/clear」这条指令',
    );
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('没从菜单绑定的 `/技能名` 同样拦下，绑定后放行', () => {
    const { unmount } = renderComposer({ value: '/周报 写本周' });
    expect(sendButton()).toHaveProperty('disabled', true);
    unmount();
    renderComposer({ value: '/周报 写本周', boundSkillLabels: ['周报', 'weekly-report'] });
    expect(sendButton()).toHaveProperty('disabled', false);
    expect(screen.queryByRole('status', { name: '未识别的指令' })).toBeNull();
  });

  it.each([
    ['本地命令', '/goal 完成季度报告'],
    ['路径', '/Users/x/a.md 帮我看看'],
    ['`//` 转义', '//clear 是什么意思'],
    ['普通文字', '帮我 /clear 一下'],
  ])('%s 不拦', (_kind, value) => {
    renderComposer({ value });
    expect(sendButton()).toHaveProperty('disabled', false);
  });

  it('菜单还开着时不提示，避免边打边报错', () => {
    renderComposer({
      slashCommands: [{ id: 'clear', label: 'clear · 清空输入', kind: 'local' }],
    });
    type('/cle');
    expect(screen.getByRole('listbox', { name: '指令与技能候选' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: '未识别的指令' })).toBeNull();
  });
});

describe('附件与本机解析（03 §4.4，K6/Q3 的对外表达点）', () => {
  it('goal 补全留在输入框供用户写目标，不提前执行', () => {
    const onRunLocalCommand = vi.fn();
    renderComposer({
      onRunLocalCommand,
      slashCommands: [
        { id: 'goal', label: 'goal · 持续推进目标', kind: 'local', insertText: '/goal' },
      ],
    });
    type('/go');
    fireEvent.click(screen.getByRole('option', { name: /goal/ }));
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', '/goal ');
    expect(onRunLocalCommand).not.toHaveBeenCalled();
  });

  it('模型不可用或附件解析中仍可暂停目标', () => {
    renderComposer({
      value: '/goal pause',
      modelUnavailable: { text: '模型离线' },
      sendLockedReason: '策略已过期',
      attachments: [
        { id: 'a', name: '文档', kind: 'document', sizeLabel: '1 KB', state: 'parsing' },
      ],
    });
    expect(screen.getByRole('button', { name: '发送' })).toHaveProperty('disabled', false);
  });
  const parsing = {
    id: 'a1',
    name: '年报.pdf',
    kind: 'document' as const,
    sizeLabel: '2.1 MB',
    state: 'parsing' as const,
    progress: 40,
  };

  it('解析中**禁止发送**并说清在本机解析', () => {
    const onSend = vi.fn();
    renderComposer({ attachments: [parsing] }, onSend);
    const send = screen.getByRole('button', { name: '正在本地解析 1 个文件…' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  const image = { type: 'localImage', name: '图.png', path: '/w/图.png' } as const;
  const photo = {
    ...parsing,
    name: image.name,
    kind: 'image',
    state: 'ready',
    references: [image],
  } as const;

  it('同一图片从本机识别到失败，提示与发送状态同步', () => {
    const { rerender } = renderComposer({ attachments: [parsing] });
    expect(screen.getByText(/正在本机解析附件/)).toBeTruthy();
    const recognizing = { ...photo, state: 'parsing' as const, textProcessing: { state: 'ocr' } };
    rerender(<Harness over={{ attachments: [recognizing] }} />);
    expect(screen.getByText(/正在本机识别文字/)).toBeTruthy();
    rerender(
      <Harness over={{ attachments: [photo, { ...parsing, id: 'bad', state: 'failed' }] }} />,
    );
    expect(screen.getByText(UNADDED_ATTACHMENT_BLOCKS_SEND)).toBeTruthy();
    expect(screen.queryByText(/将向对话模型发送/)).toBeNull();
    rerender(<Harness over={{ attachments: [] }} />);
    expect(screen.queryByText(UNADDED_ATTACHMENT_BLOCKS_SEND)).toBeNull();
  });

  it.each(['complete', 'partial'])('使用 OCR 结果（%s）时说明摘录与路径', (state) => {
    renderComposer({
      attachments: [
        {
          ...photo,
          kind: 'document',
          textProcessing: { state },
          references: [
            { type: 'mention', name: image.name, path: '/w/ocr-content.md' },
            { type: 'text', text: '识别正文：/w/ocr-content.md\n识别内容' },
          ],
        },
      ],
    });
    expect(screen.getByText(/发送 1 份识别文字摘录及路径/)).toBeTruthy();
    expect(screen.queryByText(/张图片|原始文件不上传/)).toBeNull();
  });

  it('混合附件按发送内容汇总数量，省略文件名，区分直接读图和编辑引用', () => {
    renderComposer({
      attachments: [
        photo,
        { ...photo, id: 'b', name: '图二.png' },
        { ...photo, id: 'c', name: '待编辑.png', references: [{ ...image, purpose: 'imageEdit' }] },
        {
          ...parsing,
          id: 'd',
          state: 'ready',
          references: [
            { type: 'text', text: '附件说明' },
            image,
            { type: 'mention', name: '年报.pdf', path: '/w/report/' },
          ],
        },
        {
          ...photo,
          id: 'e',
          kind: 'code',
          name: '脚本.py',
          references: [{ type: 'mention', name: '脚本.py', path: '/w/脚本.py' }],
        },
      ],
    });
    expect(screen.getByText(/将向对话模型发送/).textContent).toBe(
      '将向对话模型发送 2 张图片、1 张待编辑图片的文件名和引用、1 份文档摘要及路径、1 张文档插图、1 个文件的路径。待编辑图片经确认后才上传。后续读取的内容也可能发给模型。',
    );
  });

  it('解析失败给出「以原始文件引用」这条出路，而不是只报错', () => {
    const onReferAsRaw = vi.fn();
    renderComposer({
      onReferAsRaw,
      attachments: [
        { ...parsing, state: 'failed', error: '加密的 PDF', rawReference: { path: 'x' } },
      ],
    });
    expect(screen.getByText('未添加')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '以原始文件引用' }));
    expect(onReferAsRaw).toHaveBeenCalledWith('a1');
  });

  it('失败的**原因**画在界面上，同一句只说一次；原文件没保存的不给一个点了没反应的按钮', () => {
    const tooMany = '一次最多处理 20 个文件，这次选了 22 个：前 20 个照常处理，后面 2 个没有处理。';
    renderComposer({
      attachments: [
        { ...parsing, id: 'b1', name: 'f21.txt', state: 'failed', error: tooMany },
        { ...parsing, id: 'b2', name: 'f22.txt', state: 'failed', error: tooMany },
        { ...parsing, id: 'b3', name: '坏.zip', state: 'failed', error: '这个压缩包读不出来。' },
      ],
    });
    // 以前只有一个「解析失败」：用户分不出是文件坏了还是一次选多了
    const alerts = screen.getAllByRole('alert').map((node) => node.textContent);
    expect(alerts).toEqual([`《f21.txt》《f22.txt》${tooMany}`, '《坏.zip》这个压缩包读不出来。']);
    // 被闸门拒掉的没有落盘，也就没有「原始文件」可引用
    expect(screen.queryByRole('button', { name: '以原始文件引用' })).toBeNull();
  });

  it('只有失败附件且没有正文时禁止发送，选择原始引用后才可发送', () => {
    const { rerender } = render(
      <Harness over={{ attachments: [{ ...parsing, state: 'failed', error: '读不到内容' }] }} />,
    );
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true);

    rerender(<Harness over={{ attachments: [{ ...parsing, state: 'ready' }] }} />);
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('有正文也不能带着没添加上的附件发送，并说为什么 —— 以前按钮是亮的，点了什么都不发生', () => {
    const onSend = vi.fn();
    renderComposer(
      {
        value: '把这张图放进周报',
        attachments: [
          {
            ...parsing,
            kind: 'image',
            name: '截图.png',
            state: 'failed',
            error: '当前模型不支持图片输入，可切换模型。',
            rawReference: { type: 'mention', name: '截图.png', path: '/w/截图.png' },
          },
        ],
      },
      onSend,
    );
    const send = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.title).toBe(UNADDED_ATTACHMENT_BLOCKS_SEND);
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    // 原因与出路都画在附件区（03 §8 原话）
    expect(screen.getByRole('alert').textContent).toBe(
      '《截图.png》当前模型不支持图片输入，可切换模型。',
    );
    expect(screen.getByRole('button', { name: '以原始文件引用' })).toBeTruthy();
  });

  it('多个文档排除插图时仅提示一次，仍可发送摘要', () => {
    renderComposer({
      value: '总结一下',
      attachments: ['年报.docx', '月报.docx'].map((name) => ({
        ...parsing,
        id: name,
        name,
        state: 'ready',
        references: [{ type: 'text', text: '摘要' }],
        notice: '当前模型不支持读图，已排除文档插图。',
      })),
    });
    expect(
      screen.getByText('将向对话模型发送 2 份文档摘要。当前模型不支持读图，已排除文档插图。'),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('parsingCount 只数解析中的', () => {
    expect(
      parsingCount([parsing, { ...parsing, id: 'a2', state: 'ready' }, { ...parsing, id: 'a3' }]),
    ).toBe(2);
  });
});

describe('渐进披露的选择器（类 ChatGPT UI §9）', () => {
  const permissions = [
    { id: ':workspace', label: '默认可写', allowed: true },
    { id: ':read-only', label: '只读', allowed: true },
  ];

  it('权限选择器暂不展示 —— 审批三档已经是权限 + 审批的合体（Q45）', () => {
    renderComposer({ permissions, permissionId: ':workspace' });
    expect(screen.queryByRole('button', { name: '权限' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    expect(screen.queryByRole('menuitem', { name: /更多选项/ })).toBeNull();
  });

  it('常显审批档与项目，不再显示 Craft / Plan / Ask', () => {
    renderComposer({ workspaces: [{ id: 'p1', label: '季度汇报' }] });
    expect(screen.getByRole('button', { name: '审批档' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '选择项目' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '权限' })).toBeNull();
    expect(screen.queryByRole('button', { name: '工作模式' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '审批档' }));
    expect(screen.getByRole('menuitem', { name: /^请求批准/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^帮我批准/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^完全访问/ })).toBeTruthy();
    expect(screen.getByText('编辑工作空间外的文件或使用互联网时询问你')).toBeTruthy();
    expect(screen.getByText('仅对检测到的风险操作请求批准')).toBeTruthy();
    expect(screen.getByText('可以读写这台电脑上的文件并联网')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /^Craft$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Plan$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Ask$/ })).toBeNull();
    expect(screen.queryByText('任何文件')).toBeNull();
  });

  it('输入区不再常驻读取或贡献记忆控件', () => {
    renderComposer();
    expect(screen.queryByRole('button', { name: '任务记忆' })).toBeNull();
    expect(screen.queryByRole('button', { name: '新任务读取记忆' })).toBeNull();
  });

  it('/memories 补全直接执行本地设置，不插入模型需求', () => {
    const onRunLocalCommand = vi.fn();
    const onSend = vi.fn();
    renderComposer(
      {
        slashCommands: [{ id: 'memories', label: 'memories · 记忆设置', kind: 'local' }],
        onRunLocalCommand,
      },
      onSend,
    );
    type('/mem');
    fireEvent.click(screen.getByRole('option', { name: /memories/ }));
    expect(onRunLocalCommand).toHaveBeenCalledWith('memories');
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(['/memories', '/import'])('模型不可用、附件解析中或策略锁定时仍可打开 %s', (command) => {
    const onSend = vi.fn();
    renderComposer(
      {
        value: command,
        modelUnavailable: { text: '模型离线' },
        sendLockedReason: '策略已过期',
        attachments: [
          { id: 'a', name: '文档', kind: 'document', sizeLabel: '1 KB', state: 'parsing' },
        ],
      },
      onSend,
    );
    expect(screen.getByRole('button', { name: '发送' })).toHaveProperty('disabled', false);
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledOnce();
  });

  it.each(['running', 'over-budget'] as const)('%s 时 /memories 点击仍打开设置', (runState) => {
    const onSend = vi.fn();
    const onInterrupt = vi.fn();
    const onAddBudget = vi.fn();
    renderComposer({ value: '/memories', runState, onInterrupt, onAddBudget }, onSend);
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSend).toHaveBeenCalledOnce();
    expect(onInterrupt).not.toHaveBeenCalled();
    expect(onAddBudget).not.toHaveBeenCalled();
    if (runState === 'running') {
      fireEvent.click(screen.getByRole('button', { name: '停止' }));
      expect(onInterrupt).toHaveBeenCalledOnce();
    }
  });
});

describe('审批三档（Q45 / 10 §2.4）', () => {
  it('默认请求批准', () => {
    renderComposer();
    expect(screen.getByRole('button', { name: '审批档' }).textContent).toContain('请求批准');
  });

  it('帮我批准未接通时仍出现在菜单里，禁用并给出原因，点了不会改档', () => {
    const onModeChange = vi.fn();
    renderComposer({
      onModeChange,
      modeOptions: composerModeOptions({ approvalsReviewerAvailable: false }),
    });
    fireEvent.click(screen.getByRole('button', { name: '审批档' }));
    const item = screen.getByRole('menuitem', { name: /帮我批准/ });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item.textContent).toContain(AUTO_REVIEW_UNAVAILABLE_REASON);
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it('完全访问未确认时不改档、也不发送', () => {
    const onModeChange = vi.fn();
    const onSend = vi.fn();
    renderComposer({ value: '装个依赖', onModeChange }, onSend);
    fireEvent.click(screen.getByRole('button', { name: '审批档' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /完全访问/ }));

    expect(onModeChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog', { name: FULL_ACCESS_CONFIRM.title })).toBeTruthy();
    expect(screen.getByText(FULL_ACCESS_CONFIRM.writes)).toBeTruthy();
    expect(screen.getByText(FULL_ACCESS_CONFIRM.network)).toBeTruthy();
    expect(screen.getByText(FULL_ACCESS_CONFIRM.hardBlock)).toBeTruthy();
    expect(screen.queryByText(/电脑上的任何文件/)).toBeNull();

    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onModeChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '审批档' }).textContent).toContain('请求批准');
  });

  it('确认完全访问只对当前任务改档', () => {
    const onModeChange = vi.fn();
    renderComposer({ onModeChange });
    fireEvent.click(screen.getByRole('button', { name: '审批档' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /完全访问/ }));
    fireEvent.click(screen.getByRole('button', { name: FULL_ACCESS_CONFIRM.confirmLabel }));
    expect(onModeChange).toHaveBeenCalledWith('full-access');
  });

  it('Windows 停用完全访问时该项可见、禁用，原因来自 platform.ts', () => {
    const reason = '这台机器上的隔离强度还没有评估结论，出于谨慎已暂时停用完全访问';
    renderComposer({
      modeOptions: composerModeOptions({
        fullAccessAllowed: false,
        fullAccessDisabledReason: reason,
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: '审批档' }));
    const item = screen.getByRole('menuitem', { name: /完全访问/ });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item.textContent).toContain(reason);
  });
});

describe('添加内容菜单', () => {
  it('只显示已经接通的入口，并把插件使用与管理分开', () => {
    const onOpenPlugins = vi.fn();
    const onManagePlugins = vi.fn();
    renderComposer({ onOpenPlugins, onManagePlugins });

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    expect(screen.queryByRole('menuitem', { name: /添加本地文件/ })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: /使用插件/ }));
    expect(onOpenPlugins).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /管理插件/ }));
    expect(onManagePlugins).toHaveBeenCalled();
  });

  it('「使用插件」锚在添加按钮上，选中后只交出提示、不发送', () => {
    const onUsePlugin = vi.fn();
    const onSend = vi.fn();
    renderComposer(
      {
        onOpenPlugins: () => {},
        onManagePlugins: () => {},
        onUsePlugin,
        plugins: [
          {
            id: 'charts',
            kind: 'skill',
            displayName: '图表',
            description: '生成图表（svg / png）。当需要把数据画出来时使用。',
            category: '办公',
            defaultPrompt: '用图表',
          },
        ],
      },
      onSend,
    );

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /使用插件/ }));

    const dialog = screen.getByRole('dialog', { name: '使用插件' });
    const anchor = screen.getByRole('button', { name: '添加内容' }).parentElement;
    expect(anchor?.contains(dialog)).toBe(true);
    expect(dialog.textContent).toContain('生成图表（svg / png）。当需要把数据画出来时使用。');

    fireEvent.click(screen.getByRole('menuitem', { name: /图表/ }));
    expect(onUsePlugin).toHaveBeenCalledWith(expect.objectContaining({ id: 'charts' }), '用图表');
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '使用插件' })).toBeNull();
  });

  it('点「关闭」收起使用插件，不把提示写进输入框', () => {
    const onUsePlugin = vi.fn();
    renderComposer({
      onOpenPlugins: () => {},
      onUsePlugin,
      plugins: [
        {
          id: 'charts',
          kind: 'skill',
          displayName: '图表',
          description: '生成图表',
          category: '办公',
          defaultPrompt: '用图表',
        },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /使用插件/ }));
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    expect(screen.queryByRole('dialog', { name: '使用插件' })).toBeNull();
    expect(onUsePlugin).not.toHaveBeenCalled();
    expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).toBe('');
  });

  it('点「添加本地文件」调用 onAttach', () => {
    const onAttach = vi.fn();
    renderComposer({ onAttach });
    fireEvent.click(screen.getByRole('button', { name: '添加内容' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /添加本地文件/ }));
    expect(onAttach).toHaveBeenCalled();
  });
});

describe('发送按钮的五个态（03 §4.6）', () => {
  it('空输入禁用', () => {
    renderComposer();
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('有内容可发送，⏎ 直接发', () => {
    const onSend = vi.fn();
    renderComposer({}, onSend);
    const box = type('做个周报');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalled();
  });

  it('⇧⏎ 换行不发送', () => {
    const onSend = vi.fn();
    renderComposer({}, onSend);
    const box = type('做个周报');
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('执行中变中断', () => {
    const onInterrupt = vi.fn();
    renderComposer({ runState: 'running', onInterrupt });
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(onInterrupt).toHaveBeenCalled();
  });

  it('超预算变「追加预算继续」（Q11：超预算暂停询问，不是直接失败）', () => {
    const onAddBudget = vi.fn();
    renderComposer({ runState: 'over-budget', onAddBudget });
    fireEvent.click(screen.getByRole('button', { name: '追加预算继续' }));
    expect(onAddBudget).toHaveBeenCalled();
  });

  it('本机并发已满时按钮说清排在第几个（Q11：不阻塞输入）', () => {
    renderComposer({ queuePosition: 1 });
    expect(screen.getByRole('button', { name: '排队中（前面 1 个）' })).toBeTruthy();
  });
});

describe('降级必须显式（03 §8 / D2）', () => {
  it('模型不可用 → danger 条 + 禁用发送，**不换一个模型继续**', () => {
    const onSend = vi.fn();
    renderComposer({ modelUnavailable: { text: '模型网关不可达' }, value: 'x' }, onSend);
    expect(screen.getByRole('alert').textContent).toContain('模型网关不可达');
    const box = screen.getByLabelText('需求输入');
    fireEvent.change(box, { target: { value: '做个周报' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('策略包超期 → 设计原句 + 禁用发送', () => {
    const onSend = vi.fn();
    renderComposer(
      {
        sendLockedReason: '安全策略已过期，已切换为只读模式。请连接企业网络以更新。',
        value: '做个周报',
      },
      onSend,
    );
    expect(screen.getByRole('alert').textContent).toContain('请连接企业网络以更新');
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
  });

  /*
   * 模型下拉（01 §5.15）。2026-09-06 截图里"模型列表很乱"的三条成因各守一条：
   * 名字与徽标挤在通用菜单的 180 宽里折行、徽标被压缩、以及分组标题失去层次。
   *
   * 断言落在**类名与结构**上而不是像素上：jsdom 量不出布局，
   * 而这三条修复全部落在 `ew-model-menu` / `ew-model-name` / `ew-model-caps`
   * 这几个选择器上（宽度与滚动在 `LAYOUT.modelMenuMinWidth / modelMenuMaxHeight`）。
   */
  it('模型下拉用自己的菜单类，名字与能力徽标是两列', () => {
    renderComposer({
      models: [
        {
          id: 'evowork/deepseek-v4-flash',
          label: 'deepseek/deepseek-v4-flash',
          provider: 'deepseek',
          capabilities: [
            { id: 'reasoning', label: '推理', available: true },
            { id: 'image-input', label: '读图', available: false },
            { id: 'parallel-tools', label: '并行工具', available: true },
          ],
          credentialSource: 'byok',
        },
      ],
      modelId: 'evowork/deepseek-v4-flash',
    });
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }));

    // 通用 180 宽的 ew-menu 装不下"名字 + 三个徽标"，所以这个下拉必须带自己的类
    expect(document.querySelector('.ew-model-menu')).not.toBeNull();

    const item = screen.getByRole('menuitem', { name: /deepseek-v4-flash/ });
    // 名字单独一列（可省略号），不复用 flex 两行容器的 ew-menu-label
    expect(item.querySelector('.ew-model-name')?.textContent).toBe('deepseek/deepseek-v4-flash');
    // 被省略号截掉时仍能看到完整 id
    expect(item.getAttribute('title')).toBe('deepseek/deepseek-v4-flash');
    // D2：缺失能力划除而不是隐藏 —— 三个徽标一个都不少
    expect(item.querySelectorAll('.ew-model-cap')).toHaveLength(3);
    expect(item.querySelector('.ew-model-cap[data-available="false"]')?.textContent).toBe('读图');
    // 11 §4.2：下拉里看得见凭据来源，用户才不会把托管调用当成自己的密钥
    expect(item.querySelector('.ew-model-source')?.textContent).toBe('自有密钥');
  });

  /*
   * 2026-09-06 用户报的第五个：**点「选择工作空间」后不能正常显示**。
   *
   * 成因不是定位，是"零个选项"：`ew-menu` 带内边距和阴影，一项都没有时它渲染成
   * 一个盖住 Footer 的**白色空盒子**，看起来像界面坏了。这与 01 §5.19
   * 「禁用项必须给出原因」是同一条纪律的另一半 —— **空也要给出原因**。
   */
  it('一个工作空间都没有时，下拉里是一句说明而不是空白浮层', () => {
    renderComposer({ workspaces: [] });
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));

    const menu = screen.getByRole('menu', { name: '选择项目' });
    // 关键断言：菜单**不是空的**（空盒子就是那个 bug）
    expect(menu.textContent?.trim()).not.toBe('');
    expect(menu.textContent).toContain('不使用项目');
    // 而且说清了后果：不说的话用户只知道选不了，不知道任务会跑在哪
    expect(screen.getByRole('menuitem', { name: /不使用项目/ })).toBeTruthy();
  });

  it('有工作空间时列出来，且把路径显示成"任务会跑在哪"', () => {
    const onWorkspaceChange = vi.fn();
    renderComposer({
      workspaces: [{ id: 'p1', label: '周报', description: '/Users/x/work/weekly' }],
      onWorkspaceChange,
    });
    fireEvent.click(screen.getByRole('button', { name: '选择项目' }));
    const item = screen.getByRole('menuitem', { name: /周报/ });
    expect(item.textContent).toContain('/Users/x/work/weekly');
    fireEvent.click(item);
    expect(onWorkspaceChange).toHaveBeenCalledWith('p1');
  });

  it('provider 不支持音频时**隐藏**麦克风，而不是点了报错（03 §4.7）', () => {
    renderComposer({ micAvailable: false });
    expect(screen.queryByRole('button', { name: '语音输入' })).toBeNull();
    renderComposer({ micAvailable: true });
    expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();
  });
});

describe('排队与插话（04 §5.4 / §5.5）', () => {
  it('排队区显示数量并可删除', () => {
    const onQueueRemove = vi.fn();
    renderComposer({ queued: [{ id: 'q1', text: '再加一页封面' }], onQueueRemove });
    expect(screen.getByText('排队中 (1)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '删除排队项：再加一页封面' }));
    expect(onQueueRemove).toHaveBeenCalledWith('q1');
  });

  /**
   * **「编辑排队项」不许用 `window.prompt`。**
   *
   * Electron 根本不实现它 —— 调用直接抛「prompt() is not supported.」，
   * 于是用户点 ✎ 之后**什么都不会发生**，界面上也没有任何提示。
   * 2026-09-26 由真窗口测试点出来：组件测试当时不点这颗按钮，而断言型 E2E 走的是
   * `updateQueuedInput` 那条桥，两边都碰不到它。
   *
   * 所以这条断言钉的是**机制**（用应用内对话框、且绝不碰 `prompt`），不只是结果 ——
   * 改回 `prompt` 的话结果在 jsdom 里看着也能对（jsdom 有这个函数），只有 Electron 里才炸。
   */
  it('「编辑排队项」走应用内对话框，绝不调 window.prompt（Electron 里它直接抛错）', () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    const onQueueUpdate = vi.fn();
    renderComposer({ queued: [{ id: 'q1', text: '再加一页封面' }], onQueueUpdate });

    fireEvent.click(screen.getByRole('button', { name: '编辑排队项：再加一页封面' }));
    const field = screen.getByRole('textbox', { name: '排队项内容' });
    fireEvent.change(field, { target: { value: '改成两页封面' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(onQueueUpdate).toHaveBeenCalledWith('q1', '改成两页封面');
    expect(prompt, 'window.prompt 在 Electron 里会抛错，这条路不能走').not.toHaveBeenCalled();
    prompt.mockRestore();
  });

  it('运行中未输入时只显示停止按钮，开始输入后才显示组合发送按钮，默认排队，选择不会直接发送', () => {
    const onSend = vi.fn();
    const onSteerChange = vi.fn();
    const { rerender } = render(
      <Composer value="补充要求" onChange={() => {}} onSend={onSend} runState="idle" />,
    );
    expect(screen.queryByRole('button', { name: '本次发送方式' })).toBeNull();
    rerender(
      <Composer
        value=""
        onChange={() => {}}
        onSend={onSend}
        runState="running"
        onSteerChange={onSteerChange}
      />,
    );
    expect(screen.getByRole('button', { name: '停止' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '排队发送' })).toBeNull();
    expect(screen.queryByRole('button', { name: '本次发送方式' })).toBeNull();
    rerender(
      <Composer
        value="补充要求"
        onChange={() => {}}
        onSend={onSend}
        runState="running"
        onSteerChange={onSteerChange}
      />,
    );
    expect(screen.getByRole('button', { name: '排队发送' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '本次发送方式' }));
    expect(screen.getByText('仅本次发送，发送后恢复排队')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /立即插话/ }));
    expect(onSteerChange).toHaveBeenCalledWith(true);
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each([false, true])('运行中发送与停止独立（插话=%s）', (steer) => {
    const onSend = vi.fn();
    const onInterrupt = vi.fn();
    renderComposer({ value: '补充要求', runState: 'running', steer, onInterrupt }, onSend);
    fireEvent.click(screen.getByRole('button', { name: steer ? '立即插话' : '排队发送' }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onInterrupt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('需求输入')).toHaveProperty('value', '补充要求');
  });

  it.each([
    { value: '' },
    { value: '补充要求', environmentBusy: true },
    { value: '补充要求', modelUnavailable: { text: '网关不可用' } },
    {
      value: '补充要求',
      attachments: [
        {
          id: 'p',
          name: '待解析',
          state: 'parsing' as const,
          kind: 'document' as const,
          sizeLabel: '1 KB',
        },
      ],
    },
  ])('运行中发送不可用仍可停止：%j', (over) => {
    const onSend = vi.fn();
    const onInterrupt = vi.fn();
    renderComposer({ ...over, runState: 'running', onInterrupt }, onSend);
    if (over.value === '') {
      expect(screen.queryByRole('button', { name: '排队发送' })).toBeNull();
    } else {
      expect(screen.getByRole('button', { name: '排队发送' })).toHaveProperty('disabled', true);
      fireEvent.click(screen.getByRole('button', { name: '排队发送' }));
    }
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(onInterrupt).toHaveBeenCalledOnce();
    if (over.environmentBusy)
      expect(screen.getByRole('button', { name: '本次发送方式' })).toHaveProperty('disabled', true);
  });

  it('输入框为空时 Esc 中断；有草稿时 Esc 不中断，⌘. 仍中断', () => {
    const onInterrupt = vi.fn();
    const { unmount } = renderComposer({ runState: 'running', onInterrupt });
    fireEvent.keyDown(screen.getByLabelText('需求输入'), { key: 'Escape' });
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    unmount();

    renderComposer({ value: '补充要求', runState: 'running', onInterrupt });
    const box = screen.getByLabelText('需求输入');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(box, { key: '.', metaKey: true });
    expect(onInterrupt).toHaveBeenCalledTimes(2);
  });
});

describe('占位文案（03 §4.1）', () => {
  it('保持简短，不在占位文案里堆工具说明', () => {
    renderComposer();
    // 用属性值比对而不是 getByPlaceholderText：后者会把连续空格归一化，
    // 而这里的两段之间**刻意**是两个空格（截图如此）
    expect(screen.getByLabelText('需求输入').getAttribute('placeholder')).toBe(
      COMPOSER_PLACEHOLDER,
    );
    expect(COMPOSER_PLACEHOLDER).toBe('输入需求，或描述你想完成的工作');
  });
});

describe('本地项目动作与固定任务目录', () => {
  it('零项目可选择文件夹，动作不会成为项目值', () => {
    const onPickFolder = vi.fn();
    const onWorkspaceChange = vi.fn();
    renderComposer({ onPickFolder, onWorkspaceChange });
    fireEvent.click(screen.getByLabelText('选择项目'));
    fireEvent.click(screen.getByRole('menuitem', { name: /选择文件夹/ }));
    expect(onPickFolder).toHaveBeenCalledTimes(1);
    expect(onWorkspaceChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('选择项目').textContent).toContain('不使用项目');
  });
  it('已有任务只提供在其他项目新建任务，不允许覆盖目录', () => {
    const onWorkspaceChange = vi.fn();
    const onNewTaskInOtherProject = vi.fn();
    renderComposer({
      workspaceLocked: true,
      workspaceLabel: 'Repo',
      workspaceId: 'p1',
      workspaces: [{ id: 'p2', label: 'Other' }],
      onWorkspaceChange,
      onNewTaskInOtherProject,
    });
    fireEvent.click(screen.getByLabelText('选择项目'));
    expect(screen.queryByRole('menuitem', { name: 'Other' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: /在其他项目新建任务/ }));
    expect(onNewTaskInOtherProject).toHaveBeenCalledTimes(1);
    expect(onWorkspaceChange).not.toHaveBeenCalled();
  });
});

describe('下一步建议只填草稿', () => {
  const suggestion = { title: '验收页面', prompt: '检查刚部署的页面。' };
  it('不渲染顶部建议栏或填入按钮；灰字不算输入，Enter 不采纳，Tab 与方向右键只填入不发送', () => {
    const accept = vi.fn();
    const send = vi.fn();
    renderComposer({ suggestion, onAcceptSuggestion: accept }, send);
    const box = screen.getByLabelText('需求输入');
    expect(box.getAttribute('placeholder')).toBe(suggestion.prompt);
    expect(screen.queryByText(`建议：${suggestion.title}`)).toBeNull();
    expect(screen.queryByRole('button', { name: '填入' })).toBeNull();
    expect(screen.queryByRole('button', { name: '忽略' })).toBeNull();
    expect((box as HTMLTextAreaElement).value).toBe('');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(accept).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    fireEvent.keyDown(box, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(box, { key: 'ArrowRight', metaKey: true });
    expect(accept).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(accept).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(accept).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });
  it('空输入框按 Escape 持久忽略建议，已有草稿时方向右键与 Escape 不误触建议回调', () => {
    const accept = vi.fn();
    const dismiss = vi.fn();
    renderComposer({ suggestion, onAcceptSuggestion: accept, onDismissSuggestion: dismiss });
    const box = screen.getByLabelText('需求输入');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(dismiss).toHaveBeenCalledOnce();
    type('我正在编辑的需求');
    expect(box.getAttribute('placeholder')).toBe(COMPOSER_PLACEHOLDER);
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(accept).not.toHaveBeenCalled();
    expect(dismiss).toHaveBeenCalledOnce();
    expect((box as HTMLTextAreaElement).value).toBe('我正在编辑的需求');
  });
  it.each([
    { runState: 'running' as const },
    { runState: 'over-budget' as const },
    { queued: [{ id: 'q', text: '先做这件事' }] },
    {
      attachments: [
        {
          id: 'a',
          name: '资料',
          kind: 'document' as const,
          state: 'ready' as const,
          sizeLabel: '1 KB',
        },
      ],
    },
  ])('运行、预算、队列和附件下隐藏建议：%j', (over) => {
    renderComposer({ ...over, suggestion });
    expect(screen.getByLabelText('需求输入').getAttribute('placeholder')).toBe(
      COMPOSER_PLACEHOLDER,
    );
  });
});

describe('焦点不在输入框时的 ⌘V（03 §4.4）', () => {
  const shot = () => new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' });
  const clip = (files: File[], text = '') => ({
    clipboardData: { files, getData: (type: string) => (type === 'text/plain' ? text : '') },
  });

  it('发完一条焦点停在「发送」上：粘贴的截图照样成为附件，焦点回到输入框', () => {
    const added = vi.fn();
    renderComposer({ value: '已有草稿', onFilesAdded: added });
    const send = screen.getByRole('button', { name: '发送' });
    send.focus();
    const file = shot();
    fireEvent.paste(send, clip([file]));
    expect(added).toHaveBeenCalledWith([file]);
    expect(document.activeElement).toBe(screen.getByLabelText('需求输入'));
  });

  it('点过对话区（焦点在 body）：粘贴的文字接到草稿末尾，不覆盖已写的内容', () => {
    renderComposer({ value: '先看这段：' });
    fireEvent.paste(document.body, clip([], '报错信息'));
    expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).toBe(
      '先看这段：报错信息',
    );
  });

  it('在输入框里粘贴截图只加一次附件 —— 输入框自己的处理与窗口级处理不能各算一遍', () => {
    const added = vi.fn();
    renderComposer({ onFilesAdded: added });
    fireEvent.paste(screen.getByLabelText('需求输入'), clip([shot()]));
    expect(added).toHaveBeenCalledOnce();
  });

  it('别的输入框与模态框里的粘贴不被抢走', () => {
    const added = vi.fn();
    renderComposer({ value: '', onFilesAdded: added });
    const search = document.createElement('input');
    document.body.append(search);
    fireEvent.paste(search, clip([shot()], '搜索词'));
    search.remove();

    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    fireEvent.paste(document.body, clip([shot()], '模态框里'));
    modal.remove();

    expect(added).not.toHaveBeenCalled();
    expect((screen.getByLabelText('需求输入') as HTMLTextAreaElement).value).toBe('');
  });
});
