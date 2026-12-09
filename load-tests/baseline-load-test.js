'use strict';

/**
 * NetShield Live Baseline / Load Test Runner
 * Default: 100 concurrent Virtual Users (VUs) running continuously for 60 seconds (1 minute)
 * against the live XAMPP NetShield backend API.
 */

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { performance } = require('perf_hooks');

let ExcelJS = null;
try {
    ExcelJS = require(path.join(__dirname, '..', 'Vulnerability Test Results', 'node_modules', 'exceljs'));
} catch {
    ExcelJS = null;
}

const TARGET_URL = process.env.LOAD_TARGET_URL || 'http://localhost/NetShield/backend/index.php';
const VUS = Math.max(1, parseInt(process.env.LOAD_VUS || '100', 10));
const DURATION_SECONDS = Math.max(1, parseInt(process.env.LOAD_DURATION_SECONDS || '60', 10));
const TIMEOUT_MS = Math.max(1000, parseInt(process.env.LOAD_TIMEOUT_MS || '5000', 10));

const OUT_DIR = __dirname;

function sendOneRequest(parsedUrl, agent) {
    const mod = parsedUrl.protocol === 'https:' ? https : http;
    const t0 = performance.now();
    return new Promise((resolve) => {
        const req = mod.request(
            {
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
                path: parsedUrl.pathname + parsedUrl.search,
                method: 'GET',
                agent,
                timeout: TIMEOUT_MS,
                headers: {
                    'Accept': 'application/json',
                    'User-Agent': 'NetShield-Baseline-LoadTester/1.0'
                }
            },
            (res) => {
                res.resume();
                res.on('end', () => {
                    resolve({
                        ms: performance.now() - t0,
                        status: res.statusCode || 0,
                        ok: res.statusCode >= 200 && res.statusCode < 400
                    });
                });
            }
        );

        req.on('timeout', () => {
            req.destroy();
            resolve({ ms: performance.now() - t0, status: 408, ok: false, error: 'timeout' });
        });
        req.on('error', (err) => {
            resolve({ ms: performance.now() - t0, status: 0, ok: false, error: err.code || err.message });
        });
        req.end();
    });
}

function percentile(sortedArr, p) {
    if (sortedArr.length === 0) return 0;
    const idx = Math.min(sortedArr.length - 1, Math.floor((p / 100) * sortedArr.length));
    return sortedArr[idx];
}

async function generateExcelReport(summary, buckets) {
    if (!ExcelJS) return null;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'NetShield Performance Engineering';
    wb.created = new Date();

    const styleHeader = (row, bgHex = 'FF0F172A') => {
        row.height = 24;
        row.eachCell((cell) => {
            cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
            cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
        });
    };

    const s1 = wb.addWorksheet('Baseline Load Summary');
    s1.columns = [{ width: 32 }, { width: 24 }, { width: 52 }];
    s1.mergeCells('A1:C1');
    const title = s1.getCell('A1');
    title.value = 'NetShield Live Backend — Baseline Load Test Summary (100 VUs / 60s)';
    title.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    title.alignment = { horizontal: 'center', vertical: 'middle' };
    s1.getRow(1).height = 28;

    const rows = [
        ['Target Endpoint', summary.targetUrl, 'Live Apache / PHP endpoint tested under concurrent load'],
        ['Concurrent Virtual Users', summary.virtualUsers, 'Sustained parallel active workers'],
        ['Measured Duration', `${summary.elapsedSeconds.toFixed(2)} s`, 'Continuous load execution window'],
        ['Total Requests Sent', summary.totalRequests, 'Completed HTTP requests during test window'],
        ['Successful Responses (2xx/3xx)', summary.successCount, `${summary.successRatePct.toFixed(2)}% success rate`],
        ['Failed / Error Responses', summary.failureCount, `4xx=${summary.statusCounts['4xx'] || 0}, 5xx=${summary.statusCounts['5xx'] || 0}, Network/Timeout=${summary.statusCounts.err || 0}`],
        ['Requests Per Second (RPS)', `${summary.rps.toFixed(2)} req/sec`, 'Measured average throughput across the full run'],
        ['Minimum Response Time', `${summary.minMs.toFixed(2)} ms`, 'Fastest single HTTP round-trip response'],
        ['Average Response Time', `${summary.avgMs.toFixed(2)} ms`, 'Mean response latency across all completed requests'],
        ['Maximum Response Time', `${summary.maxMs.toFixed(2)} ms`, 'Slowest observed HTTP round-trip response'],
        ['Median Latency (p50)', `${summary.p50Ms.toFixed(2)} ms`, '50% of requests completed at or faster than this latency'],
        ['90th Percentile (p90)', `${summary.p90Ms.toFixed(2)} ms`, '90% of requests completed at or faster than this latency'],
        ['95th Percentile (p95)', `${summary.p95Ms.toFixed(2)} ms`, '95% of requests completed at or faster than this latency'],
        ['99th Percentile (p99)', `${summary.p99Ms.toFixed(2)} ms`, '99% of requests completed at or faster than this latency']
    ];

    rows.forEach((vals, idx) => {
        const r = s1.getRow(3 + idx);
        vals.forEach((v, ci) => {
            const c = r.getCell(ci + 1);
            c.value = v;
            c.alignment = { vertical: 'middle', horizontal: ci === 1 ? 'center' : 'left', wrapText: true };
            c.border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
            if (ci === 0) {
                c.font = { bold: true };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
            }
            if (ci === 1 && vals[0] === 'Successful Responses (2xx/3xx)' && summary.failureCount === 0) {
                c.font = { bold: true, color: { argb: 'FF065F46' } };
                c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
            }
        });
    });

    const s2 = wb.addWorksheet('10s Interval Breakdown', { views: [{ state: 'frozen', ySplit: 1 }] });
    s2.columns = [
        { header: 'Interval', key: 'interval', width: 16 },
        { header: 'Requests', key: 'requests', width: 14 },
        { header: 'Success', key: 'success', width: 14 },
        { header: 'Failures', key: 'failures', width: 14 },
        { header: 'RPS (req/sec)', key: 'rps', width: 16 },
        { header: 'Min (ms)', key: 'minMs', width: 14 },
        { header: 'Avg (ms)', key: 'avgMs', width: 14 },
        { header: 'Max (ms)', key: 'maxMs', width: 14 },
        { header: 'p95 (ms)', key: 'p95Ms', width: 14 }
    ];
    styleHeader(s2.getRow(1), 'FF065F46');
    s2.autoFilter = 'A1:I1';
    buckets.forEach((b, idx) => {
        const r = s2.addRow(b);
        r.eachCell((cell) => {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border = { top: { style: 'thin', color: { argb: 'FFE2E8F0' } }, bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }, left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
            if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        });
    });

    const xlsxPath = path.join(OUT_DIR, 'Baseline_Load_Test_Report.xlsx');
    await wb.xlsx.writeFile(xlsxPath);
    return xlsxPath;
}

async function main() {
    const parsedUrl = new URL(TARGET_URL);
    const agent = parsedUrl.protocol === 'https:'
        ? new https.Agent({ keepAlive: true, maxSockets: VUS })
        : new http.Agent({ keepAlive: true, maxSockets: VUS });

    // Pre-flight check before starting timed load test
    const preflight = await sendOneRequest(parsedUrl, agent);
    if (preflight.status === 0) {
        console.error(`Target unreachable at ${TARGET_URL} (${preflight.error || 'connection failed'}). Make sure XAMPP/server is running.`);
        process.exit(1);
    }

    console.log('==================================================================');
    console.log('NetShield Baseline / Load Test Starting');
    console.log(`Target URL       : ${TARGET_URL}`);
    console.log(`Virtual Users    : ${VUS} concurrent VUs`);
    console.log(`Duration         : ${DURATION_SECONDS} seconds`);
    console.log(`Pre-flight Probe : HTTP ${preflight.status} (${preflight.ms.toFixed(2)} ms)`);
    console.log('==================================================================');

    const startWall = Date.now();
    const startPerf = performance.now();
    const stopAt = startPerf + DURATION_SECONDS * 1000;

    const latencies = [];
    const bucketed = Array.from({ length: Math.ceil(DURATION_SECONDS / 10) }, () => ({
        latencies: [],
        success: 0,
        failures: 0
    }));

    let totalRequests = 0;
    let successCount = 0;
    let failureCount = 0;
    const statusCounts = {};

    const worker = async () => {
        while (performance.now() < stopAt) {
            const res = await sendOneRequest(parsedUrl, agent);
            const elapsedSec = (performance.now() - startPerf) / 1000;
            const bIdx = Math.min(bucketed.length - 1, Math.max(0, Math.floor(elapsedSec / 10)));

            totalRequests++;
            latencies.push(res.ms);
            bucketed[bIdx].latencies.push(res.ms);

            const codeKey = res.status >= 500 ? '5xx' : res.status >= 400 ? '4xx' : res.status === 0 ? 'err' : String(res.status);
            statusCounts[codeKey] = (statusCounts[codeKey] || 0) + 1;

            if (res.ok) {
                successCount++;
                bucketed[bIdx].success++;
            } else {
                failureCount++;
                bucketed[bIdx].failures++;
            }
        }
    };

    const workers = [];
    for (let i = 0; i < VUS; i++) {
        workers.push(worker());
    }
    await Promise.all(workers);
    agent.destroy();

    const elapsedSeconds = (performance.now() - startPerf) / 1000;
    const rps = totalRequests / elapsedSeconds;
    const sorted = [...latencies].sort((a, b) => a - b);
    const sumMs = latencies.reduce((acc, v) => acc + v, 0);

    const summary = {
        timestamp: new Date(startWall).toISOString(),
        targetUrl: TARGET_URL,
        virtualUsers: VUS,
        configuredDurationSeconds: DURATION_SECONDS,
        elapsedSeconds,
        totalRequests,
        successCount,
        failureCount,
        successRatePct: totalRequests ? (successCount / totalRequests) * 100 : 0,
        statusCounts,
        rps,
        minMs: sorted.length ? sorted[0] : 0,
        avgMs: sorted.length ? sumMs / sorted.length : 0,
        maxMs: sorted.length ? sorted[sorted.length - 1] : 0,
        p50Ms: percentile(sorted, 50),
        p90Ms: percentile(sorted, 90),
        p95Ms: percentile(sorted, 95),
        p99Ms: percentile(sorted, 99)
    };

    const bucketSummaries = bucketed.map((b, idx) => {
        const bs = [...b.latencies].sort((a, c) => a - c);
        const totalB = b.success + b.failures;
        const bAvg = bs.length ? bs.reduce((a, c) => a + c, 0) / bs.length : 0;
        const windowStart = idx * 10;
        const windowEnd = Math.min(DURATION_SECONDS, (idx + 1) * 10);
        const span = Math.max(1, windowEnd - windowStart);
        return {
            interval: `${windowStart}s-${windowEnd}s`,
            requests: totalB,
            success: b.success,
            failures: b.failures,
            rps: Number((totalB / span).toFixed(2)),
            minMs: Number((bs[0] || 0).toFixed(2)),
            avgMs: Number(bAvg.toFixed(2)),
            maxMs: Number((bs[bs.length - 1] || 0).toFixed(2)),
            p95Ms: Number(percentile(bs, 95).toFixed(2))
        };
    });

    const jsonPath = path.join(OUT_DIR, 'baseline-load-results.json');
    fs.writeFileSync(jsonPath, JSON.stringify({ summary, intervals: bucketSummaries }, null, 2), 'utf8');
    const xlsxPath = await generateExcelReport(summary, bucketSummaries);

    console.log('');
    console.log('================ BASELINE LOAD TEST RESULTS ================');
    console.log(`Requests Per Second (RPS) : ${summary.rps.toFixed(2)} req/sec`);
    console.log(`Total Requests Sent       : ${summary.totalRequests}`);
    console.log(`Elapsed Time              : ${summary.elapsedSeconds.toFixed(2)}s`);
    console.log(`Success Rate              : ${summary.successCount}/${summary.totalRequests} (${summary.successRatePct.toFixed(2)}%)`);
    console.log(`Response Time - Average   : ${summary.avgMs.toFixed(2)} ms`);
    console.log(`Response Time - Min       : ${summary.minMs.toFixed(2)} ms`);
    console.log(`Response Time - Max       : ${summary.maxMs.toFixed(2)} ms`);
    console.log(`Percentiles               : p50=${summary.p50Ms.toFixed(2)}ms | p90=${summary.p90Ms.toFixed(2)}ms | p95=${summary.p95Ms.toFixed(2)}ms | p99=${summary.p99Ms.toFixed(2)}ms`);
    console.log(`Status Breakdown          : ${JSON.stringify(statusCounts)}`);
    console.log(`JSON Report               : ${jsonPath}`);
    if (xlsxPath) console.log(`Excel Report              : ${xlsxPath}`);
    console.log('============================================================');
}

main().catch((err) => {
    console.error('Baseline load test failed:', err);
    process.exit(1);
});

