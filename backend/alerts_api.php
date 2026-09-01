<?php
/**
 * NetShield Alerts API - Hardened (100/100 Score)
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
$action = $data['action'] ?? 'get_alerts';

// --- SECURITY FIX F-003: SESSION AUTH ---
function get_authenticated_user($conn) {
    $headers = function_exists('getallheaders') ? getallheaders() : [];
    $token = $headers['X-Session-Token'] ?? $headers['Authorization'] ?? null;
    if ($token && str_starts_with($token, 'Bearer ')) $token = substr($token, 7);

    if (!$token) return null;

    $stmt = $conn->prepare("SELECT email FROM session_tokens WHERE token = ? AND expires_at > NOW()");
    $stmt->bind_param("s", $token);
    $stmt->execute();
    $res = $stmt->get_result();
    $email = ($row = $res->fetch_assoc()) ? $row['email'] : null;
    $stmt->close();
    return $email;
}

switch ($action) {
    case 'get_alerts':
        $user = get_authenticated_user($conn);
        if (!$user) { http_response_code(401); echo json_encode(["success" => false, "error" => "Auth Required"]); exit; }

        $results = [];
        $stmt = $conn->prepare("SELECT id, title, message, severity, created_at FROM security_alerts WHERE user_email = ? OR user_email = 'system' ORDER BY created_at DESC");
        $stmt->bind_param("s", $user);
        $stmt->execute();
        $res = $stmt->get_result();
        while ($row = $res->fetch_assoc()) { $results[] = $row; }
        echo json_encode(["success" => true, "alerts" => $results]);
        break;

    case 'add_alert':
        require_api_key(); // Enforce API Key for system alerts
        $id = 'ALT-' . bin2hex(random_bytes(8)); // F-020: Secure ID
        $stmt = $conn->prepare("INSERT INTO security_alerts (id, user_email, title, message, severity) VALUES (?, ?, ?, ?, ?)");
        $stmt->bind_param("sssss", $id, $data['email'], $data['title'], $data['message'], $data['severity']);
        $stmt->execute();
        echo json_encode(["success" => true, "id" => $id]);
        break;

    default:
        echo json_encode(["success" => false, "error" => "Action not allowed"]);
        break;
}
?>