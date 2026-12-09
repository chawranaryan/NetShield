<?php
date_default_timezone_set('Asia/Kolkata');
/**
 * Dedicated POST /verify-signup-otp endpoint.
 * Takes email + otp, checks expiry and match, and on success activates the account.
 */

$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/mailer.php';

if (isset($_SERVER['REQUEST_METHOD']) && $_SERVER['REQUEST_METHOD'] !== 'POST' && php_sapi_name() !== 'cli') {
    netshield_safe_json_error(405, 'Method not allowed. Only POST is accepted.');
}

$json = file_get_contents('php://input');
if (empty($json) && php_sapi_name() === 'cli') {
    $json = file_get_contents('php://stdin');
}
$data = json_decode($json, true) ?: $_POST;

$email = strtolower(trim($data['email'] ?? ''));
$otp = trim($data['otp'] ?? ($data['otp_code'] ?? ''));
$clientIp = netshield_get_client_ip();

if ($email === '' || $otp === '') {
    netshield_safe_json_error(400, 'Email address and 6-digit OTP code are required.');
}

$db = get_active_db();
if (!$db) {
    netshield_safe_json_error(500, 'Database service unavailable. Cannot verify OTP.');
}

ensure_rate_limits_schema($db);

if (!check_rate_limit($db, 'ip_' . $clientIp, 'verify_signup', 15, 900)) {
    netshield_safe_json_error(429, 'Too many verification attempts from this IP. Please wait.');
}
record_rate_limit($db, 'ip_' . $clientIp, 'verify_signup');

$res = verify_signup_otp_code($db, $email, $otp);
http_response_code($res['http_code'] ?? ($res['success'] ? 200 : 400));
unset($res['http_code']);
if (!isset($res['status'])) {
    $res['status'] = !empty($res['success']) ? 'success' : 'error';
}
echo json_encode($res);
exit;
?>
