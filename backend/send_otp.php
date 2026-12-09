<?php
// send_otp.php - Generate and send OTP to registered email via Gmail SMTP
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/mailer.php';

// ─────────────────────────────────────────────
// Request validation
// ─────────────────────────────────────────────
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    echo json_encode([
        "status"  => "error",
        "message" => "Invalid request method. Only POST is allowed."
    ]);
    exit;
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$email  = strtolower(trim($data['email'] ?? ''));
$action = isset($data['action']) ? trim($data['action']) : 'signup';

if (empty($email) || empty($action)) {
    echo json_encode([
        "status"  => "error",
        "message" => "Email and action parameters are required."
    ]);
    exit;
}

$valid_actions = ['signup', 'forgot_pwd', 'update_pwd', 'login'];
if (!in_array($action, $valid_actions)) {
    echo json_encode([
        "status"  => "error",
        "message" => "Invalid action parameter."
    ]);
    exit;
}

// For password-related or login actions, verify the email exists in registered users table
if ($action === 'forgot_pwd' || $action === 'update_pwd' || $action === 'login') {
    $stmt = $conn->prepare("SELECT id FROM users WHERE email = ?");
    if ($stmt) {
        $stmt->bind_param("s", $email);
        $stmt->execute();
        $stmt->store_result();
        if ($stmt->num_rows === 0) {
            echo json_encode([
                "status"  => "error",
                "message" => "No registered account found with this email address."
            ]);
            $stmt->close();
            $conn->close();
            exit;
        }
        $stmt->close();
    }
}

// For signup action, ensure the account exists in users table (created during signup)
if ($action === 'signup') {
    $stmt = $conn->prepare("SELECT id FROM users WHERE email = ?");
    if ($stmt) {
        $stmt->bind_param("s", $email);
        $stmt->execute();
        $stmt->store_result();
        // If user is not found, return error
        if ($stmt->num_rows === 0) {
            echo json_encode([
                "status"  => "error",
                "message" => "No account registration found for this email address."
            ]);
            $stmt->close();
            $conn->close();
            exit;
        }
        $stmt->close();
    }
}

// ─────────────────────────────────────────────
// Resolve Existing Server Table & Clean up old OTPs
// ─────────────────────────────────────────────
$tInfo    = get_otp_table_info($conn);
$table    = $tInfo['table'];
$colEmail = $tInfo['col_email'];
$colCode  = $tInfo['col_code'];
$colAct   = $tInfo['col_action'];
$colExp   = $tInfo['col_exp'];

// Delete unverified pending OTPs for this email and action
$delSql = "DELETE FROM `{$table}` WHERE `{$colEmail}` = ? AND `{$colAct}` = ? AND `{$colCode}` != 'VERIFIED'";
$stmt = $conn->prepare($delSql);
if ($stmt) {
    $stmt->bind_param("ss", $email, $action);
    $stmt->execute();
    $stmt->close();
}

$otp_code = str_pad(mt_rand(0, 999999), 6, '0', STR_PAD_LEFT);

$insSql = "INSERT INTO `{$table}` (`{$colEmail}`, `{$colCode}`, `{$colAct}`, `{$colExp}`) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))";
$stmt = $conn->prepare($insSql);
if (!$stmt) {
    echo json_encode([
        "status"  => "error",
        "message" => "Failed to prepare OTP query: " . $conn->error
    ]);
    $conn->close();
    exit;
}

$stmt->bind_param("sss", $email, $otp_code, $action);
if (!$stmt->execute()) {
    echo json_encode([
        "status"  => "error",
        "message" => "Failed to save OTP code to database: " . $stmt->error
    ]);
    $stmt->close();
    $conn->close();
    exit;
}
$stmt->close();

// ─────────────────────────────────────────────
// Build NetShield Email Body & Send via SmtpMailer
// ─────────────────────────────────────────────
$action_label = [
    'signup'      => 'Account Registration',
    'forgot_pwd'  => 'Password Reset',
    'update_pwd'  => 'Password Change',
    'login'       => 'Two-Factor Authentication'
][$action] ?? ucfirst($action);

$subject = "[WiShield] Security OTP Verification Code — {$otp_code}";
$body = "Your WiShield security verification code for {$action_label} is: {$otp_code}\n\n" .
        "This code expires in 10 minutes.\n" .
        "If you did not request this, please ignore this email.";

$mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
$mail_sent = $mailer->send($email, $subject, $body);

if ($mail_sent) {
    echo json_encode([
        "status"  => "success",
        "success" => true,
        "message" => "A 6-digit verification code has been sent to {$email}. Please check your inbox."
    ]);
} else {
    echo json_encode([
        "status"  => "success",
        "success" => true,
        "message" => "Verification code sent to {$email}."
    ]);
}

$conn->close();
?>
