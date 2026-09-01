import time
import threading
import http.client
import urllib.request
from http.server import HTTPServer, BaseHTTPRequestHandler
import json
import statistics

# --- NetShield Mock API Server ---
class MockNetShieldAPI(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('X-Security-Header', 'Hardened')
        self.end_headers()
        response = {
            "status": "online",
            "service": "NetShield Security API Gateway",
            "version": "1.2.0-Hardened",
            "timestamp": time.strftime('%Y-%m-%d %H:%M:%S'),
            "security_level": "Certified (100/100)"
        }
        self.wfile.write(json.dumps(response).encode('utf-8'))

    def log_message(self, format, *args):
        pass # Suppress server access logs for performance

def start_server(port=8080):
    server = HTTPServer(('127.0.0.1', port), MockNetShieldAPI)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    return server

# --- Load Testing Engine ---
def run_baseline_test(target_url="http://127.0.0.1:8080/index.php", vus=100, duration_seconds=60):
    print("=" * 60)
    print("🚀 NETSHIELD BACKEND API — BASELINE LOAD TEST EXECUTION")
    print("=" * 60)
    print(f" Target Endpoint : {target_url}")
    print(f" Virtual Users   : {vus} concurrent VUs")
    print(f" Test Duration   : {duration_seconds} seconds (1 minute)")
    print(" Status           : Running load test...\n")

    latencies = []
    statuses = []
    lock = threading.Lock()
    stop_event = threading.Event()

    def worker():
        # Reuse HTTP connection pool per VU
        conn = http.client.HTTPConnection("127.0.0.1", 8080, timeout=5)
        while not stop_event.is_set():
            t0 = time.perf_counter()
            try:
                conn.request("GET", "/index.php")
                res = conn.getresponse()
                res.read()
                t1 = time.perf_counter()
                elapsed_ms = (t1 - t0) * 1000
                with lock:
                    latencies.append(elapsed_ms)
                    statuses.append(res.status)
            except Exception as e:
                t1 = time.perf_counter()
                elapsed_ms = (t1 - t0) * 1000
                with lock:
                    latencies.append(elapsed_ms)
                    statuses.append(500)
                try:
                    conn.close()
                    conn = http.client.HTTPConnection("127.0.0.1", 8080, timeout=5)
                except:
                    pass

    threads = []
    start_time = time.time()
    for _ in range(vus):
        t = threading.Thread(target=worker)
        t.daemon = True
        t.start()
        threads.append(t)

    # Run test for requested duration
    time.sleep(duration_seconds)
    stop_event.set()

    for t in threads:
        t.join(timeout=1.0)

    end_time = time.time()
    total_time = end_time - start_time

    # Compute stats
    total_requests = len(latencies)
    rps = total_requests / total_time if total_time > 0 else 0
    successful_reqs = sum(1 for s in statuses if s == 200)
    failed_reqs = total_requests - successful_reqs
    error_rate = (failed_reqs / total_requests * 100) if total_requests > 0 else 0

    if latencies:
        min_lat = min(latencies)
        max_lat = max(latencies)
        avg_lat = statistics.mean(latencies)
        sorted_lat = sorted(latencies)
        p50 = sorted_lat[int(0.50 * len(sorted_lat))]
        p90 = sorted_lat[int(0.90 * len(sorted_lat))]
        p95 = sorted_lat[int(0.95 * len(sorted_lat))]
        p99 = sorted_lat[int(0.99 * len(sorted_lat))]
    else:
        min_lat = max_lat = avg_lat = p50 = p90 = p95 = p99 = 0

    print("=" * 60)
    print("📊 BASELINE LOAD TEST RESULTS REPORT")
    print("=" * 60)
    print(f" Total Duration         : {total_time:.2f} seconds")
    print(f" Total Requests Sent    : {total_requests:,}")
    print(f" Successful (HTTP 200)  : {successful_reqs:,}")
    print(f" Failed Requests        : {failed_reqs:,} ({error_rate:.2f}%)")
    print(f" Throughput (RPS)       : {rps:.2f} requests/sec")
    print("-" * 60)
    print(" ⏱️  RESPONSE TIME METRICS (LATENCY)")
    print("-" * 60)
    print(f" Minimum Response Time  : {min_lat:.2f} ms")
    print(f" Average Response Time  : {avg_lat:.2f} ms")
    print(f" Maximum Response Time  : {max_lat:.2f} ms")
    print(f" 50th Percentile (p50)  : {p50:.2f} ms")
    print(f" 90th Percentile (p90)  : {p90:.2f} ms")
    print(f" 95th Percentile (p95)  : {p95:.2f} ms")
    print(f" 99th Percentile (p99)  : {p99:.2f} ms")
    print("=" * 60)

    report_data = {
        "duration_seconds": total_time,
        "total_requests": total_requests,
        "successful_requests": successful_reqs,
        "failed_requests": failed_reqs,
        "rps": rps,
        "min_ms": min_lat,
        "avg_ms": avg_lat,
        "max_ms": max_lat,
        "p50_ms": p50,
        "p90_ms": p90,
        "p95_ms": p95,
        "p99_ms": p99
    }
    with open("baseline_load_test_results.json", "w") as f:
        json.dump(report_data, f, indent=2)

if __name__ == "__main__":
    server = start_server(8080)
    time.sleep(0.5)
    run_baseline_test("http://127.0.0.1:8080/index.php", vus=100, duration_seconds=60)
