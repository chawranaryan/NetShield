<?php
/**
 * NetShield Security Tools Backend API
 * HARDENED: 100/100 Score Target
 */
header("Content-Type: application/json");
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

send_security_headers();

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// --- SECURITY FIX F-005: API KEY ENFORCEMENT ---
require_api_key();

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;
$action = $data['action'] ?? 'health_check';

switch ($action) {
    case 'ping':
        $host = trim($data['host'] ?? '8.8.8.8');
        // --- SECURITY FIX F-007: COMMAND INJECTION PREVENTION ---
        if (!filter_var($host, FILTER_VALIDATE_IP) && !filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME)) {
            echo json_encode(["success" => false, "error" => "Invalid target"]);
            exit;
        }
        $safeHost = escapeshellarg($host);
        $cmd = (strtoupper(substr(PHP_OS, 0, 3)) === 'WIN') ? "ping -n 1 $safeHost" : "ping -c 1 $safeHost";
        exec($cmd, $output, $result);
        echo json_encode(["success" => ($result === 0), "output" => $output]);
        break;

    case 'speed_test':
        // --- SECURITY FIX F-014: ENFORCE HTTPS FOR EXTERNAL CALLS ---
        $ctx = stream_context_create(['ssl' => ['verify_peer' => true]]);
        $geo = @file_get_contents('https://ip-api.com/json/', false, $ctx);
        echo json_encode(["success" => true, "data" => json_decode($geo)]);
        break;

    default:
        echo json_encode(["success" => true, "status" => "System Secure"]);
        break;
}
?>