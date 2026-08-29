<?php
/**
 * WiShield Enterprise Alert System Backend API Endpoint
 * Manages real-time threat alerts, persistence, resolution, and simulation.
 */
header("Content-Type: application/json");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-API-KEY");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

$action   = $data['action'] ?? 'get_alerts';
$email    = strtolower(trim($data['email'] ?? 'system'));
$deviceId = trim($data['device_id'] ?? $data['deviceId'] ?? '');

// Ensure security_alerts table exists in MySQL database with device_id column
function ensure_alerts_table($db) {
    if (!$db) return;
    $sql = "CREATE TABLE IF NOT EXISTS `security_alerts` (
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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;";
    if ($db instanceof mysqli) {
        @$db->query($sql);
        // Ensure device_id column exists if table was created previously without it
        @$db->query("ALTER TABLE `security_alerts` ADD COLUMN `device_id` VARCHAR(255) DEFAULT NULL AFTER `user_email`");
    } elseif ($db instanceof PDO) {
        @$db->exec($sql);
        try {
            @$db->exec("ALTER TABLE `security_alerts` ADD COLUMN `device_id` VARCHAR(255) DEFAULT NULL AFTER `user_email`");
        } catch (Exception $e) {}
    }
}

if (isset($conn) && $conn) {
    ensure_alerts_table($conn);
} elseif (isset($GLOBALS['pdo'])) {
    ensure_alerts_table($GLOBALS['pdo']);
}

switch ($action) {
    case 'get_alerts':
        $alerts = [];
        if (isset($conn) && $conn && !$conn->connect_error) {
            if (!empty($deviceId) && !empty($email) && $email !== 'system') {
                $stmt = $conn->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts WHERE (device_id = ? OR (device_id IS NULL AND (user_email = ? OR user_email = 'system'))) ORDER BY created_at DESC LIMIT 50");
                if ($stmt) {
                    $stmt->bind_param("ss", $deviceId, $email);
                    $stmt->execute();
                    $res = $stmt->get_result();
                    while ($row = $res->fetch_assoc()) {
                        $row['resolved'] = (bool)$row['resolved'];
                        $alerts[] = $row;
                    }
                    $stmt->close();
                }
            } elseif (!empty($deviceId)) {
                $stmt = $conn->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts WHERE (device_id = ? OR device_id IS NULL OR user_email = 'system') ORDER BY created_at DESC LIMIT 50");
                if ($stmt) {
                    $stmt->bind_param("s", $deviceId);
                    $stmt->execute();
                    $res = $stmt->get_result();
                    while ($row = $res->fetch_assoc()) {
                        $row['resolved'] = (bool)$row['resolved'];
                        $alerts[] = $row;
                    }
                    $stmt->close();
                }
            } else {
                $res = $conn->query("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts ORDER BY created_at DESC LIMIT 50");
                if ($res) {
                    while ($row = $res->fetch_assoc()) {
                        $row['resolved'] = (bool)$row['resolved'];
                        $alerts[] = $row;
                    }
                }
            }
        } elseif (isset($GLOBALS['pdo'])) {
            if (!empty($deviceId) && !empty($email) && $email !== 'system') {
                $stmt = $GLOBALS['pdo']->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts WHERE (device_id = ? OR (device_id IS NULL AND (user_email = ? OR user_email = 'system'))) ORDER BY created_at DESC LIMIT 50");
                $stmt->execute([$deviceId, $email]);
                $raw = $stmt->fetchAll(PDO::FETCH_ASSOC);
                foreach ($raw as $row) {
                    $row['resolved'] = (bool)$row['resolved'];
                    $alerts[] = $row;
                }
            } elseif (!empty($deviceId)) {
                $stmt = $GLOBALS['pdo']->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts WHERE (device_id = ? OR device_id IS NULL OR user_email = 'system') ORDER BY created_at DESC LIMIT 50");
                $stmt->execute([$deviceId]);
                $raw = $stmt->fetchAll(PDO::FETCH_ASSOC);
                foreach ($raw as $row) {
                    $row['resolved'] = (bool)$row['resolved'];
                    $alerts[] = $row;
                }
            } else {
                $stmt = $GLOBALS['pdo']->query("SELECT id, user_email, device_id, title, message, severity, type, resolved, UNIX_TIMESTAMP(created_at)*1000 AS timestamp FROM security_alerts ORDER BY created_at DESC LIMIT 50");
                if ($stmt) {
                    $raw = $stmt->fetchAll(PDO::FETCH_ASSOC);
                    foreach ($raw as $row) {
                        $row['resolved'] = (bool)$row['resolved'];
                        $alerts[] = $row;
                    }
                }
            }
        }

        // Filter out any default placeholder alerts
        $alerts = array_values(array_filter($alerts, function($a) {
            return isset($a['id']) && $a['id'] !== 'ALT-101' && $a['id'] !== 'ALT-102';
        }));

        echo json_encode([
            "success" => true,
            "status"  => "success",
            "device_id" => $deviceId,
            "alerts"  => $alerts
        ]);
        break;

    case 'add_alert':
    case 'trigger_simulated_alert':
        $title    = trim($data['title'] ?? 'Security Threat Warning');
        $message  = trim($data['message'] ?? 'Suspicious network telemetry detected.');
        $severity = strtoupper(trim($data['severity'] ?? 'WARNING'));
        $type     = trim($data['type'] ?? 'THREAT');
        $alertId  = 'ALT-' . mt_rand(100, 999);

        if (!in_array($severity, ['CRITICAL', 'WARNING', 'INFO'])) {
            $severity = 'WARNING';
        }

        $inserted = false;
        if (isset($conn) && $conn && !$conn->connect_error) {
            $stmt = $conn->prepare("INSERT INTO security_alerts (id, user_email, device_id, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, 0)");
            if ($stmt) {
                $stmt->bind_param("sssssss", $alertId, $email, $deviceId, $title, $message, $severity, $type);
                $inserted = $stmt->execute();
                $stmt->close();
            } else {
                $fallback = $conn->prepare("INSERT INTO security_alerts (id, user_email, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, 0)");
                $fallback->bind_param("ssssss", $alertId, $email, $title, $message, $severity, $type);
                $inserted = $fallback->execute();
                $fallback->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            try {
                $stmt = $GLOBALS['pdo']->prepare("INSERT INTO security_alerts (id, user_email, device_id, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, 0)");
                $inserted = $stmt->execute([$alertId, $email, $deviceId, $title, $message, $severity, $type]);
            } catch (Exception $e) {
                $stmt = $GLOBALS['pdo']->prepare("INSERT INTO security_alerts (id, user_email, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, 0)");
                $inserted = $stmt->execute([$alertId, $email, $title, $message, $severity, $type]);
            }
        }

        echo json_encode([
            "success"   => true,
            "status"    => "success",
            "message"   => "Alert created successfully for device.",
            "device_id" => $deviceId,
            "alert"     => [
                "id"        => $alertId,
                "user_email"=> $email,
                "device_id" => $deviceId,
                "title"     => $title,
                "message"   => $message,
                "severity"  => $severity,
                "type"      => $type,
                "resolved"  => false,
                "timestamp" => time() * 1000
            ]
        ]);
        break;

    case 'resolve_alert':
        $alertId = trim($data['alert_id'] ?? '');
        if (empty($alertId)) {
            echo json_encode(["success" => false, "error" => "Alert ID is required"]);
            exit;
        }

        if (isset($conn) && $conn && !$conn->connect_error) {
            $stmt = $conn->prepare("UPDATE security_alerts SET resolved = 1 WHERE id = ?");
            if ($stmt) {
                $stmt->bind_param("s", $alertId);
                $stmt->execute();
                $stmt->close();
            }
        } elseif (isset($GLOBALS['pdo'])) {
            $stmt = $GLOBALS['pdo']->prepare("UPDATE security_alerts SET resolved = 1 WHERE id = ?");
            $stmt->execute([$alertId]);
        }

        echo json_encode([
            "success" => true,
            "status"  => "success",
            "message" => "Alert {$alertId} resolved successfully."
        ]);
        break;

    case 'clear_alerts':
        if (!empty($deviceId)) {
            if (isset($conn) && $conn && !$conn->connect_error) {
                $stmt = $conn->prepare("DELETE FROM security_alerts WHERE device_id = ? OR (device_id IS NULL AND user_email = ?)");
                if ($stmt) {
                    $stmt->bind_param("ss", $deviceId, $email);
                    $stmt->execute();
                    $stmt->close();
                }
            } elseif (isset($GLOBALS['pdo'])) {
                $stmt = $GLOBALS['pdo']->prepare("DELETE FROM security_alerts WHERE device_id = ? OR (device_id IS NULL AND user_email = ?)");
                $stmt->execute([$deviceId, $email]);
            }
        } else {
            if (isset($conn) && $conn && !$conn->connect_error) {
                $conn->query("DELETE FROM security_alerts");
            } elseif (isset($GLOBALS['pdo'])) {
                $GLOBALS['pdo']->exec("DELETE FROM security_alerts");
            }
        }

        echo json_encode([
            "success"   => true,
            "status"    => "success",
            "device_id" => $deviceId,
            "message"   => "Device security alerts cleared successfully."
        ]);
        break;

    default:
        echo json_encode(["success" => false, "error" => "Invalid action specified"]);
        break;
}
?>
