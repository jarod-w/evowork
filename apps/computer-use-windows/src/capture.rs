use crate::state::*;
use std::{
    mem::size_of,
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{factory, Interface},
    Graphics::{
        Capture::*,
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Security::Authorization::AppCapabilityAccess::AppCapabilityAccessStatus,
    Win32::{
        Foundation::*,
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dwm::*, Dxgi::IDXGIDevice, Gdi::*,
        },
        Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
        System::WinRT::{Direct3D11::*, Graphics::Capture::IGraphicsCaptureItemInterop},
        UI::WindowsAndMessaging::{GetWindowDisplayAffinity, GetWindowRect},
    },
};

pub fn capture(hwnd: HWND, win: &Window) -> Res<(String, String)> {
    pixel_len(win.width, win.height)?;
    let mut affinity = 0;
    unsafe {
        if GetWindowDisplayAffinity(hwnd, &mut affinity).is_ok() && affinity != 0 {
            return Err(DENY);
        }
        let pixels = match wgc(hwnd, win.width, win.height) {
            Ok(Some(bytes)) => bytes,
            _ => {
                crate::monitor::guard()?;
                print(hwnd, win.width, win.height)?
            }
        };
        // 成功捕获的全黑窗口不再尝试其它后端。
        image(win.width, win.height, pixels)
    }
}

pub(super) unsafe fn print(hwnd: HWND, width: i32, height: i32) -> Res<Vec<u8>> {
    let len = pixel_len(width, height)?;
    let dc = GetWindowDC(hwnd);
    if dc.is_invalid() {
        return Err(DENY);
    }
    let result = (|| {
        let buffer = CreateCompatibleDC(dc);
        if buffer.is_invalid() {
            return Err(DENY);
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, None, 0);
        let result = if let Ok(bitmap) = bitmap {
            let old = SelectObject(buffer, bitmap);
            let result = if !bits.is_null()
                && !old.is_invalid()
                && PrintWindow(hwnd, buffer, PRINT_WINDOW_FLAGS(2)).as_bool()
                && GdiFlush().as_bool()
            {
                Ok(std::slice::from_raw_parts(bits.cast::<u8>(), len).to_vec())
            } else {
                Err(DENY)
            };
            let _ = SelectObject(buffer, old);
            let _ = DeleteObject(bitmap);
            result
        } else {
            Err(DENY)
        };
        let _ = DeleteDC(buffer);
        result
    })();
    ReleaseDC(hwnd, dc);
    result
}

pub(super) unsafe fn wgc(
    hwnd: HWND,
    width: i32,
    height: i32,
) -> windows::core::Result<Option<Vec<u8>>> {
    let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
    let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd)?;
    let size = item.Size()?;
    if pixel_len(width, height).is_err() || pixel_len(size.Width, size.Height).is_err() {
        return Ok(None);
    }
    // WGC 可省掉不可见的调整大小边框，补齐到 GetWindowRect 的物理像素坐标系。
    let (left, top) = if size.Width == width && size.Height == height {
        (0, 0)
    } else {
        let mut frame = RECT::default();
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect)?;
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut frame as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )?;
        if frame.left < rect.left
            || frame.top < rect.top
            || frame.right > rect.right
            || frame.bottom > rect.bottom
            || frame.right - frame.left != size.Width
            || frame.bottom - frame.top != size.Height
            || rect.right - rect.left != width
            || rect.bottom - rect.top != height
        {
            return Ok(None);
        }
        (
            (frame.left - rect.left) as usize,
            (frame.top - rect.top) as usize,
        )
    };
    let (mut device, mut context) = (None, None);
    D3D11CreateDevice(
        None,
        D3D_DRIVER_TYPE_HARDWARE,
        None,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        None,
        D3D11_SDK_VERSION,
        Some(&mut device),
        None,
        Some(&mut context),
    )?;
    let (Some(device), Some(context)) = (device, context) else {
        return Ok(None);
    };
    let dxgi: IDXGIDevice = device.cast()?;
    let surface_device: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi)?.cast()?;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &surface_device,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        2,
        size,
    )?;
    let session = pool.CreateCaptureSession(&item)?;
    let result = (|| {
        let _ = session.SetIsCursorCaptureEnabled(false);
        if session.IsBorderRequired().is_ok()
            && GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless)
                .and_then(|op| op.get())
                .is_ok_and(|s| s == AppCapabilityAccessStatus::Allowed)
        {
            let _ = session.SetIsBorderRequired(false);
        }
        session.StartCapture()?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(900) {
            let Ok(frame) = pool.TryGetNextFrame() else {
                thread::sleep(Duration::from_millis(12));
                continue;
            };
            if frame.ContentSize()? != size {
                frame.Close()?;
                return Ok(None);
            }
            let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
            let texture: ID3D11Texture2D = access.GetInterface()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            texture.GetDesc(&mut desc);
            if desc.Width != size.Width as u32 || desc.Height != size.Height as u32 {
                frame.Close()?;
                return Ok(None);
            }
            desc.Usage = D3D11_USAGE_STAGING;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.BindFlags = 0;
            desc.MiscFlags = 0;
            let mut staging = None;
            device.CreateTexture2D(&desc, None, Some(&mut staging))?;
            let Some(staging) = staging else {
                return Ok(None);
            };
            context.CopyResource(&staging, &texture);
            frame.Close()?;
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let stride = size.Width as usize * 4;
            let mut bytes = vec![0; width as usize * height as usize * 4];
            if !mapped.pData.is_null() && mapped.RowPitch as usize >= stride {
                for y in 0..size.Height as usize {
                    let row = mapped.pData.cast::<u8>().add(y * mapped.RowPitch as usize);
                    let offset = ((y + top) * width as usize + left) * 4;
                    bytes[offset..offset + stride]
                        .copy_from_slice(std::slice::from_raw_parts(row, stride));
                }
            }
            context.Unmap(&staging, 0);
            return Ok(Some(bytes));
        }
        Ok(None)
    })();
    let _ = session.Close();
    let _ = pool.Close();
    result
}
