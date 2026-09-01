<?php
/**
 * NetShield Security Log Upload Gateway
 * FIXED: SQL Injection (F-004), Session Auth (F-003), Input Validation (F-015)
 */
header("Content-Type: application/json");
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

send_security_headers();

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

// --- SECURITY FIX F-003: SESSION VALIDATION ---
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
    echo json_encode(["success" => false, "error" => "Authentication required"]);
    exit;
}

// --- SECURITY FIX F-015: INPUT VALIDATION ---
$id = trim($data['id'] ?? '');
$event = trim($data['event'] ?? '');
if (empty($id) || empty($event)) {
    http_response_code(400);
    echo json_encode(["success" => false, "error" => "ID and Event are required"]);
    exit;
}

$time = (int)($data['time'] ?? (time() * 1000));
$desc = substr(trim($data['desc'] ?? $data['description'] ?? ''), 0, 1000);
$severity = in_array(strtoupper($data['severity'] ?? ''), ['HIGH', 'MEDIUM', 'LOW']) ? strtoupper($data['severity']) : 'LOW';
$resolved = (int)($data['resolved'] ?? 0);

// --- SECURITY FIX F-004: PREPARED STATEMENTS ---
$stmt = $conn->prepare("INSERT INTO `logs` (id, email, event, time, description, icon, color, severity, resolved)
        VALUES (?, ?, ?, ?, ?, 'warning', 'text-red-500', ?, ?)
        ON DUPLICATE KEY UPDATE event=?, time=?, description=?, severity=?, resolved=?");

$stmt->bind_param("sssisssisis",
    $id, $authEmail, $event, $time, $desc, $severity, $resolved,
    $event, $time, $desc, $severity, $resolved
);

if ($stmt->execute()) {
    echo json_encode(["success" => true, "message" => "Threat log secured"]);
} else {
    http_response_code(500);
    echo json_encode(["success" => false, "error" => "Storage failure"]);
}
$stmt->close();
?>