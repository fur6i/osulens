import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from http.client import HTTPConnection


class DesktopTests(unittest.TestCase):
    def test_fixed_size_card_image_stays_inside_exports(self):
        from desktop_server import save_card
        import zlib
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(ValueError):
                save_card(root, b"not pixels")
            pixels = bytes([20,180,120,255])*(1200*780)
            out = save_card(root, pixels)
            self.assertEqual(out.parent,root/"exports")
            self.assertNotEqual(out,save_card(root,pixels))
            png = out.read_bytes()
            self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))
            self.assertEqual(zlib.decompress(png[41:-16]),(b"\0"+pixels[:4800])*780)

    def test_desktop_requires_its_window_and_stops_on_pipe_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            program = "from desktop_server import serve; from pathlib import Path; import sys; serve(Path(sys.argv[1]),0)"
            with subprocess.Popen([sys.executable, "-c", program, str(Path(tmp)/"test.db")],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
                try:
                    port, token = child.stdout.readline().strip().split(" ")
                    def request(path, **headers):
                        with self.subTest(path=path):
                            conn = HTTPConnection("127.0.0.1",int(port),timeout=3)
                            try:
                                conn.request("GET",path,headers=headers)
                                response = conn.getresponse()
                                return response.status, response.read()
                            finally:
                                conn.close()
                    self.assertEqual(request("/")[0],403)
                    auth = {"X-OsuLens-Window":token}
                    self.assertEqual(request("/",**auth)[0],200)
                    self.assertEqual(request("/api/plays",**auth)[0],403)
                    auth["X-OsuLens"]="1"
                    self.assertEqual(request("/api/plays",Origin="https://invalid.example",**auth)[0],403)
                    self.assertEqual(request("/api/plays",**auth),(200,b"[]"))
                    self.assertEqual(request("/api/archive",**auth)[0],200)
                    self.assertFalse(json.loads(request("/api/archive",**auth)[1])["running"])
                    for headers,size,status in [({},3,403),(auth,3,400),(auth,1200*780*4,200)]:
                        conn = HTTPConnection("127.0.0.1",int(port),timeout=5)
                        try:
                            conn.request("POST","/api/card/export",bytes(size),
                                         dict(headers,Origin=f"http://127.0.0.1:{port}"))
                            response = conn.getresponse()
                            self.assertEqual(response.status,status)
                            if status == 200:
                                self.assertEqual(Path(json.loads(response.read())).parent,Path(tmp)/"exports")
                        finally:
                            conn.close()
                finally:
                    child.stdin.close()
                    self.assertEqual(child.wait(timeout=5),0)
