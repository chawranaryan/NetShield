<?php
/**
 * NetShield Database Connection Handler
 * Supports MySQL with automatic non-webroot SQLite fallback for zero-downtime operation.
 */

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';

$useSqlite = false;

if (!$conn || $conn->connect_error) {
    $useSqlite = true;
}

if ($useSqlite || !$conn || $conn->connect_error) {
    // Store SQLite database outside web root under /storage/netshield.sqlite
    $storageDir = (function_exists('netshield_root_dir') ? netshield_root_dir() : dirname(__DIR__)) . '/storage';
    if (!is_dir($storageDir)) {
        @mkdir($storageDir, 0750, true);
    }
    $sqliteFile = $storageDir . '/netshield.sqlite';
    try {
        $pdo = new PDO("sqlite:" . $sqliteFile);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

        // Initialize SQLite tables (no legacy plaintext otp_codes table)
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                username TEXT NULL,
                email TEXT UNIQUE NOT NULL,
                phone TEXT NULL,
                dob TEXT NULL,
                gender TEXT NULL,
                country TEXT NULL,
                role TEXT DEFAULT 'user',
                password_hash TEXT NOT NULL,
                last_otp_sent_at DATETIME NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS otp_verifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                otp_code TEXT NOT NULL,
                action TEXT NOT NULL,
                attempts INTEGER DEFAULT 0,
                is_used INTEGER DEFAULT 0,
                expires_at DATETIME NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS password_resets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL,
                token_hash TEXT NOT NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS wifi_scans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_email TEXT DEFAULT 'anonymous',
                ssid TEXT NOT NULL,
                bssid TEXT NOT NULL,
                vendor TEXT DEFAULT 'Generic',
                rssi INTEGER NOT NULL,
                band TEXT NOT NULL,
                channel INTEGER NOT NULL,
                security TEXT NOT NULL,
                is_rogue INTEGER DEFAULT 0,
                scanned_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS security_alerts (
                id TEXT PRIMARY KEY,
                user_email TEXT DEFAULT 'system',
                device_id TEXT DEFAULT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                severity TEXT DEFAULT 'WARNING',
                type TEXT DEFAULT 'THREAT',
                resolved INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS logs (
                id TEXT PRIMARY KEY,
                email TEXT DEFAULT 'system',
                event TEXT NOT NULL,
                time INTEGER NOT NULL,
                description TEXT NOT NULL,
                icon TEXT NOT NULL,
                color TEXT NOT NULL,
                severity TEXT DEFAULT 'LOW',
                resolved INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        ");

        $GLOBALS['pdo'] = $pdo;
    } catch (Exception $ex) {
        error_log('[NetShield SQLite Fallback] ' . $ex->getMessage());
        $GLOBALS['file_fallback'] = true;
    }
}
?>
