import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ImageSettings, ImageOperationCard } from '../src/renderer/components/image-settings.js';
import type { ImageOperationView, ImageSettingsView } from '../src/shared/ipc.js';
const emptyView: ImageSettingsView = {
  enabled: false,
  hasKey: false,
  secretBackend: 'keychain',
  model: '',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
  models: [{ id: 'flash', name: 'Seedream 5.0 Flash' }],
  configuredModels: [],
  presetModels: [
    {
      id: 'doubao-seedream-5-0-flash-260915',
      name: 'Seedream 5.0 Flash',
      provider: 'ark-seedream',
      upstreamModel: 'doubao-seedream-5-0-flash-260915',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    },
  ],
};

const singleView: ImageSettingsView = {
  enabled: true,
  hasKey: true,
  secretBackend: 'keychain',
  model: 'flash',
  baseUrl: 'https://example.com/api/v3/',
  models: [{ id: 'flash', name: 'Flash' }],
  configuredModels: [
    {
      id: 'flash',
      name: 'Flash',
      provider: 'ark-seedream',
      upstreamModel: 'flash',
      baseUrl: 'https://example.com/api/v3/',
      hasKey: true,
      keySource: 'shared-ark',
      keyLast4: '1234',
    },
  ],
};

it('默认无总开关呈现引导空态，通过弹窗添加模型并单向提交密钥后清空输入', async () => {
  const upsertImageModel = vi.fn(async (input) => ({
    ...emptyView,
    enabled: true,
    hasKey: true,
    model: input.upstreamModel,
    configuredModels: [
      {
        id: input.upstreamModel,
        name: input.name ?? input.upstreamModel,
        provider: input.provider,
        upstreamModel: input.upstreamModel,
        baseUrl: input.baseUrl,
        hasKey: true,
        keySource: 'shared-ark' as const,
        keyLast4: 'key!',
      },
    ],
  }));
  render(<ImageSettings ports={{ getImageSettings: async () => emptyView, upsertImageModel }} />);
  await screen.findByText('尚未配置图片模型');
  expect(screen.queryByLabelText('启用 AI 图片')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '快速添加 Seedream 5.0 Flash' }));
  fireEvent.change(screen.getByLabelText('图片模型 API Key'), {
    target: { value: 'test-only-key' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存图片模型' }));
  await waitFor(() =>
    expect(upsertImageModel).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'ark-seedream',
        upstreamModel: 'doubao-seedream-5-0-flash-260915',
        apiKey: 'test-only-key',
        setAsDefault: true,
      }),
    ),
  );
  await waitFor(() => expect(screen.queryByLabelText('图片模型 API Key')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '编辑 Seedream 5.0 Flash' }));
  expect((screen.getByLabelText('图片模型 API Key') as HTMLInputElement).value).toBe('');
});
it.each(['IMAGE_OUTCOME_UNKNOWN', 'IMAGE_CANCELLED'])(
  '%s 结果未知必须单独确认可能重复计费，不显示追加额度',
  async (errorCode) => {
    const op: ImageOperationView = {
      id: 'op',
      callId: 'call',
      status: 'outcomeUnknown',
      model: 'flash',
      artifactId: null,
      parentId: null,
      width: null,
      height: null,
      errorCode,
      submitted: true,
    };
    const ack = vi.fn(async () => {});
    render(
      <ImageOperationCard
        ports={{
          getImageOperations: async () => [op],
          acknowledgeImageOutcome: ack,
        }}
        threadId="thread"
        callId="call"
      />,
    );
    await screen.findByText('结果未知，可能已计费');
    expect(screen.queryByText('IMAGE_CANCELLED')).toBeNull();
    expect(screen.queryByText(/未提交图片请求/)).toBeNull();
    fireEvent.click(screen.getByText('确认可能重复计费后再生成'));
    expect(ack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('确认'));
    await waitFor(() =>
      expect(ack).toHaveBeenCalledWith({ threadId: 'thread', operationId: 'op' }),
    );
    await screen.findByText(/已确认/);
    expect(screen.queryByRole('button', { name: /重复计费/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /增加本任务/ })).toBeNull();
  },
);

it('旧版误记失败的取消记录显示未提交，不引导确认重复计费', async () => {
  render(
    <ImageOperationCard
      ports={{
        getImageOperations: async () => [
          {
            id: 'old',
            callId: 'call',
            status: 'failed',
            model: 'flash',
            artifactId: null,
            parentId: null,
            width: null,
            height: null,
            errorCode: 'IMAGE_CANCELLED',
            submitted: false,
          },
        ],
      }}
      threadId="thread"
      callId="call"
    />,
  );
  await screen.findByText(/未提交图片请求/);
  expect(screen.queryByText('生成失败')).toBeNull();
  expect(screen.queryByText('IMAGE_CANCELLED')).toBeNull();
  expect(screen.queryByRole('button', { name: /重复计费/ })).toBeNull();
});

it('本任务剩余授权可直接撤销，不要求确认或追加次数', async () => {
  const revokeImageAuthorization = vi.fn(async () => {});
  render(
    <ImageOperationCard
      ports={{
        getImageOperations: async () => [
          {
            id: 'op',
            callId: 'call',
            status: 'completed',
            model: 'flash',
            artifactId: null,
            parentId: null,
            width: null,
            height: null,
            errorCode: null,
            submitted: true,
            remainingAuthorized: 9,
          },
        ],
        revokeImageAuthorization,
      }}
      threadId="thread"
      callId="call"
    />,
  );
  await screen.findByText(/本任务连续授权剩余 9 次/);
  expect(screen.queryByRole('button', { name: /增加本任务/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '撤销连续授权' }));
  await screen.findByText(/已撤销连续授权/);
  expect(revokeImageAuthorization).toHaveBeenCalledWith({ threadId: 'thread' });
  expect(screen.queryByRole('button', { name: '撤销连续授权' })).toBeNull();
});

it('connection verification is explicit and read only', async () => {
  const verifyImageConnection = vi.fn(async () => '目录验证通过，未生成图片');
  render(
    <ImageSettings
      ports={{
        getImageSettings: async () => singleView,
        verifyImageConnection,
      }}
    />,
  );
  await screen.findByText('Flash');
  expect(verifyImageConnection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '测试 Flash 连接' }));
  await screen.findByText('目录验证通过，未生成图片');
  expect(verifyImageConnection).toHaveBeenCalledTimes(1);
  expect(verifyImageConnection).toHaveBeenCalledWith({ modelId: 'flash' });
});

it('completed indexed PNG previews and continues editing the exact artifact without automatic submission', async () => {
  const edit = vi.fn(),
    open = vi.fn();
  render(
    <ImageOperationCard
      ports={{
        getImageOperations: async () => [
          {
            id: 'op',
            callId: 'call',
            status: 'completed',
            model: 'flash',
            artifactId: 'artifact',
            parentId: null,
            width: 2048,
            height: 2048,
            errorCode: null,
            submitted: true,
          },
        ],
        readResultPreview: async () => ({
          name: 'AI 图片',
          kind: 'image',
          content: 'data:image/png;base64,aGVsbG8=',
        }),
      }}
      threadId="thread"
      callId="call"
      onEdit={edit}
      onOpen={open}
    />,
  );
  const image = await screen.findByAltText('AI 生成的图片');
  expect(image.getAttribute('src')).toBe('data:image/png;base64,aGVsbG8=');
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('继续修改'));
  expect(edit).toHaveBeenCalledWith('artifact');
  fireEvent.click(screen.getByText('打开图片'));
  expect(open).toHaveBeenCalledWith('artifact');
});

it('图片弹窗草稿失败保留，取消关闭后恢复干净状态并通知父级离开守卫', async () => {
  const upsertImageModel = vi.fn(async () => {
    throw new Error('图片服务正在使用中，请稍后保存。');
  });
  const onFormState = vi.fn();
  render(
    <ImageSettings
      onFormState={onFormState}
      ports={{
        getImageSettings: async () => singleView,
        upsertImageModel,
      }}
    />,
  );
  await screen.findByText('Flash');
  fireEvent.click(screen.getByRole('button', { name: '编辑 Flash' }));
  fireEvent.change(screen.getByLabelText('图片接口地址'), {
    target: { value: 'https://different.example/api/v3/' },
  });
  expect(upsertImageModel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
  await screen.findByText('图片服务正在使用中，请稍后保存。');
  expect((screen.getByLabelText('图片接口地址') as HTMLInputElement).value).toBe(
    'https://different.example/api/v3/',
  );
  await waitFor(() => expect(onFormState).toHaveBeenLastCalledWith({ dirty: true, busy: false }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(onFormState).toHaveBeenLastCalledWith({ dirty: false, busy: false }));
});

it('支持多图片模型列表：添加、切换默认、定向测试与删除', async () => {
  const multiView: ImageSettingsView = {
    ...singleView,
    enabled: true,
    hasKey: true,
    sharedArkAvailable: true,
    sharedArkKeyLast4: '1111',
    model: 'ark-flash',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    configuredModels: [
      {
        id: 'ark-flash',
        name: 'Seedream 5.0 Flash',
        provider: 'ark-seedream',
        upstreamModel: 'doubao-seedream-5-0-flash-260915',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        hasKey: true,
        keySource: 'shared-ark',
        keyLast4: '1111',
      },
      {
        id: 'openai-img',
        name: 'OpenAI GPT Image 1',
        provider: 'openai-images',
        upstreamModel: 'gpt-image-1',
        baseUrl: 'https://api.openai.com/v1/',
        hasKey: true,
        keySource: 'dedicated',
        keyLast4: '2222',
      },
    ],
  };
  const saveImageSettings = vi.fn(async (input) => ({
    ...multiView,
    model: input.model,
    baseUrl: input.baseUrl,
  }));
  const upsertImageModel = vi.fn(async (input) => ({
    ...multiView,
    configuredModels: [
      ...(multiView.configuredModels ?? []),
      {
        id: 'ark-pro',
        name: input.name ?? input.upstreamModel,
        provider: input.provider,
        upstreamModel: input.upstreamModel,
        baseUrl: input.baseUrl,
        hasKey: Boolean(input.apiKey || input.reuseSharedArkKey),
        keySource: input.reuseSharedArkKey ? ('shared-ark' as const) : ('dedicated' as const),
      },
    ],
  }));
  const deleteImageModel = vi.fn(async ({ id }: { id: string }) => ({
    ...multiView,
    configuredModels: multiView.configuredModels?.filter((m) => m.id !== id),
  }));
  const verifyImageConnection = vi.fn(async () => 'OpenAI 目录验证通过');

  render(
    <ImageSettings
      ports={{
        getImageSettings: async () => multiView,
        saveImageSettings,
        upsertImageModel,
        deleteImageModel,
        verifyImageConnection,
      }}
    />,
  );

  await screen.findByText('Seedream 5.0 Flash');
  fireEvent.click(screen.getByRole('button', { name: '设为默认' }));
  await waitFor(() =>
    expect(saveImageSettings).toHaveBeenCalledWith({
      enabled: true,
      model: 'openai-img',
      baseUrl: 'https://api.openai.com/v1/',
    }),
  );

  fireEvent.click(screen.getByRole('button', { name: '测试 OpenAI GPT Image 1 连接' }));
  await waitFor(() =>
    expect(verifyImageConnection).toHaveBeenCalledWith({ modelId: 'openai-img' }),
  );

  fireEvent.click(screen.getByRole('button', { name: '添加图片模型' }));
  fireEvent.change(screen.getByLabelText('图片上游模型 ID'), {
    target: { value: 'doubao-seedream-5-0-pro-260628' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存图片模型' }));
  await waitFor(() =>
    expect(upsertImageModel).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'ark-seedream',
        upstreamModel: 'doubao-seedream-5-0-pro-260628',
        reuseSharedArkKey: true,
      }),
    ),
  );

  fireEvent.click(screen.getByRole('button', { name: '删除 Seedream 5.0 Flash' }));
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(deleteImageModel).toHaveBeenCalledWith({ id: 'ark-flash' }));
});
