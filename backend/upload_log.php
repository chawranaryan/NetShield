<?php
/**
 * NetShield Security Log Upload Gateway
 */
header("Content-Type: application/json");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, X-API-KEY");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

require_once 'db_connect.php';

$json = file_get_contents('php://input');
$data = json_decode($json, true);

if (!$data) {
    $data = $_POST;
}

if (isset($data['id']) && isset($data['event'])) {
    $id          = $data['id'];
    $email       = $data['email'] ?? 'system';
    $event       = $data['event'];
    $time        = (int)($data['time'] ?? (time() * 1000));
    $description = $data['desc'] ?? $data['description'] ?? '';
    $icon        = $data['icon'] ?? 'warning';
    $color       = $data['color'] ?? 'text-yellow-300';
    $severity    = $data['severity'] ?? 'LOW';
    $resolved    = isset($data['resolved']) ? (int)$data['resolved'] : 0;

    $success = false;

    if (isset($GLOBALS['pdo'])) {
        $stmt = $GLOBALS['pdo']->prepare("INSERT OR REPLACE INTO logs (id, email, event, time, description, icon, color, severity, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$id, $email, $event, $time, $description, $icon, $color, $severity, $resolved]);
        $success = true;
    } elseif (isset($conn) && $conn && !$conn->connect_error) {
        $sql = "INSERT INTO `logs` (id, email, event, time, description, icon, color, severity, resolved) 
                VALUES ('$id', '$email', '$event', $time, '$description', '$icon', '$color', '$severity', $resolved)
                ON DUPLICATE KEY UPDATE 
                event='$event', time=$time, description='$description', icon='$icon', color='$color', severity='$severity', resolved=$resolved";
        if ($conn->query($sql) === TRUE) {
            $success = true;
        }
    } else {
        // Local JSON file logging fallback
        $localLogFile = __DIR__ . '/security_threats.json';
        $existing = [];
        if (file_exists($localLogFile)) {
            $existing = json_decode(file_get_contents($localLogFile), true) ?: [];
        }
        $existing[] = [
            'id' => $id, 'email' => $email, 'event' => $event, 'time' => $time,
            'desc' => $description, 'icon' => $icon, 'color' => $color,
            'severity' => $severity, 'resolved' => (bool)$resolved
        ];
        file_put_contents($localLogFile, json_encode($existing, JSON_PRETTY_PRINT));
        $success = true;
    }

    if ($success) {
        echo json_encode(array("success" => true, "message" => "Threat log synced to backend successfully"));
    } else {
        http_response_code(500);
        echo json_encode(array("success" => false, "error" => "Failed to save log entry"));
    }
} else {
    http_response_code(400);
    echo json_encode(array("success" => false, "error" => "Missing required fields (id, event)"));
}
?>
