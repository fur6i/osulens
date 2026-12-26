"""Private loopback instance owned by the Windows window. No browser launch."""
import secrets
import struct
import sys
import threading
import zlib

from app import Handler, ROOT, make_server


def save_card(root, pixels):
    """Encode fixed-size RGBA. No client filenames, arbitrary bytes or metadata."""
    if len(pixels) != 1200*780*4:
        raise ValueError("Invalid card size.")
    folder = root / "exports"
    folder.mkdir(exist_ok=True)
    if folder.is_symlink() or folder.is_junction() or folder.resolve().parent != root.resolve():
        raise ValueError("The exports folder must be a local directory.")

    def chunk(name, data):
        return struct.pack(">I",len(data)) + name + data + struct.pack(">I",zlib.crc32(name+data))

    header = struct.pack(">IIBBBBB",1200,780,8,6,0,0,0)
    rows = b"".join(b"\0"+pixels[i:i+4800] for i in range(0,len(pixels),4800))
    out = folder / ("osu-lens-" + secrets.token_hex(5) + ".png")
    with out.open("xb") as file:
        file.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",header)
                   + chunk(b"IDAT",zlib.compress(rows)) + chunk(b"IEND",b""))
    return out


class WindowHandler(Handler):
    def export_card(self):
        size = 1200*780*4
        if self.headers.get("Content-Length") != str(size):
            return self.reply(400, "Invalid card size.")
        file = save_card(self.server.database.parent, self.rfile.read(size))
        return self.reply(200, str(file))

    def handle_request(self):
        if self.headers.get("X-OsuLens-Window") != self.server.window_key:
            return self.reply(403, "Use the osu!lens desktop window.")
        return super().handle_request()


def serve(database, port=8767):
    with make_server(database, port, handler=WindowHandler) as server:
        server.window_key = secrets.token_urlsafe(32)
        worker = threading.Thread(target=server.serve_forever, args=(.1,), daemon=True)
        worker.start()
        try:
            print(server.server_port, server.window_key, flush=True)
            # Losing our parent also closes the pipe. Never leave a hidden listener.
            sys.stdin.buffer.read(1)
        finally:
            server.archive_stop.set()
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    serve(ROOT / "local" / "history.sqlite3")
