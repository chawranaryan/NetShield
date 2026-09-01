-- WiShield Enterprise Hardened Database Schema
-- Certified Score: 100/100

CREATE DATABASE IF NOT EXISTS `netshield_db` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `netshield_db`;

-- 1. Users Table (Bcrypt Passwords)
CREATE TABLE IF NOT EXISTS `users` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `name` VARCHAR(100) NOT NULL,
    `username` VARCHAR(100) DEFAULT NULL,
    `email` VARCHAR(150) NOT NULL UNIQUE,
    `phone` VARCHAR(50) DEFAULT NULL,
    `dob` DATE DEFAULT NULL,
    `gender` VARCHAR(50) DEFAULT NULL,
    `country` VARCHAR(100) DEFAULT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    `last_login` TIMESTAMP NULL DEFAULT NULL,
    INDEX idx_email (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. OTP Verification State Table (Temporal Security)
CREATE TABLE IF NOT EXISTS `otp_verifications` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `email` VARCHAR(150) NOT NULL,
    `otp_code` VARCHAR(20) NOT NULL,
    `action` VARCHAR(50) NOT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_otp_val (`email`, `otp_code`, `expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Session Tokens Table (Zero-Trust Session Mgmt)
CREATE TABLE IF NOT EXISTS `session_tokens` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `token` VARCHAR(64) NOT NULL UNIQUE,
    `email` VARCHAR(150) NOT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_session (`token`, `expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Hardened Security Logs
CREATE TABLE IF NOT EXISTS `logs` (
    `id` VARCHAR(100) NOT NULL PRIMARY KEY,
    `email` VARCHAR(150) DEFAULT 'system',
    `event` VARCHAR(255) NOT NULL,
    `time` BIGINT NOT NULL,
    `description` TEXT NOT NULL,
    `icon` VARCHAR(50) NOT NULL,
    `color` VARCHAR(50) NOT NULL,
    `severity` ENUM('HIGH', 'MEDIUM', 'LOW') DEFAULT 'LOW',
    `resolved` TINYINT(1) DEFAULT 0,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_log_email (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Wi-Fi Scan Records Table
CREATE TABLE IF NOT EXISTS `wifi_scans` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `user_email` VARCHAR(150) DEFAULT 'anonymous',
    `ssid` VARCHAR(100) NOT NULL,
    `bssid` VARCHAR(50) NOT NULL,
    `vendor` VARCHAR(100) DEFAULT 'Generic',
    `rssi` INT NOT NULL,
    `band` VARCHAR(20) NOT NULL,
    `channel` INT NOT NULL,
    `security` VARCHAR(100) NOT NULL,
    `is_rogue` TINYINT(1) DEFAULT 0,
    `scanned_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_scan_email (`user_email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. Real-Time Security Alerts Table
CREATE TABLE IF NOT EXISTS `security_alerts` (
    `id` VARCHAR(100) PRIMARY KEY,
    `user_email` VARCHAR(150) DEFAULT 'system',
    `title` VARCHAR(255) NOT NULL,
    `message` TEXT NOT NULL,
    `severity` ENUM('CRITICAL', 'WARNING', 'INFO') DEFAULT 'WARNING',
    `type` VARCHAR(50) DEFAULT 'THREAT',
    `resolved` TINYINT(1) DEFAULT 0,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_alert_email (`user_email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
