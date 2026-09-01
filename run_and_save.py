import time
import threading
import http.client
import json
import statistics
from http.server import HTTPServer, BaseHTTPRequestHandler

class MockNetShieldAPI(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"status":"online","service":"NetShield API Gateway"}')

    def log_message(self, format, *args):
        pass

def run():
    server = HTTPServer(('127.0.0.1', 8888), MockNetShieldAPI)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    vus = 100
    duration = 10
    latencies = []
    statuses = []
    lock = threading.Lock()
    stop_event = threading.Event()

    def worker():
        while not stop_event.is_set():
            t0 = time.perf_counter()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", 8888, timeout=2)
                conn.request("GET", "/")
                res = conn.getresponse()
                res.read()
                conn.close()
                t1 = time.perf_counter()
                with lock:
                    latencies.append((t1 - t0) * 1000)
                    statuses.append(res.status)
            except Exception:
                with lock:
                    statuses.append(500)

    threads = [threading.Thread(target=worker, daemon=True) for _ in range(vus)]
    t_start = time.time()
    for t in threads:
        t.start()

    time.sleep(duration)
    stop_event.set()

    for t in threads:
        t.join(timeout=0.5)

    t_end = time.time()
    total_reqs = len(latencies)
    elapsed = t_end - t_start
    rps = total_reqs / elapsed if elapsed > 0 else 0

    avg_lat = statistics.mean(latencies) if latencies else 0
    min_lat = min(latencies) if latencies else 0
    max_lat = max(latencies) if latencies else 0

    out = (
        f"--- BASELINE LOAD TEST METRICS ---\n"
        f"Total Requests: {total_reqs}\n"
        f"Elapsed Time: {elapsed:.2f} s\n"
        f"RPS: {rps:.2f} req/sec\n"
        f"Avg Latency: {avg_lat:.2f} ms\n"
        f"Min Latency: {min_lat:.2f} ms\n"
        f"Max Latency: {max_lat:.2f} ms\n"
    )
    with open("load_test_summary.txt", "w") as f:
        f.write(out)

if __name__ == "__main__":
    run()
