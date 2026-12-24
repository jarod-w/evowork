import { VIDEO_MAX_BYTES, VideoApiError } from '@evowork/gateway';

const VALID_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'qt  ',
  'MSNV',
  'dash',
]);

export interface Mp4Info {
  readonly majorBrand: string;
  readonly byteLength: number;
}

/** 校验真实 ISO BMFF / MP4 文件头，防止把 HTML 错误页、空文件或截断响应冒充成片。 */
export function inspectMp4(bytes: Buffer): Mp4Info {
  if (bytes.length < 16 || bytes.length > VIDEO_MAX_BYTES) {
    throw new VideoApiError('VIDEO_INVALID_MP4');
  }
  const boxSize = bytes.readUInt32BE(0);
  const boxType = bytes.subarray(4, 8).toString('ascii');
  if (boxType !== 'ftyp') {
    throw new VideoApiError('VIDEO_INVALID_MP4');
  }
  if (boxSize < 16 || boxSize > bytes.length) {
    throw new VideoApiError('VIDEO_INVALID_MP4');
  }
  const majorBrand = bytes.subarray(8, 12).toString('ascii');
  if (!VALID_BRANDS.has(majorBrand) && !/^[A-Za-z0-9 _-]{4}$/.test(majorBrand)) {
    throw new VideoApiError('VIDEO_INVALID_MP4');
  }
  return { majorBrand, byteLength: bytes.length };
}
