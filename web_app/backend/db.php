<?php
// db.php - Database connection helper for NetShield
if (function_exists('mysqli_report')) {
    mysqli_report(MYSQLI_REPORT_OFF);
}
ini_set('display_errors', 0);
ini_set('log_errors', 1);
error_reporting(E_ALL);

require_once __DIR__ . '/config.php';
netshield_send_security_headers();

$conn = null;
try {
    $conn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
} catch (Throwable $e) {
    $conn = null;
}

if ($conn && $conn->connect_error && $conn->connect_errno === 1049) {
    // Unknown database — create netshield_db automatically
    try {
        $rawConn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD);
        if ($rawConn && !$rawConn->connect_error) {
            $rawConn->query("CREATE DATABASE IF NOT EXISTS `" . DB_NAME . "` DEFAULT CHARACTER SET utf8mb4");
            $rawConn->close();
            $conn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
        }
    } catch (Throwable $e) {}
}

if (!$conn || $conn->connect_error) {
    if (empty($GLOBALS['netshield_allow_fallback'])) {
        echo json_encode([
            "status"  => "error",
            "message" => "Database connection failed. Please check MySQL service."
        ]);
        exit;
    }
}

// Ensure all essential tables exist
if ($conn && !$conn->connect_error) {
    $conn->query("CREATE TABLE IF NOT EXISTS `users` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `name` VARCHAR(100) NOT NULL,
        `email` VARCHAR(150) NOT NULL UNIQUE,
        `password_hash` VARCHAR(255) NOT NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        `last_login` TIMESTAMP NULL DEFAULT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `otp_verifications` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `email` VARCHAR(150) NOT NULL,
        `otp_code` VARCHAR(255) NOT NULL,
        `action` VARCHAR(50) NOT NULL,
        `attempts` INT DEFAULT 0,
        `is_used` TINYINT(1) DEFAULT 0,
        `expires_at` DATETIME NOT NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY `idx_email_action` (`email`, `action`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `pending_users` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `name` VARCHAR(100) NOT NULL,
        `username` VARCHAR(100) DEFAULT NULL,
        `email` VARCHAR(150) NOT NULL UNIQUE,
        `phone` VARCHAR(50) DEFAULT NULL,
        `dob` DATE DEFAULT NULL,
        `gender` VARCHAR(50) DEFAULT NULL,
        `country` VARCHAR(100) DEFAULT NULL,
        `password_hash` VARCHAR(255) NOT NULL,
        `otp_hash` VARCHAR(255) NOT NULL,
        `otp_expires_at` DATETIME NOT NULL,
        `last_otp_sent_at` DATETIME NOT NULL,
        `otp_attempts` INT DEFAULT 0,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY `idx_pending_email` (`email`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `rate_limits` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `rate_key` VARCHAR(100) NOT NULL,
        `action` VARCHAR(50) NOT NULL,
        `request_time` INT NOT NULL,
        KEY `idx_rate_key_action` (`rate_key`, `action`, `request_time`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `logs` (
        `id` VARCHAR(50) NOT NULL PRIMARY KEY,
        `email` VARCHAR(150) DEFAULT 'system',
        `event` VARCHAR(100) NOT NULL,
        `time` BIGINT NOT NULL,
        `description` TEXT NOT NULL,
        `icon` VARCHAR(50) NOT NULL,
        `color` VARCHAR(50) NOT NULL,
        `severity` ENUM('HIGH', 'MEDIUM', 'LOW') DEFAULT 'LOW',
        `resolved` TINYINT(1) DEFAULT 0,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `wifi_scans` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `user_email` VARCHAR(150) DEFAULT 'anonymous',
        `ssid` VARCHAR(100) NOT NULL,
        `bssid` VARCHAR(50) NOT NULL,
        `vendor` VARCHAR(100) DEFAULT 'Generic',
        `rssi` INT NOT NULL,
        `band` VARCHAR(20) NOT NULL,
        `channel` INT NOT NULL,
        `security` VARCHAR(50) NOT NULL,
        `is_rogue` TINYINT(1) DEFAULT 0,
        `scanned_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `security_alerts` (
        `id` VARCHAR(50) PRIMARY KEY,
        `user_email` VARCHAR(150) DEFAULT 'system',
        `device_id` VARCHAR(255) DEFAULT NULL,
        `title` VARCHAR(255) NOT NULL,
        `message` TEXT NOT NULL,
        `severity` ENUM('CRITICAL', 'WARNING', 'INFO') DEFAULT 'WARNING',
        `type` VARCHAR(50) DEFAULT 'THREAT',
        `resolved` TINYINT(1) DEFAULT 0,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
}

/**
 * Detects whether 'otp_verifications' or 'otp_codes' exists in the database
 * so backend uses existing server table without duplicating or throwing errors.
 */
function get_otp_table_info($conn): array {
    $res = $conn->query("SHOW TABLES LIKE 'otp_verifications'");
    if ($res && $res->num_rows > 0) {
        return [
            'table'      => 'otp_verifications',
            'col_email'  => 'email',
            'col_code'   => 'otp_code',
            'col_action' => 'action',
            'col_exp'    => 'expires_at'
        ];
    }
    $res2 = $conn->query("SHOW TABLES LIKE 'otp_codes'");
    if ($res2 && $res2->num_rows > 0) {
        return [
            'table'      => 'otp_codes',
            'col_email'  => 'email',
            'col_code'   => 'otp',
            'col_action' => 'purpose',
            'col_exp'    => 'expires_at'
        ];
    }
    // Default creation if neither exists
    $conn->query("CREATE TABLE IF NOT EXISTS `otp_verifications` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `email` VARCHAR(150) NOT NULL,
        `otp_code` VARCHAR(255) NOT NULL,
        `action` VARCHAR(50) NOT NULL,
        `attempts` INT DEFAULT 0,
        `is_used` TINYINT(1) DEFAULT 0,
        `expires_at` DATETIME NOT NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY `idx_email_action` (`email`, `action`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `pending_users` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `name` VARCHAR(100) NOT NULL,
        `username` VARCHAR(100) DEFAULT NULL,
        `email` VARCHAR(150) NOT NULL UNIQUE,
        `phone` VARCHAR(50) DEFAULT NULL,
        `dob` DATE DEFAULT NULL,
        `gender` VARCHAR(50) DEFAULT NULL,
        `country` VARCHAR(100) DEFAULT NULL,
        `password_hash` VARCHAR(255) NOT NULL,
        `otp_hash` VARCHAR(255) NOT NULL,
        `otp_expires_at` DATETIME NOT NULL,
        `last_otp_sent_at` DATETIME NOT NULL,
        `otp_attempts` INT DEFAULT 0,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY `idx_pending_email` (`email`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    $conn->query("CREATE TABLE IF NOT EXISTS `rate_limits` (
        `id` INT AUTO_INCREMENT PRIMARY KEY,
        `rate_key` VARCHAR(100) NOT NULL,
        `action` VARCHAR(50) NOT NULL,
        `request_time` INT NOT NULL,
        KEY `idx_rate_key_action` (`rate_key`, `action`, `request_time`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

    return [
        'table'      => 'otp_verifications',
        'col_email'  => 'email',
        'col_code'   => 'otp_code',
        'col_action' => 'action',
        'col_exp'    => 'expires_at'
    ];
}
?>
