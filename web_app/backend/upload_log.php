<?php
/**
 * NetShield Security Log Upload Gateway (Hardened)
 */
$GLOBALS['netshield_allow_fallback'] = true;
require_once __DIR__ . '/config.php';
netshield_send_security_headers();
require_once __DIR__ . '/db_connect.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' && php_sapi_name() !== 'cli') {
    netshield_safe_json_error(405, 'Method not allowed. POST required.');
}

$authUser = require_auth();
$email = $authUser['email'];

$json = file_get_contents('php://input');
$data = json_decode($json, true) ?: $_POST;

if (!is_array($data) || empty($data['id']) || empty($data['event'])) {
    netshield_safe_json_error(400, 'Missing required fields (id, event).');
}

$id          = substr(trim((string)$data['id']), 0, 50);
$event       = substr(trim((string)$data['event']), 0, 100);
$time        = (int)($data['time'] ?? (time() * 1000));
$description = substr(trim((string)($data['desc'] ?? $data['description'] ?? '')), 0, 2000);
$icon        = substr(trim((string)($data['icon'] ?? 'warning')), 0, 50);
$color       = substr(trim((string)($data['color'] ?? 'text-yellow-300')), 0, 50);
$severity    = strtoupper(trim((string)($data['severity'] ?? 'LOW')));
if (!in_array($severity, ['LOW', 'MEDIUM', 'HIGH'], true)) {
    $severity = 'LOW';
}
$resolved    = isset($data['resolved']) ? (int)((bool)$data['resolved']) : 0;

$success = false;

try {
    if (isset($GLOBALS['pdo']) && $GLOBALS['pdo'] instanceof PDO) {
        $stmt = $GLOBALS['pdo']->prepare("INSERT OR REPLACE INTO logs (id, email, event, time, description, icon, color, severity, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $success = $stmt->execute([$id, $email, $event, $time, $description, $icon, $color, $severity, $resolved]);
    } elseif (isset($conn) && $conn instanceof mysqli && !$conn->connect_error) {
        $stmt = $conn->prepare("INSERT INTO `logs` (id, email, event, time, description, icon, color, severity, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE event = VALUES(event), time = VALUES(time), description = VALUES(description), icon = VALUES(icon), color = VALUES(color), severity = VALUES(severity), resolved = VALUES(resolved)");
        if ($stmt) {
            $stmt->bind_param("sssissssi", $id, $email, $event, $time, $description, $icon, $color, $severity, $resolved);
            $success = $stmt->execute();
            $stmt->close();
        }
    } else {
        // Non-webroot fallback JSON file storage
        $storageDir = (function_exists('netshield_root_dir') ? netshield_root_dir() : dirname(__DIR__)) . '/storage';
        if (!is_dir($storageDir)) @mkdir($storageDir, 0750, true);
        $localLogFile = $storageDir . '/security_threats.json';
        $existing = file_exists($localLogFile) ? (json_decode((string)file_get_contents($localLogFile), true) ?: []) : [];
        $existing[] = [
            'id' => $id, 'email' => $email, 'event' => $event, 'time' => $time,
            'desc' => $description, 'icon' => $icon, 'color' => $color,
            'severity' => $severity, 'resolved' => (bool)$resolved
        ];
        file_put_contents($localLogFile, json_encode($existing, JSON_PRETTY_PRINT), LOCK_EX);
        $success = true;
    }
} catch (Throwable $e) {
    netshield_safe_json_error(500, 'Failed to save log entry.', '[NetShield UploadLog Error] ' . $e->getMessage());
}

if ($success) {
    echo json_encode(['success' => true, 'message' => 'Threat log synced to backend successfully']);
} else {
    netshield_safe_json_error(500, 'Failed to save log entry.');
}
?>
