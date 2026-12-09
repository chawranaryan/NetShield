-- WiShield Enterprise Database Schema
CREATE DATABASE IF NOT EXISTS `netshield_db` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `netshield_db`;

-- 1. Users Table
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
    `is_active` TINYINT(1) DEFAULT 1,
    `role` VARCHAR(32) DEFAULT 'user',
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    `last_login` TIMESTAMP NULL DEFAULT NULL,
    `last_otp_sent_at` DATETIME NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. OTP Verification State Table
CREATE TABLE IF NOT EXISTS `otp_verifications` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `email` VARCHAR(150) NOT NULL,
    `otp_code` VARCHAR(255) NOT NULL,
    `action` VARCHAR(50) NOT NULL,
    `attempts` INT DEFAULT 0,
    `is_used` TINYINT(1) DEFAULT 0,
    `expires_at` DATETIME NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_email_action` (`email`, `action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2b. Pending Signups Table (No active account until verified)
CREATE TABLE IF NOT EXISTS `pending_users` (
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
    KEY `idx_pending_email` (`email`),
    KEY `idx_pending_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2c. Rate Limits Table (IP and Email abuse & bounce protection)
CREATE TABLE IF NOT EXISTS `rate_limits` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `rate_key` VARCHAR(100) NOT NULL,
    `action` VARCHAR(50) NOT NULL,
    `request_time` INT NOT NULL,
    KEY `idx_rate_key_action` (`rate_key`, `action`, `request_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Migration helpers for upgrading existing installations:
-- ALTER TABLE `users` ADD COLUMN `last_otp_sent_at` DATETIME NULL DEFAULT NULL;
-- ALTER TABLE `users` ADD UNIQUE (`email`);
-- ALTER TABLE `otp_verifications` MODIFY `otp_code` VARCHAR(255) NOT NULL;
-- ALTER TABLE `otp_verifications` ADD COLUMN `attempts` INT DEFAULT 0;
-- ALTER TABLE `otp_verifications` ADD COLUMN `is_used` TINYINT(1) DEFAULT 0;

-- 3. Security Logs & Threat Audit Table
CREATE TABLE IF NOT EXISTS `logs` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Wi-Fi Scan Records Table
CREATE TABLE IF NOT EXISTS `wifi_scans` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Real-Time Security Alerts Table
CREATE TABLE IF NOT EXISTS `security_alerts` (
    `id` VARCHAR(50) PRIMARY KEY,
    `user_email` VARCHAR(150) DEFAULT 'system',
    `device_id` VARCHAR(255) DEFAULT NULL,
    `title` VARCHAR(255) NOT NULL,
    `message` TEXT NOT NULL,
    `severity` ENUM('CRITICAL', 'WARNING', 'INFO') DEFAULT 'WARNING',
    `type` VARCHAR(50) DEFAULT 'THREAT',
    `resolved` TINYINT(1) DEFAULT 0,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY `idx_device_id` (`device_id`),
    KEY `idx_user_email` (`user_email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. Single-Use Cryptographic Password Reset Tokens Table
CREATE TABLE IF NOT EXISTS `password_resets` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `email` VARCHAR(150) NOT NULL UNIQUE,
    `token_hash` CHAR(64) NOT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 7. Scheduled Cleanup Events (Deterministic 30-Min Pending User & 15-Min Rate Limit Purge)
CREATE EVENT IF NOT EXISTS `ev_cleanup_pending_users`
ON SCHEDULE EVERY 10 MINUTE
DO DELETE FROM `pending_users` WHERE `created_at` < NOW() - INTERVAL 30 MINUTE;

CREATE EVENT IF NOT EXISTS `ev_cleanup_rate_limits`
ON SCHEDULE EVERY 10 MINUTE
DO DELETE FROM `rate_limits` WHERE `request_time` < UNIX_TIMESTAMP(NOW() - INTERVAL 15 MINUTE);
