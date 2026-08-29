<?php
// verify_otp.php - Verify OTP code for email and action in NetShield
require_once __DIR__ . '/db.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    echo json_encode([
        "status"  => "error",
        "message" => "Invalid request method. Only POST is allowed."
    ]);
    exit;
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$email    = strtolower(trim($data['email'] ?? ''));
$otp_code = isset($data['otp_code']) ? trim($data['otp_code']) : (isset($data['otp']) ? trim($data['otp']) : '');
$action   = isset($data['action'])   ? trim($data['action'])   : 'signup';

if (empty($email) || empty($otp_code)) {
    echo json_encode([
        "status"  => "error",
        "message" => "Email and otp_code parameters are required."
    ]);
    exit;
}

// Resolve Existing Server Table
$tInfo    = get_otp_table_info($conn);
$table    = $tInfo['table'];
$colEmail = $tInfo['col_email'];
$colCode  = $tInfo['col_code'];
$colAct   = $tInfo['col_action'];
$colExp   = $tInfo['col_exp'];

// ── Step 0: Check if already VERIFIED and still valid ───────────────────────
$checkSql = "SELECT id FROM `{$table}` WHERE `{$colEmail}` = ? AND `{$colAct}` = ? AND `{$colCode}` = 'VERIFIED' AND `{$colExp}` > NOW()";
$stmt_check = $conn->prepare($checkSql);
if ($stmt_check) {
    $stmt_check->bind_param("ss", $email, $action);
    $stmt_check->execute();
    $stmt_check->store_result();
    $already_verified = ($stmt_check->num_rows > 0);
    $stmt_check->close();

    if ($already_verified) {
        echo json_encode([
            "status"  => "success",
            "success" => true,
            "message" => "OTP verified successfully."
        ]);
        $conn->close();
        exit;
    }
}

// ── Step 1: Check if a matching, non-expired OTP exists ──────────────────────
$querySql = "SELECT id FROM `{$table}` WHERE `{$colEmail}` = ? AND `{$colCode}` = ? AND `{$colAct}` = ? AND `{$colExp}` > NOW()";
$stmt = $conn->prepare($querySql);
if (!$stmt) {
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Database query failed while verifying OTP."
    ]);
    $conn->close();
    exit;
}

$stmt->bind_param("sss", $email, $otp_code, $action);
$stmt->execute();
$stmt->store_result();

if ($stmt->num_rows === 0) {
    $stmt->close();
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Invalid or expired OTP code. Please request a new one."
    ]);
    $conn->close();
    exit;
}
$stmt->close();

// ── Step 2: Mark as VERIFIED with a 30-minute window ────────────────
$updateSql = "UPDATE `{$table}` SET `{$colCode}` = 'VERIFIED', `{$colExp}` = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE `{$colEmail}` = ? AND `{$colAct}` = ?";
$stmt_update = $conn->prepare($updateSql);
if ($stmt_update) {
    $stmt_update->bind_param("ss", $email, $action);
    $stmt_update->execute();
    $stmt_update->close();
}

echo json_encode([
    "status"  => "success",
    "success" => true,
    "message" => "OTP verified successfully."
]);

$conn->close();
?>
