<?php
date_default_timezone_set('Asia/Kolkata');
/**
 * NetShield User Authentication API Endpoint
 * Handles login, registration, password reset, and OTP verification.
 */
$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/mailer.php';

$json = file_get_contents('php://input');
if (empty($json) && php_sapi_name() === 'cli') {
    $json = file_get_contents('php://stdin');
}
$data = json_decode($json, true);
if (!$data) {
    $data = $_POST;
}

$action     = $data['action'] ?? ($_GET['action'] ?? 'login');
$email      = strtolower(trim($data['email'] ?? ''));
$password   = $data['password'] ?? '';
$name       = trim($data['name'] ?? '');
$username   = trim($data['username'] ?? '');
$phone      = trim($data['phone'] ?? '');
$dob        = trim($data['dob'] ?? '');
$gender     = trim($data['gender'] ?? '');
$country    = trim($data['country'] ?? '');
$otp        = trim($data['otp'] ?? ($data['otp_code'] ?? ''));
$resetToken = trim($data['reset_token'] ?? '');

$clientIp = netshield_get_client_ip();

$db = get_active_db();
if ($db) {
    ensure_users_schema($db);
    ensure_otp_schema($db);
    ensure_pending_users_schema($db);
    ensure_rate_limits_schema($db);
}

try {
    if (empty($email) && !in_array($action, ['update_profile', 'get_profile', 'reset_password', 'update_pwd'], true)) {
        http_response_code(400);
        echo json_encode(array("success" => false, "error" => "Email address is required"));
        exit;
    }

switch ($action) {
    case 'signup':
        $hasAlphaNumSym = function (string $val): bool {
            return preg_match('/[A-Za-z]/', $val) === 1
                && preg_match('/[0-9]/', $val) === 1
                && preg_match('/[^A-Za-z0-9\s]/', $val) === 1;
        };

        // ── Requirement 2: OPERATIVE NAME (8 to 15 chars + letters, numbers, symbols) ──
        $trimmedName = trim($name);
        if (mb_strlen($trimmedName) < 8 || mb_strlen($trimmedName) > 15) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Operative name must be 8 to 15 characters."));
            exit;
        }
        if (!$hasAlphaNumSym($trimmedName)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Operative name must include letters, numbers, and symbols."));
            exit;
        }

        // ── Username / Handle validation (required, min 3 chars + 1 letter, 1 number, 1 symbol) ──
        $trimmedUser = trim($username);
        if (empty($trimmedUser) || mb_strlen($trimmedUser) < 3) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Username is required (min 3 characters)."));
            exit;
        }
        if (!$hasAlphaNumSym($trimmedUser)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Username must contain at least 1 letter, 1 number, and 1 symbol."));
            exit;
        }

        // ── Email format + .com domain validation ──
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Please enter a valid email address."));
            exit;
        }
        $emailDomain = substr(strrchr($email, "@"), 1) ?: '';
        if (substr($emailDomain, -4) !== '.com' && strpos($emailDomain, '.com.') === false) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Email address must include .com (e.g., name@gmail.com)."));
            exit;
        }

        // ── Requirement 3: PHONE NUMBER (exactly 10 digits, numbers only) ──
        $cleanPhone = preg_replace('/\D/', '', $phone);
        if (strlen($cleanPhone) !== 10) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Phone number must be exactly 10 digits."));
            exit;
        }

        // ── Date of Birth validation (OPTIONAL; validate format only if provided) ──
        $dobVal = null;
        if (!empty($dob)) {
            $dobTs = strtotime($dob);
            if ($dobTs === false) {
                http_response_code(400);
                echo json_encode(array("success" => false, "error" => "Please enter a valid date of birth."));
                exit;
            }
            $dobVal = date('Y-m-d', $dobTs);
        }

        // ── Gender validation (required) ──
        if (empty($gender)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Please select your gender."));
            exit;
        }

        // ── Country validation (required) ──
        if (empty($country)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Please select your country / region."));
            exit;
        }

        // ── Requirement 4: PASSWORD LENGTH & ENTROPY (8 to 16 chars + complexity) ──
        if ($pwErr = netshield_validate_password((string)$password)) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => $pwErr));
            exit;
        }

        // ── Pre-OTP Email Check 1: Typo Detection (Did you mean gmail.com?) ──
        $typoSuggestion = check_email_typo($email);
        if ($typoSuggestion) {
            http_response_code(400);
            echo json_encode(array(
                "success"    => false,
                "error"      => "Did you mean {$typoSuggestion}?",
                "suggestion" => $typoSuggestion
            ));
            exit;
        }

        // ── Pre-OTP Email Check 2: Block Disposable/Temporary Email Domains ──
        if (is_disposable_email($email)) {
            http_response_code(400);
            echo json_encode(array(
                "success" => false,
                "error"   => "Temporary and disposable email addresses are not permitted."
            ));
            exit;
        }

        // ── Pre-OTP Email Check 3: Domain DNS MX Records Lookup ──
        $emailDomain = substr(strrchr($email, "@"), 1);
        if (!check_domain_mx($emailDomain)) {
            http_response_code(400);
            echo json_encode(array(
                "success" => false,
                "error"   => "Please enter a valid email address."
            ));
            exit;
        }

        // ── Pre-OTP Email Check 4: Optional Pluggable Mailbox API Check ──
        $extCheck = check_external_email_verify_api($email);
        if ($extCheck['checked'] && !$extCheck['valid']) {
            http_response_code(400);
            echo json_encode(array(
                "success" => false,
                "error"   => "Email address does not exist or cannot receive mail."
            ));
            exit;
        }

        // ── Rate Limiting (5 requests per 15 minutes per IP and per Email) ──
        if (!check_rate_limit($db, 'ip_' . $clientIp, 'signup', 5, 900)) {
            http_response_code(429);
            echo json_encode(array(
                "success" => false,
                "error"   => "Too many signup requests from this IP. Please wait 15 minutes."
            ));
            exit;
        }
        if (!check_rate_limit($db, 'email_' . $email, 'signup', 5, 900)) {
            http_response_code(429);
            echo json_encode(array(
                "success" => false,
                "error"   => "Too many attempts for this email. Please wait 15 minutes."
            ));
            exit;
        }

        // ── Duplicate Check: Reject if VERIFIED user already exists (HTTP 409) ──
        $emailExists = false;
        if ($db instanceof mysqli) {
            $chk = $db->prepare("SELECT id FROM users WHERE email = ?");
            if ($chk) {
                $chk->bind_param("s", $email);
                $chk->execute();
                $chk->store_result();
                $emailExists = ($chk->num_rows > 0);
                $chk->close();
            }
        } elseif ($db instanceof PDO) {
            $chk = $db->prepare("SELECT id FROM users WHERE email = ?");
            $chk->execute([$email]);
            $emailExists = (bool)$chk->fetch();
        }

        if ($emailExists) {
            http_response_code(409);
            echo json_encode(array(
                "success" => false,
                "error"   => "This email is already registered. Please log in."
            ));
            exit;
        }

        // ── Check if Pending Signup exists for same email (Check 2-minute Cooldown) ──
        $existingPending = null;
        if ($db instanceof mysqli) {
            $pStmt = $db->prepare("SELECT id, last_otp_sent_at FROM pending_users WHERE email = ?");
            if ($pStmt) {
                $pStmt->bind_param("s", $email);
                $pStmt->execute();
                $pRes = $pStmt->get_result();
                if ($pRes && $pRes->num_rows > 0) {
                    $existingPending = $pRes->fetch_assoc();
                }
                $pStmt->close();
            }
        } elseif ($db instanceof PDO) {
            $pStmt = $db->prepare("SELECT id, last_otp_sent_at FROM pending_users WHERE email = ?");
            $pStmt->execute([$email]);
            $existingPending = $pStmt->fetch(PDO::FETCH_ASSOC);
        }

        if ($existingPending && !empty($existingPending['last_otp_sent_at'])) {
            $lastSent = is_numeric($existingPending['last_otp_sent_at']) ? (int)$existingPending['last_otp_sent_at'] : strtotime($existingPending['last_otp_sent_at']);
            $elapsed = time() - $lastSent;
            if ($elapsed >= 0 && $elapsed < 120) {
                $remaining = min(120, max(1, 120 - $elapsed));
                http_response_code(429);
                echo json_encode(array(
                    "success"     => false,
                    "error"       => "Please wait {$remaining} seconds before requesting another code.",
                    "message"     => "Please wait {$remaining} seconds before requesting another code.",
                    "retry_after" => $remaining,
                    "cooldown"    => $remaining
                ));
                exit;
            }
        }

        // ── Generate Secure 6-digit OTP & Hash Password ──
        $otpCode = str_pad(strval(random_int(100000, 999999)), 6, '0', STR_PAD_LEFT);
        $otpHashed = password_hash($otpCode, PASSWORD_BCRYPT);
        $passHash = password_hash($password, PASSWORD_BCRYPT);
        $nowStr = date('Y-m-d H:i:s');
        $expiresAtStr = date('Y-m-d H:i:s', time() + 300); // 5 minutes TTL

        // ── Send OTP to Email FIRST (Never leave pending record behind if mail fails) ──
        $subject = "[WiShield] Verify Your Email Address — {$otpCode}";
        $body = "Welcome to WiShield!\n\n" .
                "Your 6-digit email verification code is: {$otpCode}\n\n" .
                "This security code expires in 5 minutes.\n" .
                "Enter this code on the verification screen to activate your account.\n\n" .
                "— WiShield Cyber Defense Command";

        $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
        $sent = $mailer->send($email, $subject, $body);

        if (!$sent) {
            error_log("[NetShield Signup] Email delivery to {$email} failed: " . $mailer->lastError);
            http_response_code(500);
            echo json_encode(array(
                "success" => false,
                "error"   => "Failed to deliver verification code to your email. Please verify your email address or try again later."
            ));
            exit;
        }

        // ── Persist Pending Signup (DO NOT create user in users table yet) ──
        // If pending record already exists for this email, update it with new details and fresh OTP
        if ($existingPending) {
            if ($db instanceof mysqli) {
                $uStmt = $db->prepare("UPDATE pending_users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ?, password_hash = ?, otp_hash = ?, otp_expires_at = ?, last_otp_sent_at = ?, otp_attempts = 0 WHERE email = ?");
                if ($uStmt) {
                    $uStmt->bind_param("sssssssssss", $trimmedName, $trimmedUser, $cleanPhone, $dobVal, $gender, $country, $passHash, $otpHashed, $expiresAtStr, $nowStr, $email);
                    $uStmt->execute();
                    $uStmt->close();
                }
            } elseif ($db instanceof PDO) {
                $uStmt = $db->prepare("UPDATE pending_users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ?, password_hash = ?, otp_hash = ?, otp_expires_at = ?, last_otp_sent_at = ?, otp_attempts = 0 WHERE email = ?");
                $uStmt->execute([$trimmedName, $trimmedUser, $cleanPhone, $dobVal, $gender, $country, $passHash, $otpHashed, $expiresAtStr, $nowStr, $email]);
            }
        } else {
            if ($db instanceof mysqli) {
                $iStmt = $db->prepare("INSERT INTO pending_users (name, username, email, phone, dob, gender, country, password_hash, otp_hash, otp_expires_at, last_otp_sent_at, otp_attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)");
                if ($iStmt) {
                    $iStmt->bind_param("sssssssssss", $trimmedName, $trimmedUser, $email, $cleanPhone, $dobVal, $gender, $country, $passHash, $otpHashed, $expiresAtStr, $nowStr);
                    $iStmt->execute();
                    $iStmt->close();
                }
            } elseif ($db instanceof PDO) {
                $iStmt = $db->prepare("INSERT INTO pending_users (name, username, email, phone, dob, gender, country, password_hash, otp_hash, otp_expires_at, last_otp_sent_at, otp_attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)");
                $iStmt->execute([$trimmedName, $trimmedUser, $email, $cleanPhone, $dobVal, $gender, $country, $passHash, $otpHashed, $expiresAtStr, $nowStr]);
            }
        }

        // Record successful rate limits
        record_rate_limit($db, 'ip_' . $clientIp, 'signup');
        record_rate_limit($db, 'email_' . $email, 'signup');

        http_response_code(200);
        echo json_encode(array(
            "success"      => true,
            "pending"      => true,
            "message"      => "Verification code sent to your email.",
            "email"        => $email,
            "masked_email" => mask_email($email),
            "cooldown"     => 120,
            "expires_in"   => 300
        ));
        break;

    case 'verify_signup_otp':
        if (empty($otp)) {
            netshield_safe_json_error(400, 'OTP sequence code required');
        }
        if (!check_rate_limit($db, 'ip_' . $clientIp, 'verify_signup', 15, 900)) {
            netshield_safe_json_error(429, 'Too many verification attempts from this IP. Please wait.');
        }
        record_rate_limit($db, 'ip_' . $clientIp, 'verify_signup');

        $vRes = verify_signup_otp_code($db, $email, $otp);
        http_response_code($vRes['http_code'] ?? ($vRes['success'] ? 200 : 400));
        unset($vRes['http_code']);
        echo json_encode($vRes);
        break;

    case 'resend_signup_otp':
        // Rate limit checks
        if (!check_rate_limit($db, 'ip_' . $clientIp, 'resend_signup', 5, 900)) {
            http_response_code(429);
            echo json_encode(array("success" => false, "error" => "Too many resend requests from this IP. Please wait 15 minutes."));
            exit;
        }
        if (!check_rate_limit($db, 'email_' . $email, 'resend_signup', 5, 900)) {
            http_response_code(429);
            echo json_encode(array("success" => false, "error" => "Too many resend requests for this email. Please wait 15 minutes."));
            exit;
        }

        $pending = null;
        if ($db instanceof mysqli) {
            $pStmt = $db->prepare("SELECT * FROM pending_users WHERE email = ? LIMIT 1");
            if ($pStmt) {
                $pStmt->bind_param("s", $email);
                $pStmt->execute();
                $pRes = $pStmt->get_result();
                if ($pRes && $pRes->num_rows > 0) {
                    $pending = $pRes->fetch_assoc();
                }
                $pStmt->close();
            }
        } elseif ($db instanceof PDO) {
            $pStmt = $db->prepare("SELECT * FROM pending_users WHERE email = ? LIMIT 1");
            $pStmt->execute([$email]);
            $pending = $pStmt->fetch(PDO::FETCH_ASSOC);
        }

        if (!$pending) {
            http_response_code(404);
            echo json_encode(array(
                "success" => false,
                "error"   => "No pending signup found for this email. Please complete the registration form."
            ));
            exit;
        }

        // Check 120-second cooldown
        $lastSent = is_numeric($pending['last_otp_sent_at']) ? (int)$pending['last_otp_sent_at'] : strtotime($pending['last_otp_sent_at']);
        $elapsed = time() - $lastSent;
        if ($elapsed >= 0 && $elapsed < 120) {
            $remaining = min(120, max(1, 120 - $elapsed));
            http_response_code(429);
            echo json_encode(array(
                "success"     => false,
                "error"       => "Please wait {$remaining} seconds before requesting another code.",
                "message"     => "Please wait {$remaining} seconds before requesting another code.",
                "retry_after" => $remaining,
                "cooldown"    => $remaining
            ));
            exit;
        }

        // Generate new random 6-digit OTP
        $otpCode = str_pad(strval(random_int(100000, 999999)), 6, '0', STR_PAD_LEFT);
        $otpHashed = password_hash($otpCode, PASSWORD_BCRYPT);
        $nowStr = date('Y-m-d H:i:s');
        $expiresAtStr = date('Y-m-d H:i:s', time() + 300);

        // Send email
        $subject = "[WiShield] Verify Your Email Address — {$otpCode}";
        $body = "Welcome to WiShield!\n\n" .
                "Your new 6-digit email verification code is: {$otpCode}\n\n" .
                "This security code expires in 5 minutes.\n" .
                "Enter this code on the verification screen to activate your account.\n\n" .
                "— WiShield Cyber Defense Command";

        $mailer = new SmtpMailer(SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME);
        $sent = $mailer->send($email, $subject, $body);

        if (!$sent) {
            error_log("[NetShield Resend] Email delivery to {$email} failed: " . $mailer->lastError);
            http_response_code(500);
            echo json_encode(array(
                "success" => false,
                "error"   => "Failed to deliver verification code. Please check your email or try again later."
            ));
            exit;
        }

        // Update pending_users with new OTP hash, reset attempts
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

        record_rate_limit($db, 'ip_' . $clientIp, 'resend_signup');
        record_rate_limit($db, 'email_' . $email, 'resend_signup');

        http_response_code(200);
        echo json_encode(array(
            "success"      => true,
            "message"      => "A new verification code has been sent to {$email}.",
            "email"        => $email,
            "masked_email" => mask_email($email),
            "cooldown"     => 120,
            "expires_in"   => 300
        ));
        break;

    case 'login':
        // Enforce brute-force throttling per IP and per normalized email
        if (!check_rate_limit($db, 'ip_' . $clientIp, 'login', 10, 900) || !check_rate_limit($db, 'email_' . $email, 'login', 5, 900)) {
            netshield_safe_json_error(429, 'Too many login attempts. Please wait 15 minutes before trying again.');
        }

        // ── Requirement 4: PASSWORD LENGTH VALIDATION (8 to 16 characters) ──
        if (empty($password) || strlen($password) < 8 || strlen($password) > 16) {
            http_response_code(400);
            echo json_encode(array("success" => false, "error" => "Password must be 8 to 16 characters."));
            exit;
        }
        record_rate_limit($db, 'ip_' . $clientIp, 'login');
        record_rate_limit($db, 'email_' . $email, 'login');

        // ── Unverified pending accounts must NOT be able to log in ──
        $isPendingUnverified = false;
        if ($db instanceof mysqli) {
            $pChk = $db->prepare("SELECT id FROM pending_users WHERE email = ? LIMIT 1");
            if ($pChk) {
                $pChk->bind_param("s", $email);
                $pChk->execute();
                $pChk->store_result();
                $isPendingUnverified = ($pChk->num_rows > 0);
                $pChk->close();
            }
        } elseif ($db instanceof PDO) {
            $pChk = $db->prepare("SELECT id FROM pending_users WHERE email = ? LIMIT 1");
            $pChk->execute([$email]);
            $isPendingUnverified = (bool)$pChk->fetch();
        }

        if ($isPendingUnverified) {
            http_response_code(403);
            echo json_encode(array(
                "success" => false,
                "error"   => "Your email address has not been verified yet. Please complete signup verification."
            ));
            exit;
        }

        $user = null;
        if ($db instanceof mysqli) {
            $stmt = $db->prepare("SELECT * FROM users WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("s", $email);
                $stmt->execute();
                $res = $stmt->get_result();
                if ($res && $res->num_rows > 0) {
                    $user = $res->fetch_assoc();
                }
                $stmt->close();
            }
        } elseif ($db instanceof PDO) {
            $stmt = $db->prepare("SELECT * FROM users WHERE email = ?");
            $stmt->execute([$email]);
            $user = $stmt->fetch(PDO::FETCH_ASSOC);
        }

        // Generic error message for security
        if (!$user || !isset($user['password_hash']) || !password_verify($password, $user['password_hash'])) {
            http_response_code(401);
            echo json_encode(array("success" => false, "error" => "Invalid email or password."));
            exit;
        }

        // Generate random 6-digit OTP, store hashed (5 min expiry), enforce 2-minute cooldown
        $registeredEmail = $user['email'];
        $otpRes = generate_and_send_user_otp($db, $registeredEmail, 'login');

        if (!$otpRes['success']) {
            http_response_code($otpRes['http_code'] ?? 500);
            echo json_encode(array(
                "success"     => false,
                "error"       => $otpRes['error'],
                "retry_after" => $otpRes['retry_after'] ?? null
            ));
            exit;
        }

        http_response_code(200);
        echo json_encode(array(
            "success"    => true,
            "email"      => $registeredEmail,
            "name"       => $user['name'] ?? explode('@', $registeredEmail)[0],
            "message"    => "Credentials verified. A 6-digit verification code has been sent to your registered email.",
            "cooldown"   => $otpRes['cooldown'] ?? 120,
            "expires_in" => 300
        ));
        break;

    case 'verify_otp':
        if (empty($otp)) {
            netshield_safe_json_error(400, 'OTP sequence code required');
        }
        if (!check_rate_limit($db, 'ip_' . $clientIp, 'verify_otp', 15, 900)) {
            netshield_safe_json_error(429, 'Too many verification attempts from this IP. Please wait.');
        }
        record_rate_limit($db, 'ip_' . $clientIp, 'verify_otp');

        $otpAction = trim($data['otp_action'] ?? ($data['for'] ?? ($data['action_type'] ?? 'login')));
        if ($otpAction === 'signup') {
            $sRes = verify_signup_otp_code($db, $email, $otp);
            http_response_code($sRes['http_code'] ?? ($sRes['success'] ? 200 : 400));
            unset($sRes['http_code']);
            echo json_encode($sRes);
            exit;
        }

        $otpRes = verify_user_otp($db, $email, $otp, $otpAction);
        http_response_code($otpRes['http_code'] ?? ($otpRes['success'] ? 200 : 400));
        unset($otpRes['http_code']);
        echo json_encode($otpRes);
        break;

    case 'reset_password':
    case 'update_pwd':
        // Verify ownership via authenticated session OR single-use verified OTP reset_token BEFORE validation
        $authSession = netshield_verify_auth_token();
        $targetEmail = !empty($email) ? $email : ($authSession['email'] ?? '');
        $authorizedBySession = ($authSession && $authSession['email'] === $targetEmail);
        $authorizedByToken = (!$authorizedBySession) && !empty($targetEmail) && netshield_consume_reset_token($db, $targetEmail, $resetToken);
        if (!$authorizedBySession && !$authorizedByToken) {
            netshield_safe_json_error(401, 'Unauthorized: valid session or verified reset token required.');
        }

        if ($pwErr = netshield_validate_password((string)$password)) {
            netshield_safe_json_error(400, $pwErr);
        }
        $email = $targetEmail;

        $passHash = password_hash($password, PASSWORD_BCRYPT);
        $updated = false;

        if ($db instanceof mysqli) {
            $stmt = $db->prepare("UPDATE users SET password_hash = ? WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("ss", $passHash, $email);
                $stmt->execute();
                $updated = ($stmt->affected_rows >= 0);
                $stmt->close();
            }
        } elseif ($db instanceof PDO) {
            $stmt = $db->prepare("UPDATE users SET password_hash = ? WHERE email = ?");
            $stmt->execute([$passHash, $email]);
            $updated = true;
        }

        if ($updated) {
            http_response_code(200);
            echo json_encode(array("success" => true, "status" => "success", "message" => "Password updated successfully."));
        } else {
            netshield_safe_json_error(500, 'Failed to update password in central database.');
        }
        break;

    case 'update_profile':
        $authUser = require_auth();
        $authEmail = $authUser['email'];

        $displayName = empty($name) ? explode('@', $authEmail)[0] : $name;
        $updated = false;

        if (isset($conn) && $conn && !$conn->connect_error) {
            ensure_users_schema($conn);
            $stmt = $conn->prepare("UPDATE users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ? WHERE email = ?");
            if ($stmt) {
                $stmt->bind_param("sssssss", $displayName, $username, $phone, $dob, $gender, $country, $authEmail);
                $updated = $stmt->execute();
                $stmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            ensure_users_schema($GLOBALS['pdo']);
            $stmt = $GLOBALS['pdo']->prepare("UPDATE users SET name = ?, username = ?, phone = ?, dob = ?, gender = ?, country = ? WHERE email = ?");
            $updated = $stmt->execute([$displayName, $username, $phone, $dob, $gender, $country, $authEmail]);
        }

        $userProfile = [
            "name"     => $displayName,
            "username" => $username,
            "email"    => $authEmail,
            "phone"    => $phone,
            "dob"      => $dob,
            "gender"   => $gender,
            "country"  => $country
        ];

        echo json_encode(array(
            "success" => true,
            "status"  => "success",
            "message" => "Operative profile updated successfully.",
            "user"    => $userProfile
        ));
        break;

    case 'get_profile':
        $authUser = require_auth();
        $authEmail = $authUser['email'];
        $userProfile = null;
        if (isset($conn) && $conn && !$conn->connect_error) {
            ensure_users_schema($conn);
            $stmt = $conn->prepare("SELECT name, username, email, phone, dob, gender, country FROM users WHERE email = ? LIMIT 1");
            if ($stmt) {
                $stmt->bind_param("s", $authEmail);
                $stmt->execute();
                $res = $stmt->get_result();
                if ($res && $res->num_rows > 0) {
                    $userProfile = $res->fetch_assoc();
                }
                $stmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            ensure_users_schema($GLOBALS['pdo']);
            $stmt = $GLOBALS['pdo']->prepare("SELECT name, username, email, phone, dob, gender, country FROM users WHERE email = ? LIMIT 1");
            $stmt->execute([$authEmail]);
            $userProfile = $stmt->fetch(PDO::FETCH_ASSOC);
        }

        if (!$userProfile) {
            netshield_safe_json_error(404, 'User profile not found.');
        }

        echo json_encode(array(
            "success" => true,
            "status"  => "success",
            "user"    => $userProfile
        ));
        break;

    default:
        netshield_safe_json_error(400, 'Invalid action specified');
        break;
}
} catch (Throwable $e) {
    netshield_safe_json_error(500, 'An internal authentication error occurred.', '[NetShield Auth API Error] ' . $e->getMessage());
}
?>
