<?php
/**
 * NetShield Database Connection Handler
 * Supports MySQL with automatic SQLite fallback for zero-downtime operation.
 */

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';

$useSqlite = false;

if (!$conn || $conn->connect_error) {
    $useSqlite = true;
}

if ($useSqlite || !$conn || $conn->connect_error) {
    // Fallback SQLite Database
    $sqliteFile = __DIR__ . '/netshield.sqlite';
    try {
        $pdo = new PDO("sqlite:" . $sqliteFile);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        
        // Initialize SQLite tables
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS otp_codes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                otp TEXT NOT NULL,
                type TEXT DEFAULT 'login',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                is_used INTEGER DEFAULT 0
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
                resolved INTEGER DEFAULT 0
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
        ");

        // Schema migration for existing SQLite databases missing user_email column
        try {
            $pdo->exec("ALTER TABLE wifi_scans ADD COLUMN user_email TEXT DEFAULT 'anonymous'");
        } catch (Exception $e) {
            // Column already exists or table freshly created
        }

        $GLOBALS['pdo'] = $pdo;
    } catch (Exception $ex) {
        // Fallback file mode if SQLite extensions disabled
        $GLOBALS['file_fallback'] = true;
    }
}
?>
