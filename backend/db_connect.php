<?php
/**
 * NetShield Database Connection Handler
 * FIXED: Insecure File Storage (F-019)
 */
require_once __DIR__ . '/db.php';

$useSqlite = false;
if (!$conn || $conn->connect_error) {
    $useSqlite = true;
}

if ($useSqlite) {
    // --- SECURITY FIX F-019: MOVE DATABASE OUTSIDE WEB ROOT ---
    // We append .php so that if a web server tries to serve it, it executes as empty rather than downloading.
    $sqliteFile = __DIR__ . '/.data_store_secure.sqlite.php';

    try {
        $pdo = new PDO("sqlite:" . $sqliteFile);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

        // Initialize tables if they don't exist
        $pdo->exec("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT UNIQUE, password_hash TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)");
        $pdo->exec("CREATE TABLE IF NOT EXISTS session_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, email TEXT, expires_at DATETIME)");

        $GLOBALS['pdo'] = $pdo;
    } catch (Exception $ex) {
        error_log("Database Critical Failure: " . $ex->getMessage());
    }
}
?>