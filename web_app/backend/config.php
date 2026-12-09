<?php
// config.php - NetShield Global Configuration
// Loads settings exclusively from server environment variables or non-webroot .env file.
// Zero hardcoded credentials or static fallback secrets.

date_default_timezone_set('Asia/Kolkata');

if (!function_exists('netshield_load_env')) {
    function netshield_load_env(string $envPath): void {
        if (!is_file($envPath) || !is_readable($envPath)) {
            return;
        }
        $lines = @file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) return;
        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) continue;
            $eqPos = strpos($trimmed, '=');
            if ($eqPos === false) continue;
            $key = trim(substr($trimmed, 0, $eqPos));
            $val = trim(substr($trimmed, $eqPos + 1));
            $val = trim($val, "\"'");
            if ($key !== '' && getenv($key) === false) {
                putenv("{$key}={$val}");
                $_ENV[$key] = $val;
            }
        }
    }
}

if (!function_exists('netshield_root_dir')) {
    function netshield_root_dir(): string {
        $parent = dirname(__DIR__);
        return (basename($parent) === 'web_app') ? dirname($parent) : $parent;
    }
}

netshield_load_env(netshield_root_dir() . '/.env');

if (!function_exists('netshield_env')) {
    function netshield_env(string $key, string $default = ''): string {
        $val = getenv($key);
        return ($val === false) ? $default : (string)$val;
    }
}

// ── Database Configuration ────────────────────────────────────────────────────
define('DB_HOST',     netshield_env('NETSHIELD_DB_HOST', 'localhost'));
define('DB_USER',     netshield_env('NETSHIELD_DB_USER', 'netshield_app'));
define('DB_PASSWORD', netshield_env('NETSHIELD_DB_PASSWORD', ''));
define('DB_PASS',     DB_PASSWORD);
define('DB_NAME',     netshield_env('NETSHIELD_DB_NAME', 'netshield_db'));

// ── SMTP Mailer Configuration (Env Only) ──────────────────────────────────────
define('SMTP_HOST',      netshield_env('NETSHIELD_SMTP_HOST', 'smtp.gmail.com'));
define('SMTP_PORT',      (int)netshield_env('NETSHIELD_SMTP_PORT', '587'));
define('SMTP_USERNAME',  netshield_env('NETSHIELD_SMTP_USER', ''));
define('SMTP_USER',      SMTP_USERNAME);
define('SMTP_PASSWORD',  netshield_env('NETSHIELD_SMTP_PASS', ''));
define('SMTP_PASS',      SMTP_PASSWORD);
define('SMTP_FROM',      netshield_env('NETSHIELD_SMTP_FROM', SMTP_USERNAME));
define('SMTP_FROM_NAME', netshield_env('NETSHIELD_SMTP_FROM_NAME', 'WiShield - Security Matrix'));

// ── API Key, OTP & CORS Policies ──────────────────────────────────────────────
define('API_KEY', netshield_env('NETSHIELD_API_KEY', ''));
define('OTP_LENGTH', 6);
define('OTP_TTL_SECONDS', 300);            // 5 minutes
define('OTP_REQUEST_WINDOW_SECONDS', 900); // 15 minutes
define('OTP_MAX_REQUESTS_PER_WINDOW', 5);

// ── Optional Mailbox Deliverability API ───────────────────────────────────────
define('EMAIL_VERIFY_API_KEY', netshield_env('NETSHIELD_EMAIL_VERIFY_API_KEY', ''));
define('EMAIL_VERIFY_PROVIDER', netshield_env('NETSHIELD_EMAIL_VERIFY_PROVIDER', 'abstract'));

require_once __DIR__ . '/security.php';

if (!function_exists('get_db')) {
    function get_db() {
        global $conn;
        if (isset($conn) && $conn instanceof mysqli && !$conn->connect_error) {
            return $conn;
        }
        $db = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
        if ($db->connect_error && $db->connect_errno === 1049) {
            $raw = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD);
            if ($raw && !$raw->connect_error) {
                $stmt = $raw->prepare("CREATE DATABASE IF NOT EXISTS `" . str_replace('`', '', DB_NAME) . "` DEFAULT CHARACTER SET utf8mb4");
                if ($stmt) { $stmt->execute(); $stmt->close(); }
                $raw->close();
                $db = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
            }
        }
        if (!$db || $db->connect_error) {
            error_log('[NetShield DB] Connection error: ' . ($db ? $db->connect_error : 'unavailable'));
            netshield_safe_json_error(500, 'Database service unavailable.');
        }
        return $db;
    }
}
?>
