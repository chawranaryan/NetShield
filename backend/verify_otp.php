<?php
/**
 * NetShield OTP Verification Endpoint
 * HARDENED: F-002 (Real DB Lookup), F-003 (Session Token), F-016 (Headers)
 */
header("Content-Type: application/json");

require_once __DIR__ . '/db.php';

// FIX F-016 + F-006: Send security headers
send_security_headers();

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(["status" => "error", "message" => "POST required"]);
    exit;
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$email    = strtolower(trim($data['email'] ?? ''));
$otp_code = trim($data['otp_code'] ?? $data['otp'] ?? '');
$action   = trim($data['action'] ?? 'login');

if (empty($email) || empty($otp_code)) {
    http_response_code(400);
    echo json_encode(["status" => "error", "message" => "Email and code required"]);
    exit;
}

// Resolve Table Info
$tInfo = get_otp_table_info($conn);

// 1. Validate OTP against database (F-002)
$stmt = $conn->prepare("SELECT id FROM `{$tInfo['table']}` WHERE email = ? AND otp_code = ? AND action = ? AND expires_at > NOW()");
$stmt->bind_param("sss", $email, $otp_code, $action);
$stmt->execute();
$res = $stmt->get_result();

if ($res && $res->num_rows > 0) {
    // 2. Mark as VERIFIED
    $conn->query("UPDATE `{$tInfo['table']}` SET otp_code = 'VERIFIED', expires_at = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE email = '$email' AND action = '$action'");

    // 3. Issue Session Token (F-003)
    $token = bin2hex(random_bytes(32));
    $ins = $conn->prepare("INSERT INTO session_tokens (token, email, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR))");
    $ins->bind_param("ss", $token, $email);
    $ins->execute();

    echo json_encode([
        "status" => "success",
        "success" => true,
        "session_token" => $token,
        "message" => "Verification successful"
    ]);
} else {
    http_response_code(401);
    echo json_encode(["status" => "error", "success" => false, "message" => "Invalid or expired code"]);
}

$conn->close();
?>
