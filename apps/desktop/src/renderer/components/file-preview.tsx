import { useEffect, useRef, useState } from 'react';

import type {
  FileAnnotationRegion,
  FileAnnotationView,
  FilePreviewView,
} from '../../shared/ipc.js';
import { EmptyState } from './primitives.js';
import { renderMarkdown } from './item-renderers.js';
import { ArtifactOpenMenu, type ArtifactOpenActions } from './menu.js';

const LOCAL_PREVIEW_CSP =
  "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline';";

export function sandboxedHtml(content: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${LOCAL_PREVIEW_CSP}">${content}`;
}

type RegionPoint = Readonly<{ x: number; y: number }>;

function regionPoint(event: React.PointerEvent<HTMLElement>): RegionPoint {
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = bounds.width <= 0 ? 0 : ((event.clientX - bounds.left) / bounds.width) * 100;
  const y = bounds.height <= 0 ? 0 : ((event.clientY - bounds.top) / bounds.height) * 100;
  return {
    x: Math.max(0, Math.min(100, x)),
    y: Math.max(0, Math.min(100, y)),
  };
}

export function normalizeAnnotationRegion(
  start: RegionPoint,
  end: RegionPoint,
  page?: number,
): FileAnnotationRegion {
  const round = (value: number): number => Math.round(value * 10) / 10;
  return {
    x: round(Math.min(start.x, end.x)),
    y: round(Math.min(start.y, end.y)),
    width: round(Math.abs(end.x - start.x)),
    height: round(Math.abs(end.y - start.y)),
    ...(page === undefined ? {} : { page }),
  };
}

const SOURCE_TOKEN =
  /(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|function|class|interface|type|import|export|from|return|if|else|for|while|async|await|def|fn|struct|impl|pub|use|package|func|SELECT|FROM|WHERE|JOIN|CREATE)\b|\b\d+(?:\.\d+)?\b)/g;

function highlightedSource(content: string) {
  return content.split(SOURCE_TOKEN).map((part, index) => {
    if (!part) return null;
    if (index % 2 === 0) return part;
    const kind =
      part.startsWith('//') || part.startsWith('#')
        ? 'comment'
        : part.startsWith('"') || part.startsWith("'")
          ? 'string'
          : /^\d/.test(part)
            ? 'number'
            : 'keyword';
    return (
      <span key={index} data-token={kind}>
        {part}
      </span>
    );
  });
}

function formatVideoTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function FilePreview({
  preview,
  onAnnotate,
  artifactOpenActions,
}: {
  readonly preview: FilePreviewView | null;
  readonly onAnnotate?: ((annotation: FileAnnotationView) => void) | undefined;
  readonly artifactOpenActions?: ArtifactOpenActions | undefined;
}) {
  const contentRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const regionStartRef = useRef<RegionPoint | null>(null);
  const [quote, setQuote] = useState('');
  const [comment, setComment] = useState('');
  const [annotating, setAnnotating] = useState(false);
  const [region, setRegion] = useState<FileAnnotationRegion | undefined>(undefined);
  const [pdfPage, setPdfPage] = useState('1');
  const [videoError, setVideoError] = useState(false);
  useEffect(() => {
    setQuote('');
    setComment('');
    setAnnotating(false);
    setRegion(undefined);
    setPdfPage('1');
    setVideoError(false);
    regionStartRef.current = null;
  }, [preview?.name, preview?.content]);
  if (!preview) return <EmptyState title="选择一个文件" hint="文件内容会在这里预览。" />;
  if (preview.kind === 'unsupported') {
    return (
      <EmptyState
        title={preview.name}
        hint={preview.message ?? '暂不支持内嵌预览。'}
        action={
          preview.artifactId && artifactOpenActions ? (
            <ArtifactOpenMenu
              artifactId={preview.artifactId}
              artifactName={preview.name}
              actions={artifactOpenActions}
            />
          ) : undefined
        }
      />
    );
  }
  const captureSelection = (): void => {
    const selection = window.getSelection();
    const root = contentRef.current;
    if (!selection || selection.isCollapsed || !root) return;
    const anchor = selection.anchorNode;
    const focus = selection.focusNode;
    if (!anchor || !focus || !root.contains(anchor) || !root.contains(focus)) return;
    setQuote(selection.toString().trim().slice(0, 500));
  };
  const renderedPages = preview.pages;
  const displayedPage = Math.min(
    renderedPages?.length || Infinity,
    Math.max(1, Math.trunc(Number(pdfPage)) || 1),
  );
  const regionPage = preview.kind === 'pdf' ? displayedPage : undefined;
  const selectPage = (value: number) => {
    setPdfPage(String(Math.min(renderedPages?.length || Infinity, Math.max(1, value || 1))));
    setRegion(undefined);
  };
  const updateRegion = (event: React.PointerEvent<HTMLElement>): void => {
    if (!regionStartRef.current) return;
    setRegion(normalizeAnnotationRegion(regionStartRef.current, regionPoint(event), regionPage));
  };
  const regionPreview =
    preview.kind === 'image' || preview.kind === 'pdf' ? (
      <div className="ew-file-region-surface" data-annotating={annotating ? 'true' : 'false'}>
        {preview.kind === 'image' ? (
          <img className="ew-file-preview-image" src={preview.content} alt={preview.name} />
        ) : renderedPages?.length ? (
          <img
            className="ew-file-preview-image"
            src={renderedPages[displayedPage - 1]}
            alt={`${preview.name} 第 ${displayedPage} 页`}
          />
        ) : (
          <iframe
            className="ew-file-preview-frame"
            title={preview.name}
            sandbox=""
            referrerPolicy="no-referrer"
            src={preview.content}
          />
        )}
        {annotating ? (
          <div
            className="ew-file-region-layer"
            role="application"
            aria-label="选择批注区域"
            onPointerDown={(event) => {
              const start = regionPoint(event);
              regionStartRef.current = start;
              setRegion(normalizeAnnotationRegion(start, start, regionPage));
            }}
            onPointerMove={updateRegion}
            onPointerUp={(event) => {
              updateRegion(event);
              regionStartRef.current = null;
            }}
            onPointerCancel={() => {
              regionStartRef.current = null;
            }}
          >
            {region && region.width > 0 && region.height > 0 ? (
              <span
                className="ew-file-region-selection"
                style={{
                  left: `${region.x}%`,
                  top: `${region.y}%`,
                  width: `${region.width}%`,
                  height: `${region.height}%`,
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    ) : null;
  return (
    <section className="ew-file-preview-text" aria-label={`文件预览：${preview.name}`}>
      <div className="ew-file-preview-toolbar">
        <strong>{preview.name}</strong>
        <div className="ew-file-preview-actions">
          {preview.artifactId && artifactOpenActions ? (
            <ArtifactOpenMenu
              artifactId={preview.artifactId}
              artifactName={preview.name}
              actions={artifactOpenActions}
            />
          ) : null}
          {onAnnotate ? (
            <button
              type="button"
              className="ew-pill-button"
              onClick={() =>
                setAnnotating((value) => {
                  const next = !value;
                  if (next && preview.kind === 'video') {
                    const current = videoRef.current?.currentTime ?? 0;
                    if (current > 0) setQuote(`时间点 ${formatVideoTime(current)}`);
                  }
                  return next;
                })
              }
            >
              添加批注
            </button>
          ) : null}
        </div>
      </div>
      {preview.message ? <p>{preview.message}</p> : null}
      {renderedPages?.length ? (
        <div className="ew-file-preview-toolbar ew-pdf-pages-toolbar" aria-label="PDF 翻页">
          <button
            className="ew-pill-button"
            type="button"
            disabled={displayedPage <= 1}
            onClick={() => selectPage(displayedPage - 1)}
          >
            上一页
          </button>
          <label className="ew-file-annotation-page">
            第{' '}
            <input
              aria-label="预览页码"
              type="number"
              min={1}
              max={renderedPages.length}
              value={displayedPage}
              onChange={(event) => selectPage(Number(event.target.value))}
            />{' '}
            页，共 {preview.pageCount ?? renderedPages.length} 页
          </label>
          <button
            className="ew-pill-button"
            type="button"
            disabled={displayedPage >= renderedPages.length}
            onClick={() => selectPage(displayedPage + 1)}
          >
            下一页
          </button>
        </div>
      ) : null}
      {preview.truncated ? <p>文件较大，只显示前 1 MB。</p> : null}
      {preview.kind === 'image' || preview.kind === 'pdf' ? (
        regionPreview
      ) : preview.kind === 'video' ? (
        videoError || !preview.content ? (
          <div className="ew-file-preview-video-error" role="alert">
            <p>当前视频编码暂不支持内嵌播放，可以用系统应用打开。</p>
            {preview.artifactId && artifactOpenActions?.onOpenFile ? (
              <button
                type="button"
                className="ew-pill-button"
                onClick={() => artifactOpenActions.onOpenFile?.(preview.artifactId!)}
              >
                用系统应用打开
              </button>
            ) : null}
          </div>
        ) : (
          <div className="ew-file-preview-video-wrap">
            <video
              ref={videoRef}
              className="ew-file-preview-video"
              src={preview.content}
              controls
              preload="metadata"
              playsInline
              aria-label={`视频预览：${preview.name}`}
              onError={() => setVideoError(true)}
            />
          </div>
        )
      ) : preview.kind === 'html' ? (
        <iframe
          className="ew-file-preview-frame"
          title={`网页预览：${preview.name}`}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={sandboxedHtml(preview.content ?? '')}
        />
      ) : preview.kind === 'markdown' ? (
        <article
          ref={(node) => {
            contentRef.current = node;
          }}
          className="ew-markdown ew-file-preview-markdown"
          onMouseUp={captureSelection}
          dangerouslySetInnerHTML={renderMarkdown(preview.content ?? '')}
        />
      ) : (
        <pre
          ref={(node) => {
            contentRef.current = node;
          }}
          data-language={preview.language}
          onMouseUp={captureSelection}
        >
          {preview.kind === 'source' ? highlightedSource(preview.content ?? '') : preview.content}
        </pre>
      )}
      {annotating ? (
        <div className="ew-file-annotation">
          {preview.kind === 'pdf' ? (
            <label className="ew-file-annotation-page">
              <span>PDF 页码</span>
              <input
                aria-label="PDF 页码"
                type="number"
                min={1}
                value={pdfPage}
                onChange={(event) => {
                  setPdfPage(event.target.value);
                  setRegion(undefined);
                }}
              />
            </label>
          ) : null}
          {quote ? (
            <blockquote>{quote}</blockquote>
          ) : preview.kind === 'image' || preview.kind === 'pdf' ? (
            <p>{region ? '已选择区域；可重新拖动调整。' : '在预览上拖动以选择批注区域。'}</p>
          ) : preview.kind === 'video' ? (
            <p>暂停到需要修改的画面再添加批注，会自动记录时间点。</p>
          ) : (
            <p>未选中文字时，批注将关联整个文件。</p>
          )}
          <textarea
            aria-label="批注内容"
            value={comment}
            placeholder="说明希望如何修改…"
            onChange={(event) => setComment(event.target.value)}
          />
          <button
            type="button"
            className="ew-pill-button"
            disabled={!comment.trim()}
            onClick={() => {
              if (!comment.trim()) return;
              onAnnotate?.({
                fileName: preview.name,
                ...(quote ? { quote } : {}),
                ...(region && region.width > 0 && region.height > 0 ? { region } : {}),
                comment: comment.trim(),
              });
              setComment('');
              setQuote('');
              setRegion(undefined);
              setAnnotating(false);
            }}
          >
            加入修改请求
          </button>
        </div>
      ) : null}
    </section>
  );
}
