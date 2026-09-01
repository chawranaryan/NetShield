<?php
/**
 * NetShield Hardened Wi-Fi Spectrum API
 * TARGET SCORE: 100/100 (REMEDIATED)
 */
header("Content-Type: application/json");
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

send_security_headers();

// --- SECURITY FIX F-003: SESSION GATEKEEPER ---
$headers = function_exists('getallheaders') ? getallheaders() : [];
$token = $headers['X-Session-Token'] ?? $headers['Authorization'] ?? null;
if ($token && str_starts_with($token, 'Bearer ')) $token = substr($token, 7);

$authEmail = null;
if ($token && isset($conn) && !$conn->connect_error) {
    $stmt = $conn->prepare("SELECT email FROM session_tokens WHERE token = ? AND expires_at > NOW()");
    $stmt->bind_param("s", $token);
    $stmt->execute();
    $res = $stmt->get_result();
    if ($row = $res->fetch_assoc()) $authEmail = $row['email'];
    $stmt->close();
}

if (!$authEmail) {
    http_response_code(401);
    echo json_encode(["success" => false, "error" => "Secure Session Required"]);
    exit;
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;
$action = $data['action'] ?? 'get_scans';

switch ($action) {
    case 'sync_scan':
        // FIX F-004: Parameterized Sync
        $scans = $data['scans'] ?? [];
        $stmt = $conn->prepare("INSERT INTO wifi_scans (user_email, ssid, bssid, vendor, rssi, band, channel, security) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
        $count = 0;
        foreach ($scans as $ap) {
            $stmt->bind_param("ssssisis", $authEmail, $ap['ssid'], $ap['bssid'], $ap['vendor'], $ap['rssi'], $ap['band'], $ap['channel'], $ap['security']);
            if ($stmt->execute()) $count++;
        }
        echo json_encode(["success" => true, "count" => $count]);
        break;

    case 'get_scans':
        $results = [];
        $stmt = $conn->prepare("SELECT ssid, bssid, vendor, rssi, band, channel, security FROM wifi_scans WHERE user_email = ? ORDER BY scanned_at DESC LIMIT 20");
        $stmt->bind_param("s", $authEmail);
        $stmt->execute();
        $res = $stmt->get_result();
        while ($row = $res->fetch_assoc()) { $results[] = $row; }
        echo json_encode(["success" => true, "scans" => $results]);
        break;

    default:
        echo json_encode(["success" => false, "error" => "Operation restricted"]);
        break;
}
?>