"""Locate one control in a foreground Windows app and optionally click it."""
import argparse
import base64
import ctypes as C
from ctypes import wintypes as W
from io import BytesIO
import sys
from threading import Event, Thread
from time import perf_counter, sleep

import vision


class MouseInput(C.Structure):
    _fields_ = [("dx", W.LONG), ("dy", W.LONG), ("mouseData", W.DWORD),
                ("dwFlags", W.DWORD), ("time", W.DWORD), ("dwExtraInfo", C.c_size_t)]


class Input(C.Structure):
    _fields_ = [("type", W.DWORD), ("mouse", MouseInput)]


class Foreground:
    def __init__(self, expected_title):
        from PIL import ImageGrab
        self.grab = ImageGrab.grab
        self.user = C.WinDLL("user32", use_last_error=True)
        self.user.SetProcessDpiAwarenessContext.argtypes = [C.c_void_p]
        self.user.SetProcessDpiAwarenessContext(-4)
        self.user.GetForegroundWindow.restype = W.HWND
        self.user.GetWindowTextW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
        self.user.GetClientRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
        self.user.ClientToScreen.argtypes = [W.HWND, C.POINTER(W.POINT)]
        self.user.WindowFromPoint.argtypes = [W.POINT]
        self.user.WindowFromPoint.restype = W.HWND
        self.user.GetAncestor.argtypes = [W.HWND, W.UINT]
        self.user.GetAncestor.restype = W.HWND
        self.user.SendInput.argtypes = [W.UINT, C.POINTER(Input), C.c_int]
        self.user.SendInput.restype = W.UINT
        self.hwnd = self.user.GetForegroundWindow()
        title_buffer = C.create_unicode_buffer(512)
        self.user.GetWindowTextW(self.hwnd, title_buffer, len(title_buffer))
        title = title_buffer.value
        if not self.hwnd or expected_title.casefold() not in title.casefold():
            raise RuntimeError(f"Expected a foreground window containing {expected_title!r}, saw {title!r}")
        self.latest = None

    def bounds(self):
        if self.user.GetForegroundWindow() != self.hwnd:
            raise RuntimeError("The selected window lost focus")
        rect = W.RECT()
        offset = W.POINT()
        if not self.user.GetClientRect(self.hwnd, C.byref(rect)):
            raise RuntimeError("Could not read the selected window bounds")
        if not self.user.ClientToScreen(self.hwnd, C.byref(offset)):
            raise RuntimeError("Could not locate the selected window")
        if rect.right <= 0 or rect.bottom <= 0:
            raise RuntimeError("The selected window is empty")
        return (offset.x, offset.y, offset.x + rect.right, offset.y + rect.bottom)

    def capture(self):
        bounds = self.bounds()
        screenshot = self.grab(bbox=bounds, all_screens=True).convert("RGB")
        if self.bounds() != bounds:
            raise RuntimeError("The selected window moved during capture")
        return bounds, screenshot

    def observe(self, stop, ready):
        try:
            while not stop.is_set():
                start = perf_counter()
                self.latest = self.capture()
                ready.set()
                stop.wait(max(0, 1 / 30 - (perf_counter() - start)))
        except (RuntimeError, OSError) as error:
            self.latest = error
            ready.set()

    def validate(self, frame, x, y):
        from PIL import ImageChops, ImageStat
        bounds, screenshot = frame
        if not (0 <= x < screenshot.width and 0 <= y < screenshot.height):
            raise RuntimeError("The model did not locate a control inside the selected window")
        fresh_bounds, fresh = self.capture()
        if bounds != fresh_bounds:
            raise RuntimeError("The selected window moved during inference")
        box = (max(0, x - 24), max(0, y - 24), min(screenshot.width, x + 25), min(screenshot.height, y + 25))
        if ImageChops.difference(screenshot.crop(box), fresh.crop(box)).getbbox():
            raise RuntimeError("Pixels at the proposed click changed during inference")
        whole = ImageChops.difference(screenshot, fresh)
        if max(ImageStat.Stat(whole).mean) > 1.5:
            raise RuntimeError("The selected window changed during inference")
        point = W.POINT(bounds[0] + x, bounds[1] + y)
        hit = self.user.WindowFromPoint(point)
        if self.user.GetAncestor(hit, 2) != self.hwnd or self.bounds() != bounds:
            raise RuntimeError("The proposed click is obscured or the foreground window changed")
        return point, bounds

    def click(self, point, bounds):
        left, top, width, height = [self.user.GetSystemMetrics(i) for i in range(76, 80)]
        if not (left <= point.x < left + width and top <= point.y < top + height):
            raise RuntimeError("The click point is outside the visible desktop")
        x = round((point.x - left + 0.5) * 65536 / width)
        y = round((point.y - top + 0.5) * 65536 / height)
        if self.bounds() != bounds or self.user.GetAncestor(self.user.WindowFromPoint(point), 2) != self.hwnd:
            raise RuntimeError("The proposed click is no longer on the selected foreground window")
        if any(self.user.GetAsyncKeyState(key) & 0x8000 for key in (0x01, 0x02, 0x10, 0x11, 0x12)):
            raise RuntimeError("Release the mouse buttons and modifier keys before clicking")
        events = (Input * 3)(
            Input(0, MouseInput(x, y, 0, 0xC001, 0, 0)),
            Input(0, MouseInput(0, 0, 0, 0x0002, 0, 0)),
            Input(0, MouseInput(0, 0, 0, 0x0004, 0, 0)),
        )
        sent = self.user.SendInput(3, events, C.sizeof(Input))
        if sent == 2:
            self.user.SendInput(1, C.byref(events[2]), C.sizeof(Input))
        if sent != 3:
            raise RuntimeError("Windows did not accept the complete mouse input batch")


def predict(http, frame, target, mode):
    _, screenshot = frame
    image = BytesIO()
    screenshot.save(image, "PNG")
    url = "data:image/png;base64," + base64.b64encode(image.getvalue()).decode()
    instruction = f"Locate this requested control: {target}. Image size: {screenshot.width} by {screenshot.height} pixels."
    stream = vision.locate(http, url, instruction)
    try:
        if mode == "concurrent":
            return next(stream)
        return list(stream)[0]
    finally:
        stream.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--title", required=True, help="expected substring of the foreground window title")
    parser.add_argument("--target", required=True, help="visible control to locate")
    parser.add_argument("--mode", default="concurrent", choices=["concurrent", "sequential"])
    parser.add_argument("--click", action="store_true", help="send one click after revalidating the foreground window and pixels")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Windows is required")
    if not vision.KEY:
        parser.error("Set OPENAI_API_KEY before using Windows capture")
    if not args.title.strip() or not args.target.strip():
        parser.error("--title and --target must be nonempty")
    print(f"Focus {args.title!r} in the next four seconds. A screenshot will be sent to OpenAI.", flush=True)
    sleep(4)
    foreground = Foreground(args.title)
    stop, ready = Event(), Event()
    observer = None
    try:
        with vision.client() as http:
            if args.mode == "concurrent":
                observer = Thread(target=foreground.observe, args=(stop, ready), daemon=True)
                observer.start()
                if not ready.wait(5):
                    raise RuntimeError("No foreground screenshot became available")
            start = perf_counter()
            frame = foreground.latest if observer else foreground.capture()
            if isinstance(frame, Exception):
                raise frame
            action = predict(http, frame, args.target, args.mode)
            if isinstance(foreground.latest, Exception):
                raise foreground.latest
            point, bounds = foreground.validate(frame, action["x"], action["y"])
            if args.click:
                foreground.click(point, bounds)
            elapsed = (perf_counter() - start) * 1000
            print(f"{'Click sent' if args.click else 'Point validated'} at ({point.x}, {point.y}) in {elapsed:.1f} ms.")
    finally:
        stop.set()
        if observer:
            observer.join(timeout=1)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ImportError, OSError) as error:
        raise SystemExit(str(error))
