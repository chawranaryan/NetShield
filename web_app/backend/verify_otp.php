<?php
$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/mailer.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' && php_sapi_name() !== 'cli') {
    netshield_safe_json_error(405, 'Invalid request method. Only POST is allowed.');
}

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$email    = strtolower(trim($data['email'] ?? ''));
$otp_code = isset($data['otp_code']) ? trim($data['otp_code']) : (isset($data['otp']) ? trim($data['otp']) : '');
$action   = isset($data['action']) ? trim($data['action']) : 'login';
$clientIp = netshield_get_client_ip();

if ($email === '' || $otp_code === '') {
    netshield_safe_json_error(400, 'Email and otp_code parameters are required.');
}

$db = get_active_db();
if (!$db) {
    netshield_safe_json_error(500, 'Database connection failed. Cannot verify OTP.');
}

ensure_otp_schema($db);
ensure_pending_users_schema($db);
ensure_users_schema($db);
ensure_rate_limits_schema($db);

if (!check_rate_limit($db, 'ip_' . $clientIp, 'verify_otp', 15, 900)) {
    netshield_safe_json_error(429, 'Too many verification attempts from this IP. Please wait.');
}
record_rate_limit($db, 'ip_' . $clientIp, 'verify_otp');

if ($action === 'signup') {
    $res = verify_signup_otp_code($db, $email, $otp_code);
    http_response_code($res['http_code'] ?? ($res['success'] ? 200 : 400));
    unset($res['http_code']);
    if (!isset($res['status'])) $res['status'] = !empty($res['success']) ? 'success' : 'error';
    echo json_encode($res);
    exit;
}

$res = verify_user_otp($db, $email, $otp_code, $action);
http_response_code($res['http_code'] ?? ($res['success'] ? 200 : 400));
$out = [
    'status'  => $res['success'] ? 'success' : 'error',
    'success' => $res['success'],
    'message' => $res['message'] ?? ($res['error'] ?? 'Failed to verify OTP.'),
    'error'   => $res['error'] ?? null
];
if (!empty($res['token'])) $out['token'] = $res['token'];
if (!empty($res['reset_token'])) $out['reset_token'] = $res['reset_token'];
echo json_encode($out);
exit;
?>
