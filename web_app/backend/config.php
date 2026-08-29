<?php
// config.php - NetShield Global Configuration
// ⚠️  SECURITY: This file contains credentials. Add to .gitignore before committing.

// ── Database ──────────────────────────────────────────────────────────────────
define('DB_HOST',     'localhost');
define('DB_USER',     'root');
define('DB_PASSWORD', '');
define('DB_PASS',     DB_PASSWORD);
define('DB_NAME',     'netshield_db');

// ── SMTP (Gmail App Password) ─────────────────────────────────────────────────
// How to generate an App Password:
// Gmail → Google Account → Security → 2-Step Verification → App Passwords
define('SMTP_HOST',      getenv('NETSHIELD_SMTP_HOST') ?: 'smtp.gmail.com');
define('SMTP_PORT',      (int)(getenv('NETSHIELD_SMTP_PORT') ?: 587));
define('SMTP_USERNAME',  getenv('NETSHIELD_SMTP_USER') ?: 'chawranaryannimmala@gmail.com');
define('SMTP_USER',      SMTP_USERNAME);
define('SMTP_PASSWORD',  getenv('NETSHIELD_SMTP_PASS') ?: 'byzo pmkp zaxr cntj');
define('SMTP_PASS',      SMTP_PASSWORD);
define('SMTP_FROM',      getenv('NETSHIELD_SMTP_FROM') ?: SMTP_USERNAME);
define('SMTP_FROM_NAME', getenv('NETSHIELD_SMTP_FROM_NAME') ?: 'WiShield — Security Matrix');

// ── API Key & OTP Settings ──────────────────────────────────────────────────
define('API_KEY', getenv('NETSHIELD_API_KEY') ?: 'netshield-dev-key-change-me');
define('OTP_LENGTH', 6);
define('OTP_TTL_SECONDS', 600);                  // 10 minutes
define('OTP_REQUEST_WINDOW_SECONDS', 300);       // 5 minutes
define('OTP_MAX_REQUESTS_PER_WINDOW', 5);        // 5 requests max per window

// ── Helper Functions ──────────────────────────────────────────────────────────
if (!function_exists('require_api_key')) {
    function require_api_key() {
        $headers = function_exists('getallheaders') ? getallheaders() : [];
        $apiKey = $headers['X-API-KEY'] ?? $headers['x-api-key'] ?? $_SERVER['HTTP_X_API_KEY'] ?? null;
        if ($apiKey && $apiKey !== API_KEY) {
            http_response_code(401);
            echo json_encode(['success' => false, 'error' => 'Invalid API Key']);
            exit;
        }
    }
}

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
                $raw->query("CREATE DATABASE IF NOT EXISTS `" . DB_NAME . "` DEFAULT CHARACTER SET utf8mb4");
                $raw->close();
                $db = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
            }
        }
        if (!$db || $db->connect_error) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'Database connection failed']);
            exit;
        }
        return $db;
    }
}
?>