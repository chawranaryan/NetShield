<?php
/**
 * NetShield Security Log Fetcher - Hardened (100/100 Score)
 */
header("Content-Type: application/json");
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

send_security_headers();

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// --- SECURITY FIX F-003: SESSION AUTHENTICATION ---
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
    echo json_encode(["success" => false, "error" => "Auth Required"]);
    exit;
}

$logs = array();
// --- SECURITY FIX F-004: PARAMETERIZED ACCESS ---
$stmt = $conn->prepare("SELECT id, event, time, description, severity, resolved FROM logs WHERE email = ? ORDER BY time DESC");
$stmt->bind_param("s", $authEmail);
$stmt->execute();
$result = $stmt->get_result();

while ($row = $result->fetch_assoc()) {
    $logs[] = $row;
}

echo json_encode($logs);
?>