import { MIMEType } from 'node:util';

/** 只有显式接受 SSE 的 Responses 调方才接收流式错误；通配符沿用普通 HTTP 错误。 */
export function acceptsEventStream(accept: string | undefined): boolean {
  // 引号内的逗号属于参数值，不能把它当作下一个媒体类型的开头。
  const ranges = accept?.match(/(?:[^",]|"(?:[^"\\]|\\.)*")+/g) ?? [];
  return ranges.some((range) => {
    try {
      const media = new MIMEType(range.trim());
      const quality = media.params.get('q');
      return (
        media.essence === 'text/event-stream' &&
        (quality === null ||
          (/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(quality) && Number(quality) > 0))
      );
    } catch {
      return false;
    }
  });
}
