import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Pixel 6 模拟器按相机裁剪区取景。直接绘制桌面当前的二维码，避免写出配对明文。
export async function camera(page) {
  const data = await page.getByRole('img', { name: '绑定手机配对二维码' }).evaluate((svg) => {
    const canvas = svg.ownerDocument.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const side = svg.viewBox.baseVal.width;
    const size = 2;
    ctx.translate(
      Math.floor((canvas.width - side * size) / 2 - 145),
      Math.floor((canvas.height - side * size) / 2),
    );
    ctx.scale(size, size);
    ctx.fillStyle = 'black';
    const path = svg.querySelector('path');
    ctx.fill(new svg.ownerDocument.defaultView.Path2D(path.getAttribute('d')));
    return canvas.toDataURL('image/png').split(',')[1];
  });
  writeFileSync(join(process.env.ANDROID_AVD_HOME, 'qr.png'), Buffer.from(data, 'base64'));
}
