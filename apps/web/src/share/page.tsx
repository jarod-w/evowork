/**
 * `/s/<share-id>` —— 给链接接收方看的一页（Q41 / 08 §7.4）。
 */
import { useEffect, useState } from 'react';

import {
  fallbackName,
  fetchBytes,
  fetchShare,
  fileNameFromHash,
  formatBytes,
  formatRemaining,
  shareIdFromPath,
  typeLabel,
  unlock,
  type ShareView,
} from './api.js';

type Phase =
  | { kind: 'loading' }
  | { kind: 'bad-link' }
  | { kind: 'offline' }
  | { kind: 'ready'; view: ShareView };

export interface SharePageProps {
  readonly pathname?: string;
  readonly hash?: string;
}

function fileBadgeCode(contentType: string): string {
  if (contentType.includes('spreadsheet') || contentType.includes('excel')) return 'XLSX';
  if (contentType.includes('wordprocessing') || contentType.includes('msword')) return 'DOCX';
  if (contentType.includes('presentation') || contentType.includes('powerpoint')) return 'PPTX';
  if (contentType === 'application/pdf') return 'PDF';
  return 'FILE';
}

export function SharePage(props: SharePageProps = {}) {
  const pathname = props.pathname ?? window.location.pathname;
  const hash = props.hash ?? window.location.hash;
  const id = shareIdFromPath(pathname);
  const name = fileNameFromHash(hash);

  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [grant, setGrant] = useState<string | undefined>();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pwError, setPwError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | undefined>();
  const [previewBlob, setPreviewBlob] = useState<Blob | undefined>();
  const [downloadError, setDownloadError] = useState<string | undefined>();

  useEffect(() => {
    if (!id) {
      setPhase({ kind: 'bad-link' });
      return;
    }
    void fetchShare(id).then((view) => {
      setPhase(view ? { kind: 'ready', view } : { kind: 'offline' });
    });
  }, [id]);

  const meta = phase.kind === 'ready' ? phase.view.meta : undefined;
  const invalid: InvalidState | undefined =
    phase.kind === 'ready' && phase.view.state !== 'active' ? phase.view.state : undefined;
  const unlocked = meta !== undefined && (!meta.hasPassword || grant !== undefined);

  useEffect(() => {
    if (!id || !meta?.previewable || !unlocked || preview !== undefined) return;
    void fetchBytes(id, grant).then((blob) => {
      if (blob) {
        setPreviewBlob(blob);
        setPreview(URL.createObjectURL(blob));
      }
    });
  }, [id, meta, unlocked, grant, preview]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  async function onUnlock() {
    if (!id) return;
    setBusy(true);
    setPwError(undefined);
    const got = await unlock(id, password);
    setBusy(false);
    if (!got) {
      setPwError('密码不对，或者这个链接已经失效了。');
      return;
    }
    setGrant(got);
  }

  async function onDownload() {
    if (!id || !meta) return;
    setDownloadError(undefined);
    let blob = previewBlob;
    if (!blob) {
      setBusy(true);
      blob = await fetchBytes(id, grant);
      setBusy(false);
    }
    if (!blob) {
      setDownloadError('没能取到这个文件，可能刚刚失效了。');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name ?? fallbackName(id, meta.contentType);
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="sh-page">
      <header className="sh-top">
        <span className="sh-brand">
          <svg className="sh-logo" viewBox="0 0 32 32" aria-hidden="true">
            <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)" />
            <path
              d="M10 11h12M10 16h8M10 21h12"
              stroke="var(--text-inverse)"
              strokeWidth="2.2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
          EvoWork
        </span>
      </header>

      <main className="sh-main">
        {phase.kind === 'loading' ? <p className="sh-muted">正在打开…</p> : null}

        {phase.kind === 'bad-link' ? (
          <Invalid title="这个链接不对" body="地址里没有分享编号。请检查链接是否被截断了。" />
        ) : null}

        {phase.kind === 'offline' ? (
          <Invalid title="打不开这个链接" body="连不上分享服务，稍后再试。" />
        ) : null}

        {invalid ? (
          <Invalid title={INVALID_TITLE[invalid]} body={INVALID_BODY[invalid]} name={name} />
        ) : null}

        {phase.kind === 'ready' && meta ? (
          <section className="sh-card">
            <div className="sh-head-row">
              <div className="sh-head">
                <span className="sh-name">{name ?? '（文件名未随链接传来）'}</span>
                <span className="sh-meta">
                  <span className="sh-badge">{typeLabel(meta.contentType)}</span>
                  <span>{formatBytes(meta.sizeBytes)}</span>
                  <span>·</span>
                  <span>{formatRemaining(meta.expiresAt)}</span>
                </span>
              </div>
              {unlocked ? (
                <button
                  className="sh-btn sh-primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void onDownload()}
                >
                  {busy ? '准备中…' : '下载'}
                </button>
              ) : null}
            </div>

            {meta.hasPassword && !unlocked ? (
              <form
                className="sh-lock"
                onSubmit={(e) => {
                  e.preventDefault();
                  void onUnlock();
                }}
              >
                <label className="sh-label" htmlFor="sh-pw">
                  这个分享设了访问密码
                </label>
                <div className="sh-row">
                  <input
                    id="sh-pw"
                    className="sh-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    className="sh-btn"
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? '隐藏' : '显示'}
                  </button>
                  <button
                    className="sh-btn sh-primary"
                    type="submit"
                    disabled={busy || password === ''}
                  >
                    {busy ? '校验中…' : '解锁'}
                  </button>
                </div>
                {pwError ? <p className="sh-error">{pwError}</p> : null}
                <p className="sh-muted">密码仅在本地计算校验摘要，不会明文发送。</p>
              </form>
            ) : null}

            {unlocked ? (
              <>
                {meta.previewable ? (
                  <Preview contentType={meta.contentType} url={preview} />
                ) : (
                  <div className="sh-tile">
                    <div className="sh-tile-icon" aria-hidden="true">
                      {fileBadgeCode(meta.contentType)}
                    </div>
                    <div className="sh-tile-body">
                      <div className="sh-tile-title">仅支持下载后本地查看</div>
                      <p className="sh-muted">
                        为保证文档格式完整与访问安全，办公文件不在浏览器里打开，请下载后使用本机办公软件查看。
                      </p>
                    </div>
                  </div>
                )}

                {downloadError ? <p className="sh-error">{downloadError}</p> : null}

                <div className="sh-footer-row">
                  <p className="sh-muted">
                    仅在已安装 EvoWork 且本机存在对应产物时生效，不会把文件同步过来。
                  </p>
                  <a className="sh-link" href={`evowork://share/${meta.id}`}>
                    在 EvoWork 中打开
                  </a>
                </div>
              </>
            ) : null}
          </section>
        ) : null}

        <p className="sh-foot">链接到期后云端副本将自动删除，分享者随时可以撤销访问。</p>
      </main>
    </div>
  );
}

type InvalidState = Exclude<ShareView['state'], 'active'>;

const INVALID_TITLE: Record<InvalidState, string> = {
  expired: '这个链接已经过期',
  revoked: '这个分享已经被撤销',
  missing: '找不到这个分享',
};

const INVALID_BODY: Record<InvalidState, string> = {
  expired: '云端副本已经自动删除。需要的话，请联系分享者重新发送。',
  revoked: '分享者撤销了访问权限，云端副本已经删除。',
  missing: '链接可能输入有误，或该分享已经失效。',
};

function Invalid(props: {
  readonly title: string;
  readonly body: string;
  readonly name?: string | undefined;
}) {
  return (
    <section className="sh-card sh-invalid">
      <h1 className="sh-title">{props.title}</h1>
      {props.name ? <p className="sh-name-dim">{props.name}</p> : null}
      <p className="sh-muted">{props.body}</p>
    </section>
  );
}

function Preview(props: { readonly contentType: string; readonly url: string | undefined }) {
  if (!props.url) return <p className="sh-muted">正在加载预览…</p>;
  if (props.contentType === 'application/pdf') {
    return (
      <>
        <iframe className="sh-preview" src={props.url} sandbox="" title="预览" />
        <p className="sh-muted">
          如当前浏览器限制沙箱内 PDF 显示，请点击右上角「下载」在本地查看。
        </p>
      </>
    );
  }
  return <img className="sh-preview" src={props.url} alt="预览" />;
}
