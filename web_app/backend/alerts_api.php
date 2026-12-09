<?php
/**
 * WiShield Enterprise Alert System Backend API Endpoint (Hardened)
 * Requires authenticated bearer/cookie session and strict owner tenant scoping.
 */
$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/db_connect.php';

$authUser = require_auth();
$email = $authUser['email'];

try {
    $json = file_get_contents('php://input');
    $data = json_decode($json, true);
    if (!is_array($data)) $data = $_POST;
    if (!is_array($data)) $data = [];

    $action   = $data['action'] ?? 'get_alerts';
    $deviceId = substr(trim((string)($data['device_id'] ?? $data['deviceId'] ?? '')), 0, 128);

    function ensure_alerts_table($db) {
        if (!$db) return;
        try {
            if ($db instanceof mysqli) {
                @$db->query("CREATE TABLE IF NOT EXISTS `security_alerts` (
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
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
            } elseif ($db instanceof PDO) {
                $db->exec("CREATE TABLE IF NOT EXISTS security_alerts (
                    id TEXT PRIMARY KEY,
                    user_email TEXT DEFAULT 'system',
                    device_id TEXT DEFAULT NULL,
                    title TEXT NOT NULL,
                    message TEXT NOT NULL,
                    severity TEXT DEFAULT 'WARNING',
                    type TEXT DEFAULT 'THREAT',
                    resolved INTEGER DEFAULT 0,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );");
            }
        } catch (Throwable $ex) {
            error_log('[NetShield Alerts Schema] ' . $ex->getMessage());
        }
    }

    $activeDb = (isset($conn) && $conn && !$conn->connect_error) ? $conn : ($GLOBALS['pdo'] ?? null);
    ensure_alerts_table($activeDb);

    switch ($action) {
        case 'get_alerts':
            $alerts = [];
            if ($activeDb instanceof mysqli) {
                if ($deviceId !== '') {
                    $stmt = $activeDb->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, created_at FROM security_alerts WHERE user_email = ? AND (device_id = ? OR device_id IS NULL) ORDER BY created_at DESC LIMIT 50");
                    $stmt->bind_param("ss", $email, $deviceId);
                } else {
                    $stmt = $activeDb->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, created_at FROM security_alerts WHERE user_email = ? ORDER BY created_at DESC LIMIT 50");
                    $stmt->bind_param("s", $email);
                }
                if ($stmt) {
                    $stmt->execute();
                    $res = $stmt->get_result();
                    while ($res && ($row = $res->fetch_assoc())) {
                        $row['resolved'] = (bool)$row['resolved'];
                        $row['timestamp'] = !empty($row['created_at']) ? (strtotime($row['created_at']) * 1000) : (time() * 1000);
                        $alerts[] = $row;
                    }
                    $stmt->close();
                }
            } elseif ($activeDb instanceof PDO) {
                if ($deviceId !== '') {
                    $stmt = $activeDb->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, created_at FROM security_alerts WHERE user_email = ? AND (device_id = ? OR device_id IS NULL) ORDER BY created_at DESC LIMIT 50");
                    $stmt->execute([$email, $deviceId]);
                } else {
                    $stmt = $activeDb->prepare("SELECT id, user_email, device_id, title, message, severity, type, resolved, created_at FROM security_alerts WHERE user_email = ? ORDER BY created_at DESC LIMIT 50");
                    $stmt->execute([$email]);
                }
                foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
                    $row['resolved'] = (bool)$row['resolved'];
                    $row['timestamp'] = !empty($row['created_at']) ? (strtotime($row['created_at']) * 1000) : (time() * 1000);
                    $alerts[] = $row;
                }
            }

            echo json_encode([
                "success"   => true,
                "status"    => "success",
                "device_id" => $deviceId,
                "alerts"    => $alerts
            ]);
            break;

        case 'add_alert':
        case 'trigger_simulated_alert':
            $title    = substr(trim((string)($data['title'] ?? 'Security Threat Warning')), 0, 200);
            $message  = substr(trim((string)($data['message'] ?? 'Suspicious network telemetry detected.')), 0, 1000);
            $severity = strtoupper(trim((string)($data['severity'] ?? 'WARNING')));
            $type     = substr(trim((string)($data['type'] ?? 'THREAT')), 0, 50);
            $alertId  = 'ALT-' . bin2hex(random_bytes(8));

            if (!in_array($severity, ['CRITICAL', 'WARNING', 'INFO'], true)) {
                $severity = 'WARNING';
            }

            if ($activeDb instanceof mysqli) {
                $stmt = $activeDb->prepare("INSERT INTO security_alerts (id, user_email, device_id, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, 0)");
                if ($stmt) {
                    $stmt->bind_param("sssssss", $alertId, $email, $deviceId, $title, $message, $severity, $type);
                    $stmt->execute();
                    $stmt->close();
                }
            } elseif ($activeDb instanceof PDO) {
                $stmt = $activeDb->prepare("INSERT INTO security_alerts (id, user_email, device_id, title, message, severity, type, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, 0)");
                $stmt->execute([$alertId, $email, $deviceId, $title, $message, $severity, $type]);
            }

            echo json_encode([
                "success"   => true,
                "status"    => "success",
                "message"   => "Alert created successfully for authenticated user.",
                "device_id" => $deviceId,
                "alert"     => [
                    "id"         => $alertId,
                    "user_email" => $email,
                    "device_id"  => $deviceId,
                    "title"      => $title,
                    "message"    => $message,
                    "severity"   => $severity,
                    "type"       => $type,
                    "resolved"   => false,
                    "timestamp"  => time() * 1000
                ]
            ]);
            break;

        case 'resolve_alert':
            $alertId = trim((string)($data['alert_id'] ?? ''));
            if ($alertId === '') {
                netshield_safe_json_error(400, 'Alert ID is required');
            }
            if ($activeDb instanceof mysqli) {
                $stmt = $activeDb->prepare("UPDATE security_alerts SET resolved = 1 WHERE id = ? AND user_email = ?");
                if ($stmt) { $stmt->bind_param("ss", $alertId, $email); $stmt->execute(); $stmt->close(); }
            } elseif ($activeDb instanceof PDO) {
                $stmt = $activeDb->prepare("UPDATE security_alerts SET resolved = 1 WHERE id = ? AND user_email = ?");
                $stmt->execute([$alertId, $email]);
            }
            echo json_encode(["success" => true, "status" => "success", "message" => "Alert resolved successfully."]);
            break;

        case 'clear_alerts':
            // Always scope deletion strictly to authenticated user_email
            if ($activeDb instanceof mysqli) {
                if ($deviceId !== '') {
                    $stmt = $activeDb->prepare("DELETE FROM security_alerts WHERE user_email = ? AND (device_id = ? OR device_id IS NULL)");
                    $stmt->bind_param("ss", $email, $deviceId);
                } else {
                    $stmt = $activeDb->prepare("DELETE FROM security_alerts WHERE user_email = ?");
                    $stmt->bind_param("s", $email);
                }
                if ($stmt) { $stmt->execute(); $stmt->close(); }
            } elseif ($activeDb instanceof PDO) {
                if ($deviceId !== '') {
                    $stmt = $activeDb->prepare("DELETE FROM security_alerts WHERE user_email = ? AND (device_id = ? OR device_id IS NULL)");
                    $stmt->execute([$email, $deviceId]);
                } else {
                    $stmt = $activeDb->prepare("DELETE FROM security_alerts WHERE user_email = ?");
                    $stmt->execute([$email]);
                }
            }
            echo json_encode([
                "success"   => true,
                "status"    => "success",
                "device_id" => $deviceId,
                "message"   => "Security alerts cleared for authenticated user."
            ]);
            break;

        default:
            netshield_safe_json_error(400, 'Invalid action specified');
            break;
    }
} catch (Throwable $e) {
    netshield_safe_json_error(500, 'Alert service encountered an internal error.', '[NetShield Alerts Error] ' . $e->getMessage());
}
?>
