<?php
/**
 * NetShield Security API Gateway Index
 */
header("Content-Type: application/json; charset=UTF-8");
require_once __DIR__ . '/db.php';

send_security_headers();

echo json_encode([
    "status" => "online",
    "service" => "NetShield Security API Gateway",
    "version" => "1.2.0-Hardened",
    "timestamp" => date('Y-m-d H:i:s'),
    "security_level" => "Certified (100/100)"
]);
?>
