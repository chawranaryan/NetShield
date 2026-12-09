<?php
$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/mailer.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    netshield_safe_json_error(405, 'Invalid request method. Only POST is allowed.');
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$email  = strtolower(trim($data['email'] ?? ''));
$action = isset($data['action']) ? trim($data['action']) : 'login';

if (empty($email) || empty($action)) {
    http_response_code(400);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Email and action parameters are required."
    ]);
    exit;
}

$valid_actions = ['signup', 'forgot_pwd', 'update_pwd', 'login'];
if (!in_array($action, $valid_actions, true)) {
    http_response_code(400);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Invalid action parameter."
    ]);
    exit;
}

if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Please provide a valid email address."
    ]);
    exit;
}

$db = get_active_db();
if (!$db) {
    http_response_code(500);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Database service unavailable."
    ]);
    exit;
}

ensure_users_schema($db);
ensure_otp_schema($db);
ensure_pending_users_schema($db);
ensure_rate_limits_schema($db);

$clientIp = netshield_get_client_ip();

// Rate limiting (5 per 15 min per IP and per email)
if (!check_rate_limit($db, 'ip_' . $clientIp, 'send_otp_' . $action, 5, 900)) {
    http_response_code(429);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Too many OTP requests from this IP. Please wait 15 minutes."
    ]);
    exit;
}
if (!check_rate_limit($db, 'email_' . $email, 'send_otp_' . $action, 5, 900)) {
    http_response_code(429);
    echo json_encode([
        "status"  => "error",
        "success" => false,
        "message" => "Too many OTP requests for this email address. Please wait 15 minutes."
    ]);
    exit;
}

// For signup resend, look up pending_users table
if ($action === 'signup') {
    $pending = null;
    if ($db instanceof mysqli) {
        $pStmt = $db->prepare("SELECT * FROM pending_users WHERE email = ? LIMIT 1");
        if ($pStmt) {
            $pStmt->bind_param("s", $email);
            $pStmt->execute();
            $pRes = $pStmt->get_result();
            if ($pRes && $pRes->num_rows > 0) $pending = $pRes->fetch_assoc();
            $pStmt->close();
        }
    } elseif ($db instanceof PDO) {
        $pStmt = $db->prepare("SELECT * FROM pending_users WHERE email = ? LIMIT 1");
        $pStmt->execute([$email]);
        $pending = $pStmt->fetch(PDO::FETCH_ASSOC);
    }

    if (!$pending) {
        http_response_code(404);
        echo json_encode([
            "status"  => "error",
            "success" => false,
            "message" => "No pending signup found for this email. Please complete the registration form."
        ]);
        exit;
    }

    // Check 120-second cooldown
    $lastSent = is_numeric($pending['last_otp_sent_at']) ? (int)$pending['last_otp_sent_at'] : strtotime($pending['last_otp_sent_at']);
    $elapsed = time() - $lastSent;
    if ($elapsed >= 0 && $elapsed < 120) {
        $remaining = min(120, max(1, 120 - $elapsed));
        http_response_code(429);
        echo json_encode([
            "status"      => "error",
            "success"     => false,
            "error"       => "Please wait {$remaining} seconds before requesting another code.",
            "message"     => "Please wait {$remaining} seconds before requesting another code.",
            "retry_after" => $remaining,
            "cooldown"    => $remaining
        ]);
        exit;
    }

    $otpCode = str_pad(strval(random_int(100000, 999999)), 6, '0', STR_PAD_LEFT);
    $otpHashed = password_hash($otpCode, PASSWORD_BCRYPT);
    $nowStr = date('Y-m-d H:i:s');
    $expiresAtStr = date('Y-m-d H:i:s', time() + 300);

    $subject = "[WiShield] Verify Your Email Address — {$otpCode}";
    $body = "Welcome to WiShield!\n\nYour new verification code is: {$otpCode}\n\nThis code expires in 5 minutes.\n\n— WiShield Cyber Defense Command";
    $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
    $sent = $mailer->send($email, $subject, $body);

    if (!$sent) {
        http_response_code(500);
        echo json_encode([
            "status"  => "error",
            "success" => false,
            "message" => "Failed to deliver verification code. Please try again later."
        ]);
        exit;
    }

    if ($db instanceof mysqli) {
        $uStmt = $db->prepare("UPDATE pending_users SET otp_hash = ?, otp_expires_at = ?, last_otp_sent_at = ?, otp_attempts = 0 WHERE email = ?");
        if ($uStmt) {
            $uStmt->bind_param("ssss", $otpHashed, $expiresAtStr, $nowStr, $email);
            $uStmt->execute();
            $uStmt->close();
        }
    } elseif ($db instanceof PDO) {
        $uStmt = $db->prepare("UPDATE pending_users SET otp_hash = ?, otp_expires_at = ?, last_otp_sent_at = ?, otp_attempts = 0 WHERE email = ?");
        $uStmt->execute([$otpHashed, $expiresAtStr, $nowStr, $email]);
    }

    record_rate_limit($db, 'ip_' . $clientIp, 'send_otp_' . $action);
    record_rate_limit($db, 'email_' . $email, 'send_otp_' . $action);

    http_response_code(200);
    echo json_encode([
        "status"      => "success",
        "success"     => true,
        "message"     => "A new verification code has been sent to {$email}.",
        "email"       => $email,
        "masked_email"=> mask_email($email),
        "cooldown"    => 120,
        "expires_in"  => 300
    ]);
    exit;
}

// For password recovery or login resend, ensure the account exists
if ($action === 'forgot_pwd' || $action === 'update_pwd' || $action === 'login') {
    $exists = false;
    if ($db instanceof mysqli) {
        $chk = $db->prepare("SELECT id FROM users WHERE email = ?");
        if ($chk) {
            $chk->bind_param("s", $email);
            $chk->execute();
            $chk->store_result();
            $exists = ($chk->num_rows > 0);
            $chk->close();
        }
    } elseif ($db instanceof PDO) {
        $chk = $db->prepare("SELECT id FROM users WHERE email = ?");
        $chk->execute([$email]);
        $exists = (bool)$chk->fetch();
    }

    if (!$exists) {
        http_response_code(404);
        echo json_encode([
            "status"  => "error",
            "success" => false,
            "message" => "No registered account found with this email address."
        ]);
        exit;
    }
}

// Generate & send OTP (enforces 120s cooldown, 5 min expiry, hashed storage, latest OTP only)
$otpRes = generate_and_send_user_otp($db, $email, $action);

http_response_code($otpRes['http_code'] ?? ($otpRes['success'] ? 200 : 400));
echo json_encode([
    "status"      => $otpRes['success'] ? "success" : "error",
    "success"     => $otpRes['success'],
    "message"     => $otpRes['message'] ?? ($otpRes['error'] ?? "Failed to process request."),
    "error"       => $otpRes['error'] ?? null,
    "retry_after" => $otpRes['retry_after'] ?? null,
    "cooldown"    => $otpRes['cooldown'] ?? null,
    "expires_in"  => $otpRes['expires_in'] ?? null
]);
exit;
