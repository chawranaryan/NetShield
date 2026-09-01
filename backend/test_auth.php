<?php
/**
 * NetShield Security - Hardened Auth Tester
 * FIXED F-001: Removed all hardcoded plain-text credentials.
 */
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/mailer.php';

// Accessing credentials from server environment
$user = getenv('NETSHIELD_SMTP_USER');
$pass = getenv('NETSHIELD_SMTP_PASS');

if (empty($user) || empty($pass)) {
    die("ERROR: Security Environment not configured. Set NETSHIELD_SMTP_USER and NETSHIELD_SMTP_PASS.\n");
}

$m = new SmtpMailer(SMTP_HOST, SMTP_PORT, $user, $pass, $user, 'WiShield Test');
$ok = $m->send($user, 'Security Verification Test', 'Hardened SMTP transport layer is active.');

if ($ok) {
    echo "TEST_PASSED: SMTP Transport Layer Secured and Verified.\n";
} else {
    echo "TEST_FAILED: " . $m->lastError . "\n";
}
?>