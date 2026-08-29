<?php
// db.php - Database connection helper for NetShield
ini_set('display_errors', 0);
error_reporting(0);

// ─── CORS Headers ───────────────────────────────────────────────
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

header("Content-Type: application/json; charset=UTF-8");

require_once __DIR__ . '/config.php';

$conn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);

if ($conn && $conn->connect_error && $conn->connect_errno === 1049) {
    // Unknown database — create netshield_db automatically
    $rawConn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD);
    if ($rawConn && !$rawConn->connect_error) {
        $rawConn->query("CREATE DATABASE IF NOT EXISTS `" . DB_NAME . "` DEFAULT CHARACTER SET utf8mb4");
        $rawConn->close();
        $conn = @new mysqli(DB_HOST, DB_USER, DB_PASSWORD, DB_NAME);
    }
}

if (!$conn || $conn->connect_error) {
    echo json_encode([
        "status"  => "error",
        "message" => "Database connection failed. Please check MySQL service."
    ]);
    exit;
}

// Ensure users table exists
$conn->query("CREATE TABLE IF NOT EXISTS `users` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `name` VARCHAR(100) NOT NULL,
    `email` VARCHAR(150) NOT NULL UNIQUE,
    `password_hash` VARCHAR(255) NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    `last_login` TIMESTAMP NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");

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
        `otp_code` VARCHAR(20) NOT NULL,
        `action` VARCHAR(50) NOT NULL,
        `expires_at` DATETIME NOT NULL,
        `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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
